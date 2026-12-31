import path from 'path';
import postCss, { CssSyntaxError } from 'postcss';
import postCssUrl from 'postcss-url';
import postCssImport from 'postcss-import';
import mimetypes from 'mime-types';
import { transformSync, transform } from 'esbuild';
import postCssSafeParser from 'postcss-safe-parser';
import { readFileSync } from 'fs';
import { readFile } from 'fs/promises';

import {
    ContentId,
    IContentStorage,
    IH5PConfig,
    ILibraryName,
    ILibraryStorage,
    IPlayerModel,
    IUser,
    LibraryName,
    H5PPlayer,
    ContentFileScanner,
    LibraryManager,
    Logger,
    serializeForInlineScript,
    streamToString,
    IIntegration,
    ITranslationFunction
} from '@lumieducation/h5p-server';

import postCssRemoveRedundantUrls from './helpers/postCssRemoveRedundantFontUrls';
import LibrariesFilesList from './helpers/LibrariesFilesList';
import framedTemplate from './framedTemplate';
import minimalTemplate from './minimalTemplate';

const log = new Logger('HtmlExporter');

// Recognize shared dependencies without treating arbitrary dotted strings
// (including file names) as safe library labels.
const sharedLibraryNames = new Set([
    'Drop',
    'EmbeddedJS',
    'FontAwesome',
    'MustacheJS',
    'Odometer',
    'RactiveJS',
    'Shepherd',
    'Tether',
    'TimelineJS',
    'blob',
    'docxgenJS',
    'downloadify',
    'filesaver',
    'flowplayer',
    'jQuery.ui',
    'swfobject'
]);

function warnOnResourceError(
    error: unknown,
    resource: 'content' | 'stylesheet',
    library: ILibraryName,
    position: number
): void {
    // A local-looking link or a library stylesheet may point to a missing
    // file. Recognize the SDK, filesystem and S3 missing-file signals only.
    if (error && typeof error === 'object') {
        if (
            ('errorId' in error &&
                (error.errorId === 'content-file-missing' ||
                    error.errorId === 'library-file-missing')) ||
            ('code' in error &&
                (error.code === 'ENOENT' || error.code === 'NoSuchKey')) ||
            ('name' in error && error.name === 'NoSuchKey')
        ) {
            return;
        }
    }

    // Never log user files, content IDs or the original storage error.
    const recognized =
        (sharedLibraryNames.has(library.machineName) ||
            /^H5P(?:Editor)?\.[A-Za-z]\w{0,127}$/.test(library.machineName)) &&
        [library.majorVersion, library.minorVersion].every(
            (version) =>
                Number.isInteger(version) && version >= 0 && version <= 99999
        );
    const context = recognized ? ` for ${LibraryName.toUberName(library)}` : '';
    log.warn(
        `Could not embed ${resource} resource #${position}${context} in the HTML export.`
    );
}

/**
 * This script is used to change the default behavior of H5P when it gets
 * resources dynamically from JavaScript. This works in most cases, but there
 * are some libraries (the H5P.SoundJS library used by single choice set) that
 * can't be modified that way.
 */
const getLibraryFilePathOverrideScript = transformSync(
    readFileSync(path.join(__dirname, 'loadFileOverrides.js'), {
        encoding: 'utf8'
    }),
    { minify: true, loader: 'js' }
).code;

const getContentPathOverrideScript = transformSync(
    `H5P.getPath = function (path, contentId) {
        return path;
    };
    `,
    { minify: true, loader: 'js' }
).code;

export type IExporterTemplate = (
    integration: IIntegration,
    scriptsBundle: string,
    stylesBundle: string,
    contentId: string
) => string;

/**
 * Creates standalone HTML packages that can be used to display H5P in a browser
 * without having to use the full H5P server backend.
 *
 * Concurrent exports on one instance each use their own resource mode and
 * content file prefix.
 *
 * The bundle includes all JavaScript files, stylesheets, fonts of the H5P core
 * and all libraries used in the content. It also includes base64 encoded
 * resources used in the content itself. This can make the files seriously big,
 * if the content includes video files or lots of high-res images.
 *
 * The bundle does NOT internalize resources that are included in the content
 * via absolute URLs but only resources that are part of the H5P package.
 *
 * The HTML exports work with all content types on the official H5P Hub, but
 * there might be unexpected issues with other content types if they behave
 * weirdly and in any kind of non-standard way.
 *
 * The exported bundle contains license information for each file put into the
 * bundle in a shortened fashion (only includes author and license name and not
 * full license text).
 *
 * (important!) You need to install these NPM packages for the exporter to work:
 * postcss, postcss-import, postcss-url, postcss-safe-parser, esbuild
 */

