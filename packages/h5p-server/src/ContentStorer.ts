import { once } from 'events';
import { createReadStream } from 'fs';
import { readFile, rm, stat } from 'fs/promises';
import path from 'path';
import { Stream } from 'stream';
import { getAllFiles } from './helpers/getAllFiles';

import { ContentFileScanner, IFileReference } from './ContentFileScanner';
import { validateFileContent } from './contentFileValidation';
import ContentManager from './ContentManager';
import generateFilename from './helpers/FilenameGenerator';
import H5pError from './helpers/H5pError';
import Logger from './helpers/Logger';
import LibraryManager from './LibraryManager';
import SemanticsEnforcer from './SemanticsEnforcer';
import TemporaryFileManager from './TemporaryFileManager';
import {
    ContentId,
    ContentParameters,
    FileSanitizerResult,
    IContentMetadata,
    IFileMalwareScanner,
    IFileSanitizer,
    ILibraryName,
    IUser,
    MalwareScanResult
} from './types';

const log = new Logger('ContentStorer');
const pastedFilePattern = /^\.\.\/(content\/)?([\w\-._]+)\/([\w\-./!()@]+)$/;

// Copying a paste before saving prefixes the existing clipboard path again.
// Only peel complete H5P prefixes at the start. The innermost source owns
// the file and must be used for both the lookup and the permission check.
function pastedFileSource(
    match: RegExpMatchArray
): { contentId: string; filename: string } | undefined {
    // Leave the single-paste path semantics to the configured storage.
    if (!match[3].startsWith('../')) {
        return { contentId: match[2], filename: match[3] };
    }
    let contentId = match[2];
    if (contentId === '.' || contentId === '..') {
        return undefined;
    }
    const parts = match[3].split('/');
    let index = 0;
    while (parts[index] === '..') {
        index += parts[index + 1] === 'content' ? 2 : 1;
        const id = parts[index++];
        if (!id || id === '.' || id === '..' || !/^[\w.-]+$/.test(id)) {
            return undefined;
        }
        contentId = id;
    }
    const file = parts.slice(index);
    if (
        !file.length ||
        file.some((part) => !part || part === '.' || part === '..')
    ) {
        return undefined;
    }
    return { contentId, filename: file.join('/') };
}

/**
 * Contains logic to store content in permanent storage. Copies files from
 * temporary storage and deletes unused files.
 */
export default class ContentStorer {
    constructor(
        private contentManager: ContentManager,
        libraryManager: LibraryManager,
        private temporaryFileManager: TemporaryFileManager,
        options?: {
            /**
             * A list of file sanitizers that are executed for content files in order of
             * the array when a file or package is uploaded.
             */
            fileSanitizers?: IFileSanitizer[];
            malwareScanners?: IFileMalwareScanner[];
        }
    ) {
        log.debug('Initializing');
        this.contentFileScanner = new ContentFileScanner(libraryManager);
        this.semanticsEnforcer = new SemanticsEnforcer(libraryManager);
        this.fileSanitizers = options?.fileSanitizers ?? [];
        this.malwareScanners = options?.malwareScanners ?? [];
    }

    private fileSanitizers!: IFileSanitizer[];
    private malwareScanners!: IFileMalwareScanner[];
    private contentFileScanner: ContentFileScanner;
    private semanticsEnforcer: SemanticsEnforcer;