export default class HtmlExporter {
    /**
     * @param libraryStorage
     * @param contentStorage
     * @param config
     * @param coreFilePath the path on the local filesystem at which the H5P
     * core files can be found. (should contain a js and styles directory)
     * @param editorFilePath the path on the local filesystem at which the H5P
     * editor files can be found. (Should contain the scripts, styles and
     * ckeditor directories).
     * @param template an optional custom template function
     * @param translationFunction an optional translation function
     */
    constructor(
        protected libraryStorage: ILibraryStorage,
        protected contentStorage: IContentStorage,
        protected config: IH5PConfig,
        protected coreFilePath: string,
        protected editorFilePath: string,
        protected template?: IExporterTemplate,
        translationFunction?: ITranslationFunction
    ) {
        this.player = new H5PPlayer(
            this.libraryStorage,
            this.contentStorage,
            this.config,
            undefined,
            undefined,
            translationFunction
        );
        // Return each call's model unchanged. Setting the renderer per export
        // would let overlapping calls overwrite each other's mode or prefix.
        this.player.setRenderer((model) => model);
        this.coreSuffix = `${this.config.baseUrl + this.config.coreUrl}/`;
        this.editorSuffix = `${
            this.config.baseUrl + this.config.editorLibraryUrl
        }/`;
        this.contentFileScanner = new ContentFileScanner(
            new LibraryManager(this.libraryStorage)
        );
    }

    private contentFileScanner: ContentFileScanner;
    private coreSuffix: string;
    private defaultAdditionalScripts: string[] = [
        // The H5P core client creates paths to resource files using the
        // hostname of the current URL, so we have to make sure data: URLs
        // work.
        `const realH5PGetPath = H5P.getPath;
        H5P.getPath = function (path, contentId) {
            if(path.startsWith('data:')){
                return path;
            }
            else {
                return realH5PGetPath(path, contentId);
            }
        };`
    ];
    private editorSuffix: string;
    private player: H5PPlayer;

    /**
     * Creates a HTML file that contains **all** scripts, styles and library
     * resources (images and fonts) inline. All resources used inside the
     * content are only listed and must be retrieved from library storage by the
     * caller.
     * @param contentId a content id that can be found in the content repository
     * passed into the constructor
     * @param user the user who wants to create the bundle
     * @param contentResourcesPrefix (optional) if set, the prefix will be added
     * to all content files in the content's parameters; example:
     * contentResourcesPrefix = '123'; filename = 'images/image.jpg' => filename
     * in parameters: '123/images/image.jpg' (the directory separated is added
     * automatically)
     * @param options (optional) allows settings display options, e.g. if there
     * should be a embed button
     * @throws H5PError if there are access violations, missing files etc.
     * @returns a HTML string that can be written into a file and a list of
     * content files used by the content; you can use the filenames in
     * IContentStorage.getFileStream. Note that the returned filenames DO NOT
     * include the prefix, so that the caller doesn't have to remove it when
     * calling getFileStream.
     */
    public async createBundleWithExternalContentResources(
        contentId: ContentId,
        user: IUser,
        contentResourcesPrefix: string = '',
        options?: {
            language?: string;
            showEmbedButton?: boolean;
            showFrame?: boolean;
            showLicenseButton?: boolean;
        }
    ): Promise<{ contentFiles: string[]; html: string }> {
        const model: IPlayerModel = await this.player.render(
            contentId,
            user,
            options?.language ?? 'en',
            {
                showEmbedButton: options?.showEmbedButton,
                showFrame:
                    options?.showEmbedButton || options?.showLicenseButton
                        ? true
                        : options?.showFrame,
                showLicenseButton: options?.showLicenseButton
            }
        );
        const { html, contentFiles } = await this.renderer(
            {
                contentResources: 'files',
                core: 'inline',
                libraries: 'inline'
            },
            { contentResourcesPrefix }
        )(model);
        return { html, contentFiles };
    }