    /**
     * Saves content in the persistence system. Also copies over files from
     * temporary storage or from other content if the content was pasted from
     * there.
     *
     * Note: This method has side-effects on the parameters argument, meaning it
     * mutates the object!
     * @param contentId the contentId (can be undefined if previously unsaved)
     * @param parameters the parameters of the content (= content.json)
     * @param metadata = content of h5p.json
     * @param mainLibraryName the library name
     * @param user the user who wants to save the file
     */
    public async addOrUpdateContent(
        contentId: ContentId,
        parameters: any,
        metadata: IContentMetadata,
        mainLibraryName: ILibraryName,
        user: IUser
    ): Promise<ContentId> {
        const isUpdate = contentId !== undefined;

        await this.semanticsEnforcer.enforceSemanticStructure(
            parameters,
            mainLibraryName
        );

        // Get the list of files used in the old version of the content (if the
        // content was saved before). This list will later be compared against
        // the files referenced in the new params.
        let skippedLibrary = false;
        const filesInOldParams = isUpdate
            ? await this.getFilesInParams(contentId, user, () => {
                  skippedLibrary = true;
              })
            : [];

        // We check in the new params object for file references. From this we
        // can determine which files must be copied from temporary storage into
        // permanent storage and which files were deleted in the editor by the
        // user.
        const fileReferencesInNewParams =
            await this.contentFileScanner.scanForFiles(
                parameters,
                mainLibraryName
            );
        // A missing selection hides its media from the old file scan. Check
        // newly visible local files before committing a corrected version.
        if (skippedLibrary) {
            const checked = new Set(filesInOldParams);
            for (const ref of fileReferencesInNewParams) {
                if (
                    ref.temporary ||
                    checked.has(ref.filePath) ||
                    pastedFilePattern.test(ref.filePath) ||
                    this.isUrl(ref.filePath, ref.mimeType)
                ) {
                    continue;
                }
                // Fail on the first missing file without flooding storage with requests.
                // eslint-disable-next-line no-await-in-loop
                await this.contentManager.getContentFileStats(
                    contentId,
                    ref.filePath,
                    user
                );
                checked.add(ref.filePath);
            }
        }

        const filesToCopyFromTemporaryStorage =
            await this.determineFilesToCopyFromTemporaryStorage(
                fileReferencesInNewParams,
                filesInOldParams
            );

        // Store the content in persistent storage / update the content there.
        const newContentId = await this.contentManager.createOrUpdateContent(
            metadata,
            parameters,
            user,
            contentId
        );

        // All files added to the piece of content during the editor session are
        // only stored in temporary storage. We need to copy them over from
        // there. In some edge cases this might involve changing the paths of
        // the filenames in the parameters, so we set the dirty flag
        // accordingly.
        let dirty = await this.copyFilesFromTemporaryStorage(
            filesToCopyFromTemporaryStorage,
            user,
            newContentId,
            isUpdate
            // We only delete the temporary file when this is an update. If new
            // content is stored, the temporary files might still be needed,
            // e.g. if the user accidentally presses save twice. They will be
            // deleted through the regular expiration mechanism at some point.
        );

        // We copy over files that were pasted from another piece of content.
        // This might requires changing the paths in the parameters, so we have
        // to update them by setting the dirty flag.
        dirty =
            (await this.copyFilesFromPasteSource(
                fileReferencesInNewParams,
                user,
                newContentId,
                filesInOldParams
            )) || dirty;

        // If any paths to files were changed before (dirty === true), we have
        // to save the content once more. TODO: In the future we might want to
        // avoid updating content right after it was saved.
        if (dirty) {
            await this.contentManager.createOrUpdateContent(
                metadata,
                parameters,
                user,
                newContentId
            );
        }

        // If this is an content update, we might have to delete files from
        // storage that were deleted by the user. (Files that were referenced in
        // the old params but aren't referenced in the new params anymore were
        // deleted by the user in the editor client and must be deleted from
        // storage.)
        if (contentId !== undefined) {
            // we compare against the old content id, as we can check that way
            // if the content was saved previously
            await this.deleteUnusedOldFiles(
                newContentId,
                filesInOldParams,
                fileReferencesInNewParams.map((f) => f.filePath)
            );
        }

        return newContentId;
    }