    /**
     * Creates a single HTML file that contains **all** scripts, styles and
     * resources (images, videos, etc.) inline. This bundle will grow very large
     * if there are big videos in the content.
     * @param contentId a content id that can be found in the content repository
     * passed into the constructor
     * @param user the user who wants to create the bundle
     * @param options (optional) allows settings display options, e.g. if there
     * should be a embed button
     * @throws H5PError if there are access violations, missing files etc.
     * @returns a HTML string that can be written into a file
     */
    public async createSingleBundle(
        contentId: ContentId,
        user: IUser,
        options?: {
            language?: string;
            showEmbedButton?: boolean;
            showFrame?: boolean;
            showLicenseButton?: boolean;
        }
    ): Promise<string> {
        const model: IPlayerModel = await this.player.render(
            contentId,
            user,
            options?.language ?? 'en',
            {
                showEmbedButton: options?.showEmbedButton,
                showFrame:
                    options?.showEmbedButton || options?.showLicenseButton
                        ? true
                        : options?.showFrame,
                showLicenseButton: options?.showLicenseButton
            }
        );
        const { html } = await this.renderer({
            contentResources: 'inline',
            core: 'inline',
            libraries: 'inline'
        })(model);
        return html;
    }

    /**
     * Finds all files in the content's parameters and returns them. Also
     * appends the prefix if necessary. Note: This method has a mutating effect
     * on model!
     * @param model
     * @param prefix this prefix will be added to all file references as
     * subdirectory
     */
    private async findAndPrefixContentResources(
        model: IPlayerModel,
        prefix: string = ''
    ): Promise<string[]> {
        const content = model.integration.contents[`cid-${model.contentId}`];
        const params = JSON.parse(content.jsonContent);
        const mainLibraryUbername = content.library;

        const fileRefs = (
            await this.contentFileScanner.scanForFiles(
                params,
                LibraryName.fromUberName(mainLibraryUbername, {
                    useWhitespace: true
                })
            )
        ).filter((ref) => this.isLocalPath(ref.filePath));
        fileRefs.forEach((ref) => {
            ref.context.params.path = path.posix.join(prefix, ref.filePath);
        });
        model.integration.contents[`cid-${model.contentId}`].jsonContent =
            JSON.stringify(params);

        return fileRefs.map((ref) => ref.filePath);
    }

    /**
     * Generates JavaScript / CSS comments that includes license information
     * about a file. Includes: filename, author, license. Note that some H5P
     * libraries don't contain any license information.
     * @param filename
     * @param core
     * @param editor
     * @param library
     * @returns a multi-line comment with the license information. The comment
     * is marked as important and includes @license so that esbuild leaves
     * it in.
     */
    private async generateLicenseText(
        filename: string,
        core?: boolean,
        editor?: boolean,
        library?: ILibraryName
    ): Promise<string> {
        if (core) {
            return `/*!@license ${filename} by Joubel and other contributors, licensed under GNU GENERAL PUBLIC LICENSE Version 3*/`;
        }
        if (editor) {
            return `/*!@license ${filename} by Joubel and other contributors, licensed under MIT license*/`;
        }
        if (library) {
            let { author, license } =
                await this.libraryStorage.getLibrary(library);
            if (!author || author === '') {
                author = 'unknown';
            }
            if (!license || license === '') {
                license = 'unknown license';
            }
            return `/*!@license ${LibraryName.toUberName(
                library
            )}/${filename} by ${author} licensed under ${license}*/`;
        }
        return '';
    }

    /**
     * Gets the contents of a file as a string. Only works for text files, not
     * binary files.
     * @param filename the filename as generated by H5PPlayer. This can be a
     * path to a) a core file b) an editor file c) a library file
     * @returns an object giving more detailed information about the file:
     * - core: true if the file is a core file, undefined otherwise
     * - editor: true if the file is an editor file, undefined otherwise
     * - library: the library name if the file is a library file, undefined
     *   otherwise
     * - filename: the filename if the suffix of the core/editor/library is
     *   stripped
     * - text: the text in the file
     */
    private async getFileAsText(
        filename: string,
        usedFiles: LibrariesFilesList
    ): Promise<{
        core?: boolean;
        editor?: boolean;
        filename: string;
        library?: ILibraryName;
        text: string;
    }> {
        const libraryFileMatch = new RegExp(
            `^${this.config.baseUrl}${this.config.librariesUrl}/([\\w\\.]+)-(\\d+)\\.(\\d+)\\/(.+)$`
        ).exec(filename);

        if (!libraryFileMatch) {
            if (filename.startsWith(this.coreSuffix)) {
                // Core files
                const filenameWithoutDir = this.removeQueryString(
                    filename.substr(this.coreSuffix.length)
                );
                return {
                    text: (
                        await readFile(
                            path.resolve(this.coreFilePath, filenameWithoutDir)
                        )
                    ).toString(),
                    core: true,
                    filename: filenameWithoutDir
                };
            }

            if (filename.startsWith(this.editorSuffix)) {
                // Editor files
                const filenameWithoutDir = this.removeQueryString(
                    filename.substr(this.editorSuffix.length)
                );
                return {
                    text: (
                        await readFile(
                            path.resolve(
                                this.editorFilePath,
                                filenameWithoutDir
                            )
                        )
                    ).toString(),
                    editor: true,
                    filename: filenameWithoutDir
                };
            }
        } else {
            // Library files
            const library = {
                machineName: libraryFileMatch[1],
                majorVersion: Number.parseInt(libraryFileMatch[2], 10),
                minorVersion: Number.parseInt(libraryFileMatch[3], 10)
            };
            const filenameWithoutDir = this.removeQueryString(
                libraryFileMatch[4]
            );
            usedFiles.addFile(library, filenameWithoutDir);
            return {
                text: await streamToString(
                    await this.libraryStorage.getFileStream(
                        library,
                        filenameWithoutDir
                    )
                ),
                library,
                filename: filenameWithoutDir
            };
        }
        throw Error(
            `Unknown file pattern: ${filename} is neither a library file, a core file or an editor file.`
        );
    }

    /**
     * Creates a big minified bundle of all script files in the model
     * @param model
     * @param additionalScripts an array of scripts (actual script code as
     * string, not filenames!) that should be appended at the end of the bundle
     * @returns all scripts in a single bundle
     */
    private async getScriptBundle(
        model: IPlayerModel,
        usedFiles: LibrariesFilesList,
        additionalScripts: string[] = []
    ): Promise<string> {
        const texts = {};
        await Promise.all(
            model.scripts.map(async (script) => {
                const { text, filename, core, editor, library } =
                    await this.getFileAsText(script, usedFiles);
                const licenseText = await this.generateLicenseText(
                    filename,
                    core,
                    editor,
                    library
                );
                // We must escape </script> tags inside scripts.
                texts[script] =
                    licenseText + text.replace(/<\/script>/g, '<\\/script>');
            })
        );
        const scripts: string[] = model.scripts
            .map((script) => texts[script])
            .concat(additionalScripts);

        return (
            await transform(scripts.join('\n'), {
                minify: true,
                legalComments: 'inline',
                loader: 'js'
            })
        ).code;
    }