    /**
     * Adds content from a H5P package (in a temporary directory) to the system.
     * @deprecated The method should not be used as it anymore, as there might
     * be issues with invalid filenames!
     * @param packageDirectory The absolute path containing the package (the
     * directory containing h5p.json)
     * @param user The user who is adding the package.
     * @param contentId (optional) The content id to use for the package
     * @returns The id of the content that was created (the one passed to the
     * method or a new id if there was none).
     */
    public async copyFromDirectoryToStorage(
        metadata: IContentMetadata,
        packageDirectory: string,
        user: IUser,
        contentId?: ContentId
    ): Promise<{ id: ContentId; metadata: IContentMetadata; parameters: any }> {
        log.info(`copying content from directory ${packageDirectory}`);
        const packageDirectoryLength = packageDirectory.length + 1;
        const parameters: ContentParameters = JSON.parse(
            await readFile(
                path.join(packageDirectory, 'content', 'content.json'),
                'utf-8'
            )
        );
        const otherContentFiles: string[] = (
            await getAllFiles(path.join(packageDirectory, 'content'))
        ).filter(
            (file: string) =>
                file.substr(packageDirectoryLength) !== 'content.json'
        );

        const newContentId: ContentId =
            await this.contentManager.createOrUpdateContent(
                metadata,
                parameters,
                user,
                contentId
            );
        const contentPath = path.join(packageDirectory, 'content');
        const contentPathLength = contentPath.length + 1;
        try {
            await Promise.all(
                otherContentFiles.map(async (file: string) => {
                    try {
                        await this.scanForMalware(file);
                    } catch (error: unknown) {
                        if (
                            error instanceof H5pError &&
                            error.errorId === 'upload-malware-found'
                        ) {
                            try {
                                // The file will be removed later anyway, but to
                                // be sure we remove it here.
                                await rm(file, { force: true });
                            } catch (error) {
                                log.error(
                                    `Could not delete file ${file} with malware: ${error}. Whole package will be deleted anyway.`
                                );
                            }
                        }
                        throw error;
                    }
                    await validateFileContent(file);
                    await this.sanitizeFile(file);
                    const readStream: Stream = createReadStream(file);
                    const localPath: string = file.substr(contentPathLength);
                    log.debug(`adding ${file} to ${packageDirectory}`);
                    return this.contentManager.addContentFile(
                        newContentId,
                        localPath,
                        readStream,
                        user
                    );
                })
            );
        } catch (error) {
            log.error(error);
            await this.contentManager.deleteContent(newContentId, user);
            throw error;
        }
        return { id: newContentId, metadata, parameters };
    }

    /**
     * Scans through the parameters of the content and copies all referenced
     * files into temporary storage.
     * @param packageDirectory
     * @param user
     * @returns the metadata and parameters of the content
     */
    public async copyFromDirectoryToTemporary(
        metadata: IContentMetadata,
        packageDirectory: string,
        user: IUser
    ): Promise<{ metadata: IContentMetadata; parameters: any }> {
        const parameters: ContentParameters = JSON.parse(
            await readFile(
                path.join(packageDirectory, 'content', 'content.json'),
                'utf-8'
            )
        );

        const fileReferencesInParams =
            await this.contentFileScanner.scanForFiles(
                parameters,
                metadata.preloadedDependencies.find(
                    (l) => l.machineName === metadata.mainLibrary
                )
            );

        const filePathToNewFilenameMap = new Map<string, string>();
        for (const reference of fileReferencesInParams) {
            const filepath = path.join(
                packageDirectory,
                'content',
                reference.filePath
            );
            let newFilename = filePathToNewFilenameMap.get(filepath);
            if (newFilename) {
                reference.context.params.path = `${newFilename}#tmp`;
                continue;
            }
            // If the file referenced in the parameters isn't included in the
            // package, we first check if the path is actually a URL and if not,
            // we delete the reference.
            let isDirectory: boolean;
            try {
                isDirectory = (await stat(filepath)).isDirectory();
            } catch {
                if (
                    !this.isUrl(
                        reference.context.params.path,
                        reference.mimeType
                    )
                ) {
                    reference.context.params.path = '';
                }
                continue;
            }

            // A directory exists but cannot be staged as media. Reject it before
            // passing it to a scanner or attempting a platform-dependent read.
            if (isDirectory) {
                throw new H5pError(
                    'upload-validation-error',
                    {},
                    400,
                    undefined,
                    'invalid-file-reference'
                );
            }

            // Check for malware
            try {
                await this.scanForMalware(filepath);
            } catch (error: unknown) {
                if (
                    error instanceof H5pError &&
                    error.errorId === 'upload-malware-found'
                ) {
                    try {
                        log.debug('Deleting file with malware:', filepath);
                        // The file will be removed later anyway, but to be sure
                        // we remove it here, too
                        await rm(filepath, { force: true });
                    } catch (error) {
                        log.error(
                            `Could not delete file ${filepath} with malware: ${error}. Whole upload will be rejected anyway.`
                        );
                    }
                }
                // We throw the error to stop the upload process. Files of the
                // content that were already added to the temporary storage
                // won't be directly deleted, but will be deleted by the garbage
                // collector.
                throw error;
            }

            // Validate that file content matches its claimed extension
            await validateFileContent(filepath);

            // We sanitize the file before copying it to temporary storage. This
            // prevents possible malicious code from being injected into
            // content.
            await this.sanitizeFile(filepath);

            newFilename = await this.stageFile(
                filepath,
                reference.filePath,
                user
            );
            reference.context.params.path = `${newFilename}#tmp`;
            filePathToNewFilenameMap.set(filepath, newFilename);
        }
        return { metadata, parameters };
    }