    /**
     * Creates a big minified bundle of all style files in the model. Also
     * internalizes all url(...) resources in the styles.
     * @param model
     * @returns all styles in a single bundle
     */
    private async getStylesBundle(
        model: IPlayerModel,
        usedFiles: LibrariesFilesList
    ): Promise<string> {
        const styleTexts = {};
        await Promise.all(
            model.styles.map(async (style) => {
                const { text, filename, library, editor, core } =
                    await this.getFileAsText(style, usedFiles);
                const licenseText = await this.generateLicenseText(
                    filename,
                    core,
                    editor,
                    library
                );
                // Give every library a virtual root so PostCSS resolves nested
                // imports and assets relative to the file that references them.
                // Restore the configured prefix only when reading from storage.
                const libraryUrl =
                    this.config.baseUrl + this.config.librariesUrl;
                const libraryRoot = library
                    ? `/${LibraryName.toUberName(library)}/`
                    : undefined;
                const from = libraryRoot ? libraryRoot + filename : filename;
                const internalizeUrls = postCssUrl({
                    url: this.urlInternalizer(
                        filename,
                        library,
                        editor,
                        core,
                        usedFiles,
                        libraryRoot
                    )
                });
                let processedCss: string;
                const pCss = postCss(
                    // add support for @import statements in CSS
                    postCssImport({
                        resolve: (importedFile, basedir) => {
                            if (libraryRoot) {
                                const resolved = path.posix.resolve(
                                    basedir,
                                    importedFile
                                );
                                if (
                                    !resolved.startsWith(libraryRoot) ||
                                    /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(
                                        importedFile
                                    ) ||
                                    importedFile.includes('\\')
                                ) {
                                    throw new Error(
                                        'Invalid library stylesheet import'
                                    );
                                }
                                return resolved;
                            }
                            return path.posix.join(
                                path.dirname(style),
                                importedFile
                            );
                        },
                        load: async (importedFile) => {
                            const { text: txt } = await this.getFileAsText(
                                libraryRoot &&
                                    importedFile.startsWith(libraryRoot)
                                    ? libraryUrl + importedFile
                                    : importedFile,
                                usedFiles
                            );
                            return txt;
                        },
                        plugins: [
                            postCssRemoveRedundantUrls(
                                undefined,
                                library
                                    ? (f) => {
                                          usedFiles.addFile(
                                              library,
                                              path.posix.join(
                                                  path.dirname(filename),
                                                  f
                                              )
                                          );
                                      }
                                    : undefined
                            ),
                            // postcss-url uses each declaration's source file.
                            // Process library URLs once after inlining imports so
                            // a skipped URL cannot be retried in the outer CSS.
                            ...(library ? [] : [internalizeUrls])
                        ]
                    }),
                    postCssRemoveRedundantUrls(
                        undefined,
                        library
                            ? (f) => {
                                  usedFiles.addFile(
                                      library,
                                      path.posix.join(path.dirname(filename), f)
                                  );
                              }
                            : undefined
                    ),
                    internalizeUrls
                );
                let oldCwd;
                try {
                    // This is a workaround for a bug in path.relative in
                    // Windows. If the current working directory includes the
                    // Turkish İ character, the resulting relative path is
                    // broken. We work around this by temporarily changing the
                    // working directory to the root. See
                    // https://github.com/Lumieducation/H5P-Nodejs-library/issues/1679#issuecomment-909344236
                    if (process.platform === 'win32') {
                        oldCwd = process.cwd();
                        process.chdir('c:');
                    }

                    try {
                        processedCss = (
                            await pCss.process(licenseText + text, {
                                from
                            })
                        )?.css;
                    } catch (error) {
                        // We retry with a more tolerant CSS parser if parsing has
                        // failed with the regular one.
                        if (error instanceof CssSyntaxError) {
                            processedCss = (
                                await pCss.process(licenseText + text, {
                                    parser: postCssSafeParser,
                                    from
                                })
                            )?.css;
                        } else {
                            throw error;
                        }
                    }
                } finally {
                    // Part of the workaround explained above.
                    if (process.platform === 'win32' && oldCwd) {
                        process.chdir(oldCwd);
                    }
                }
                styleTexts[style] = await this.minifyCss(processedCss);
            })
        );
        return model.styles.map((style) => styleTexts[style]).join('\n');
    }

    /**
     * Minifies a stylesheet. We deliberately don't lower modern CSS syntax
     * (nesting, `@container`, `color-mix`, ...) to older equivalents, as the
     * regular H5P player serves the very same stylesheets unchanged, so the
     * exported HTML supports exactly the same browsers as the player does.
     * @param css the stylesheet to minify
     * @returns the minified stylesheet; the unchanged input if minification
     * failed
     */
    private async minifyCss(css: string): Promise<string> {
        try {
            return (
                await transform(css, {
                    loader: 'css',
                    minify: true,
                    // keeps the /*!@license ... */ comments we added
                    legalComments: 'inline'
                })
            ).code;
        } catch {
            // Minification is an optimization, not a requirement, so we rather
            // bundle the unminified stylesheet than fail the whole export.
            return css;
        }
    }

    /**
     * Gets base64 encoded contents of library files that have not been used in
     * the bundle so far. Ignores files that are only used by the editor.
     * @param libraries the libraries for which to get files
     * @returns an object with the filenames of files as keys and base64 strings
     * as values
     */
    private async getUnusedLibraryFiles(
        libraries: ILibraryName[],
        usedFiles: LibrariesFilesList
    ): Promise<{ [filename: string]: string }> {
        const result: { [filename: string]: string } = {};

        await Promise.all(
            libraries.map(async (library) => {
                const ubername = LibraryName.toUberName(library);
                const allLibraryFiles =
                    await this.libraryStorage.listFiles(library);
                const unusedLibraryFiles = allLibraryFiles.filter(
                    (filename) => {
                        if (
                            !usedFiles.checkFile(library, filename) &&
                            !filename.startsWith('language/') &&
                            (filename !== 'library.json' ||
                                // We allow the library.json file for timeline
                                // as it's needed at runtime.
                                ubername.startsWith('H5P.Timeline-')) &&
                            filename !== 'semantics.json' &&
                            filename !== 'icon.svg' &&
                            filename !== 'upgrades.js' &&
                            filename !== 'presave.js'
                        ) {
                            const mt = mimetypes.lookup(
                                path.basename(filename)
                            );
                            if (
                                filename.endsWith('.js') ||
                                filename.endsWith('.css') ||
                                filename.endsWith('.json') ||
                                (mt &&
                                    (mt.startsWith('audio/') ||
                                        mt.startsWith('video/') ||
                                        mt.startsWith('image/')) &&
                                    !filename.includes('font'))
                            ) {
                                return true;
                            }
                        }
                        return false;
                    }
                );
                await Promise.all(
                    unusedLibraryFiles.map(async (unusedFile) => {
                        result[`${ubername}/${unusedFile}`] =
                            `data:${mimetypes.lookup(
                                path.basename(unusedFile)
                            )};base64,${await streamToString(
                                await this.libraryStorage.getFileStream(
                                    library,
                                    unusedFile
                                ),
                                'base64'
                            )}`;
                    })
                );
            })
        );
        return result;
    }

    /**
     * Changes the content params by internalizing all files references with
     * base64 data strings. Has a side effect on contents[cid-xxx]!
     * @param model
     */
    private async internalizeContentResources(
        model: IPlayerModel
    ): Promise<void> {
        const content = model.integration.contents[`cid-${model.contentId}`];
        const params = JSON.parse(content.jsonContent);
        const mainLibrary = LibraryName.fromUberName(content.library, {
            useWhitespace: true
        });

        const contentFiles = await this.contentFileScanner.scanForFiles(
            params,
            mainLibrary
        );
        await Promise.all(
            contentFiles.map(async (fileRef, index) => {
                if (this.isLocalPath(fileRef.filePath)) {
                    try {
                        const base64 = await streamToString(
                            await this.contentStorage.getFileStream(
                                model.contentId,
                                fileRef.filePath,
                                model.user
                            ),
                            'base64'
                        );
                        const mimetype =
                            fileRef.mimeType ||
                            mimetypes.lookup(path.extname(fileRef.filePath));
                        fileRef.context.params.path = `data:${mimetype};base64,${base64}`;
                    } catch (error) {
                        warnOnResourceError(
                            error,
                            'content',
                            mainLibrary,
                            index + 1
                        );
                    }
                }
            })
        );
        content.jsonContent = JSON.stringify(params);
        content.contentUrl = '.';
        content.url = '.';
    }

    /**
     * Returns true if the filename is not an absolute URL or empty.
     * @param filename
     */
    private isLocalPath = (filename: string): boolean =>
        !(
            filename === '' ||
            filename.toLocaleLowerCase().startsWith('http://') ||
            filename.toLocaleLowerCase().startsWith('https://')
        );

    private removeQueryString(filename: string): string {
        const questionMarkIndex = filename.indexOf('?');
        if (questionMarkIndex >= 0) {
            return filename.substring(0, questionMarkIndex);
        }
        return filename;
    }