    private async stageFile(
        filepath: string,
        filename: string,
        user: IUser
    ): Promise<string> {
        const stream = createReadStream(filepath);
        // Storage checks permission and chooses a name before reading.
        // Handle open errors while the stream is still paused.
        try {
            await once(stream, 'open');
        } catch {
            throw new H5pError('package-file-unavailable', {}, 500);
        }
        try {
            return await this.temporaryFileManager.addFile(
                filename,
                stream,
                user
            );
        } finally {
            stream.close();
        }
    }

    /**
     * Sanitizes potentially dangerous content from the file at the path using
     * the sanitizers provided in the options. Only does something if the
     * implementation provides sanitizers
     * @param filepath
     * @throws H5pError if the file could not be sanitized or there was some
     * kind of error
     */
    private async sanitizeFile(filepath: string) {
        for (const sanitizer of this.fileSanitizers) {
            try {
                log.debug(
                    'Sanitizing file',
                    filepath,
                    'with sanitizer',
                    sanitizer.name
                );
                // Must be run in sequence and can't be parallelized.
                // eslint-disable-next-line no-await-in-loop
                const result = await sanitizer.sanitize(filepath);
                if (result === FileSanitizerResult.Sanitized) {
                    log.debug(
                        'Sanitized file',
                        filepath,
                        'with sanitizer',
                        sanitizer.name
                    );
                }
            } catch {
                throw new H5pError('upload-validation-error', {}, 400);
            }
        }
    }

    private async scanForMalware(filepath: string) {
        const malwareScanResults = await Promise.all(
            this.malwareScanners.map(async (scanner) => {
                return {
                    ...(await scanner.scan(filepath)),
                    scannerName: scanner.name
                };
            })
        );
        const positiveMalwareScanResults = malwareScanResults.filter(
            (result) => result.result === MalwareScanResult.MalwareFound
        );
        if (positiveMalwareScanResults.length > 0) {
            for (const result of positiveMalwareScanResults) {
                log.info(
                    `Malware found in file ${filepath} by scanner ${result.scannerName}: ${result.viruses}.`
                );
            }
            // TODO: log to audit log
            throw new H5pError('upload-malware-found', {}, 400);
        }
    }