    /**
     * Creates HTML strings out of player models.
     * @param model the player model created by H5PPlayer
     * @returns a string with HTML markup
     */
    private renderer =
        (
            mode: {
                contentResources: 'files' | 'inline';
                core: 'files' | 'inline';
                libraries: 'files' | 'inline';
            },
            options?: {
                contentResourcesPrefix?: string;
            }
        ) =>
        async (
            model: IPlayerModel
        ): Promise<{ contentFiles?: string[]; html: string }> => {
            if (mode.core === 'files') {
                throw new Error('Core mode "files" not supported yet.');
            }
            if (mode.libraries === 'files') {
                throw new Error('Library mode "files" not supported yet.');
            }

            const usedFiles = new LibrariesFilesList();
            // eslint-disable-next-line prefer-const
            let [scriptsBundle, stylesBundle] = await Promise.all([
                this.getScriptBundle(
                    model,
                    usedFiles,
                    this.defaultAdditionalScripts
                ),
                this.getStylesBundle(model, usedFiles),
                mode?.contentResources === 'inline'
                    ? this.internalizeContentResources(model)
                    : undefined
            ]);

            // Look for files in the libraries which haven't been included in the
            // bundle so far.
            const unusedFiles = await this.getUnusedLibraryFiles(
                model.dependencies,
                usedFiles
            );

            // If there are files in the directory of a library that haven't been
            // included in the bundle yet, we add those as base64 encoded variables
            // and rewire H5P.ContentType.getLibraryFilePath to return these files
            // as data urls. (needed for resource files of H5P.BranchingScenario)
            if (Object.keys(unusedFiles).length) {
                scriptsBundle = scriptsBundle.concat(
                    ` var furtherH5PInlineResources=${serializeForInlineScript(
                        unusedFiles
                    )};`,
                    getLibraryFilePathOverrideScript
                );
            }

            // If the user wants to put content resources into files, we must get
            // these files and
            let contentFiles: string[];
            if (mode.contentResources === 'files') {
                contentFiles = await this.findAndPrefixContentResources(
                    model,
                    options?.contentResourcesPrefix
                );
                scriptsBundle = scriptsBundle.concat(
                    getContentPathOverrideScript
                );
            }

            let template: IExporterTemplate;

            if (this.template) {
                // Caller has overriden the template
                template = this.template;
            } else {
                if (
                    model.integration.contents[`cid-${model.contentId}`]
                        ?.displayOptions?.frame === true
                ) {
                    // display the standard H5P frame around the content
                    template = framedTemplate;
                } else {
                    // nothing around the content
                    template = minimalTemplate;
                }
            }

            const html = template(
                {
                    ...model.integration,
                    baseUrl: '.',
                    url: '.',
                    ajax: { setFinished: '', contentUserData: '' },
                    saveFreq: false,
                    libraryUrl: ''
                },
                scriptsBundle,
                stylesBundle,
                model.contentId
            );
            return { html, contentFiles };
        };

    /**
     * A factory method that returns functions that can be passed to the url
     * option of postcss-url. The function returns the base64 encoded resource.
     * @param filename the filename of the css file being internalized
     * @param library the library name if the css file is a library file
     * @param editor true if the css file is a editor file
     * @param core true if the css file is a core file
     * @param usedFiles tracks resources included in the export
     * @param libraryRoot virtual root for imported library stylesheets
     */
    private urlInternalizer(
        filename: string,
        library: ILibraryName,
        editor: boolean,
        core: boolean,
        usedFiles: LibrariesFilesList,
        libraryRoot?: string
    ) {
        // Keep ordinals local to a stylesheet, even across parallel exports.
        let position = 0;
        return async (asset, dir?) => {
            // postcss-url also calls custom handlers for non-relative URLs.
            // These must never be resolved against the library stylesheet.
            if (
                (library && /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(asset.url)) ||
                (asset.url.startsWith('data:') && asset.url.includes('base64'))
            ) {
                return asset.url;
            }
            const mimetype = mimetypes.lookup(path.extname(asset.relativePath));

            if (library) {
                // An imported stylesheet's assets are relative to its own
                // directory. Storage paths use forward slashes on all hosts.
                const p = libraryRoot
                    ? path.posix.join(
                          path.posix.relative(libraryRoot, dir.from),
                          asset.relativePath.replace(/\\/g, '/')
                      )
                    : path.posix.join(
                          path.dirname(filename),
                          asset.relativePath
                      );
                if (
                    libraryRoot &&
                    (path.win32.isAbsolute(asset.relativePath) ||
                        p === '..' ||
                        p.startsWith('../'))
                ) {
                    log.warn(
                        `Skipped a stylesheet resource outside ${LibraryName.toUberName(library)} during HTML export.`
                    );
                    return asset.url;
                }
                const resourcePosition = ++position;
                try {
                    usedFiles.addFile(library, p);
                    return `data:${mimetype};base64,${await streamToString(
                        await this.libraryStorage.getFileStream(library, p),
                        'base64'
                    )}`;
                } catch (error) {
                    warnOnResourceError(
                        error,
                        'stylesheet',
                        library,
                        resourcePosition
                    );
                    return asset.relativePath;
                }
            }

            if (editor || core) {
                const basePath = editor
                    ? path.join(this.editorFilePath, 'styles')
                    : path.join(this.coreFilePath, 'styles');
                return `data:${mimetype};base64,${await readFile(
                    path.resolve(basePath, asset.relativePath),
                    'base64'
                )}`;
            }
            return undefined;
        };
    }
}