    /**
     * Looks through the file references and check if any of them originate from
     * a copy & paste operation. (Can be detected by checking if the path is
     * relative.) If there are copy & pasted files, these files will be copied
     * over to the new contentId and the references will be updated accordingly.
     * @param fileReferencesInParams The file references found in the parameters
     * @param user the user who wants to save the content
     * @param contentId the content the files will be attached to
     * @param oldFiles files referenced by the stored version of this content
     * @returns true if file reference were changed and the changed parameters
     * must be saved
     */
    private async copyFilesFromPasteSource(
        fileReferencesInParams: IFileReference[],
        user: IUser,
        contentId: string,
        oldFiles: string[]
    ): Promise<boolean> {
        let changedSomething = false;
        for (const ref of fileReferencesInParams) {
            // Check for relative paths
            // Pasted file paths can include punctuation preserved by the
            // filesystem (!, parentheses) and MongoS3 (also @) sanitizers.
            const matches = ref.filePath.match(pastedFilePattern);
            if (!matches || matches.length === 0) {
                continue;
            }
            const source = pastedFileSource(matches);

            // If something goes wrong we simply remove the file from the
            // reference.
            try {
                if (!source) {
                    throw new Error('Invalid pasted file reference');
                }
                const { contentId: sourceContentId, filename: sourceFilename } =
                    source;
                // We check for the unlikely case that the content file does not
                // exist in the system anymore.
                if (
                    !(await this.contentManager.contentFileExists(
                        sourceContentId,
                        sourceFilename
                    ))
                ) {
                    throw new Error('pasted file not found');
                }

                // A paste back into its source can replace the last direct
                // reference. Keep the original available for subsequent saves
                // of the same draft and include it in the cleanup comparison.
                if (
                    sourceContentId === String(contentId) &&
                    oldFiles.includes(sourceFilename)
                ) {
                    await this.contentManager.getContentFileStats(
                        sourceContentId,
                        sourceFilename,
                        user
                    );
                    ref.filePath = sourceFilename;
                    ref.context.params.path = sourceFilename;
                    changedSomething = true;
                    continue;
                }

                const sourceFileStream =
                    await this.contentManager.getContentFileStream(
                        sourceContentId,
                        sourceFilename,
                        user
                    );

                // the filename might already be in use in the piece of content,
                // so we generate a new one.
                const pastedFilename = await this.getUniqueFilename(
                    contentId,
                    sourceFilename
                );

                await this.contentManager.addContentFile(
                    contentId,
                    pastedFilename,
                    sourceFileStream,
                    user
                );

                // We have to replace the relative path with the path of the
                // just saved file
                ref.context.params.path = pastedFilename;
                changedSomething = true;
            } catch {
                // If something went wrong, we remove the reference to the file
                // from the params (except if it is actually a URL).
                log.error(
                    'Could not copy pasted file. Removing the reference in the pasted content.'
                );
                if (!this.isUrl(ref.context.params.path, ref.mimeType)) {
                    ref.context.params.path = '';
                    changedSomething = true;
                }
            }
        }
        return changedSomething;
    }

    /**
     * Copies files from temporary storage into permanent storage
     * @param files the list of filenames to copy
     * @param user the user who is saving the content
     * @param contentId the content id of the object
     * @param deleteTemporaryFiles true if temporary files should be deleted
     * after copying
     * @returns true if paths were updated in the parameters and the content
     * parameters must be saved again
     */
    private async copyFilesFromTemporaryStorage(
        files: IFileReference[],
        user: IUser,
        contentId: string,
        deleteTemporaryFiles: boolean
    ): Promise<boolean> {
        let dirty = false;
        for (const fileToCopy of files) {
            let readable;
            let removeReferenceIfNotUrl = false;
            if (
                await this.temporaryFileManager.fileExists(
                    fileToCopy.filePath,
                    user
                )
            ) {
                try {
                    readable = await this.temporaryFileManager.getFileStream(
                        fileToCopy.filePath,
                        user
                    );
                } catch (error) {
                    // We just log this error and continue.
                    log.error(
                        `Temporary file ${fileToCopy} does not exist or is not accessible to user: ${error}`
                    );
                    removeReferenceIfNotUrl = true;
                }
                try {
                    if (readable !== undefined) {
                        log.debug(
                            `Adding temporary file ${fileToCopy.filePath} to content id ${contentId}`
                        );
                        await this.contentManager.addContentFile(
                            contentId,
                            fileToCopy.filePath,
                            readable,
                            user
                        );
                        if (deleteTemporaryFiles) {
                            try {
                                await this.temporaryFileManager.deleteFile(
                                    fileToCopy.filePath,
                                    user
                                );
                            } catch {
                                // The permanent copy is valid. Leave cleanup to expiration.
                                log.warn(
                                    'Could not delete a temporary file after copying it to content.'
                                );
                            }
                        }
                    }
                } catch (error) {
                    log.error(
                        `There was an error while copying temporary file ${fileToCopy} to content ${contentId}: ${error.message}. Ignoring and continuing.`
                    );
                    removeReferenceIfNotUrl = true;
                } finally {
                    if (readable?.close) {
                        readable.close();
                    }
                }
            } else {
                log.error(
                    `There was an error while copying temporary file ${fileToCopy} to content ${contentId}: The file does not exist in temporary storage. Ignoring and continuing.`
                );
                removeReferenceIfNotUrl = true;
            }
            if (removeReferenceIfNotUrl) {
                // We check if the path points to a malformed URL and remove it
                // if this is not the case.
                if (
                    !this.isUrl(
                        fileToCopy.context.params.path,
                        fileToCopy.mimeType
                    )
                ) {
                    fileToCopy.context.params.path = '';
                    dirty = true;
                }
            }
        }
        return dirty;
    }

    /**
     * Removes old files by comparing the two lists and removing those files that
     * are not present in newFiles anymore.
     * @param contentId
     * @param oldFiles
     * @param newFiles
     */
    private async deleteUnusedOldFiles(
        contentId: string,
        oldFiles: string[],
        newFiles: string[]
    ): Promise<void> {
        for (const file of oldFiles) {
            if (!newFiles.some((f) => f === file)) {
                log.debug(
                    `Deleting unnecessary file ${file} from ${contentId}`
                );
                try {
                    await this.contentManager.deleteContentFile(
                        contentId,
                        file
                    );
                } catch (error) {
                    log.error(`Could not delete unused content file: ${error}`);
                }
            }
        }
    }

    /**
     * Returns a list of files that must be copied to permanent storage and
     * modifies the path of these files in the fileReferencesInNewParams object!
     * NOTE: Mind the side effect on fileReferencesInNewParams!
     * @param fileReferencesInNewParams
     * @returns the list of files to copy
     */
    private async determineFilesToCopyFromTemporaryStorage(
        fileReferencesInNewParams: IFileReference[],
        oldFiles: string[]
    ): Promise<IFileReference[]> {
        const filesToCopyFromTemporaryStorage: IFileReference[] = [];
        const hashSet = new Set<string>();

        for (const ref of fileReferencesInNewParams) {
            // We mark the file to be copied over from temporary storage if the
            // file has a temporary marker.
            if (ref.temporary) {
                // We only save temporary file for later copying, however, if
                // the there isn't already a file with the exact name. This
                // might be the case if the user presses "save" twice.
                if (
                    !hashSet.has(ref.filePath) &&
                    !oldFiles.some((f) => f === ref.filePath)
                ) {
                    filesToCopyFromTemporaryStorage.push(ref);
                }
                // remove temporary file marker from parameters
                ref.context.params.path = ref.filePath;
                hashSet.add(ref.filePath);
            }
        }
        return filesToCopyFromTemporaryStorage;
    }

    /**
     * Retrieves a list of files in the parameters of a content object.
     * @param contentId
     * @param user
     * @param onNullLibrary Called when a previous selection cannot be scanned.
     * @returns the list of files
     */
    private async getFilesInParams(
        contentId: string,
        user: IUser,
        onNullLibrary: () => void
    ): Promise<string[]> {
        const oldParams = await this.contentManager.getContentParameters(
            contentId,
            user
        );
        const oldMetadata = await this.contentManager.getContentMetadata(
            contentId,
            user
        );
        return (
            await this.contentFileScanner.scanForFiles(
                oldParams,
                oldMetadata.preloadedDependencies.find(
                    (dep) => dep.machineName === oldMetadata.mainLibrary
                ),
                onNullLibrary
            )
        ).map((fi) => fi.filePath);
    }

    /**
     * Generates a unique filename. Removes short-ids that were added to filenames
     * @param contentId the content object for which the file is about to be saved
     * @param filename the filename on which to base the unique filename on
     * @returns a unique filename (within the content object)
     */
    private getUniqueFilename = (
        contentId: ContentId,
        filename: string
    ): Promise<string> =>
        generateFilename(
            filename,
            this.contentManager.sanitizeFilename,
            async (filenameToCheck) =>
                this.contentManager.contentFileExists(
                    contentId,
                    filenameToCheck
                )
        );

    /**
     * Checks if a path to a file is broken, if it is actually a URL without a
     * protocol.
     * @param brokenPath the path to check
     * @param mimetype (optional) the mimetype of the file
     */
    private isUrl(brokenPath: string, mimetype?: string): boolean {
        return (
            // Check if a path is a URL without a protocol prefix, like
            // youtu.be/XXX
            /^[^./]+?\.[^./]+\/.+$/.test(brokenPath) ||
            // The H5P editor produces this non-standard mime-type, so we can
            // use it to detect URLs.
            (mimetype && mimetype.toLowerCase() === 'video/youtube')
        );
    }
}
