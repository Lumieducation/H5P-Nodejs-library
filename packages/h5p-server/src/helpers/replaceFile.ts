import { randomBytes } from 'crypto';
import {
    lstat,
    open,
    realpath,
    rename,
    rm,
    stat,
    writeFile
} from 'fs/promises';
import path from 'path';
import { setTimeout } from 'timers/promises';

import Logger from './Logger';

const log = new Logger('replaceFile');

/**
 * The errors if a file can't be replaced or can't keep its owner or mode, because
 * of permissions, because it is in use, or because the file system or a container
 * doesn't support it (EINVAL, ENOSYS, ENOTSUP). Others, e.g. a full disk, must not
 * be added: writing directly to the file would destroy it then.
 */
const notReplaceableCodes = [
    'EACCES',
    'EBUSY',
    'EINVAL',
    'ENOSYS',
    'ENOTSUP',
    'EPERM',
    'EROFS'
];

const temporaryFilePattern = /^\.h5p-[\da-f]{16}\.tmp$/;

/**
 * How often a file is renamed on Windows before it is written directly. The pauses
 * get 10 ms longer each time, so all of them together take 450 ms. There is no
 * setting, as this only has to outlast others that read the same small file.
 */
const maxRenameAttempts = 10;

interface ITarget {
    /** The owner, group and mode; undefined if the file doesn't exist yet. */
    attributes?: { gid: number; mode: number; uid: number };
    /** The path of the file, or of the real one if it is a symbolic link. */
    path: string;
}

/** The directories for which logDirectWriting has already logged a warning. */
const loggedDirectories = new Set<string>();

/**
 * Logs why files of a directory are written directly, but not for each change, as
 * user states can be saved every few seconds.
 */
function logDirectWriting(
    directory: string,
    { code, syscall }: NodeJS.ErrnoException
): void {
    if (loggedDirectories.has(directory)) {
        return;
    }
    if (loggedDirectories.size >= 1000) {
        // Each content has its own directory, so this could grow without end. It
        // only means that a warning can appear again.
        loggedDirectories.clear();
    }
    loggedDirectories.add(directory);
    log.warn(
        `Files in ${directory} can't be replaced and are written directly (${code}, ${syscall}). They can be damaged if the disk is full or the process ends.`
    );
}

const isNotReplaceable = (error: any): boolean =>
    notReplaceableCodes.includes(error?.code);

/**
 * Waits for all promises before it throws an error. If there are several, it
 * prefers those after which the files must not be written directly.
 */
async function waitForAll(promises: Promise<unknown>[]): Promise<void> {
    const errors = (await Promise.allSettled(promises)).flatMap((result) =>
        result.status === 'rejected' ? [result.reason] : []
    );
    if (errors.length > 0) {
        throw errors.find((error) => !isNotReplaceable(error)) ?? errors[0];
    }
}

/** Finds out what has to stay the same when a file is replaced. */
async function getTarget(filename: string): Promise<ITarget> {
    try {
        // Links are rare, so this is usually the only access.
        const stats = await lstat(filename);
        const isLink = stats.isSymbolicLink();
        const { gid, mode, uid } = isLink ? await stat(filename) : stats;
        return {
            attributes: { gid, mode: mode & 0o777, uid },
            path: isLink ? await realpath(filename) : filename
        };
    } catch (error) {
        if (error?.code === 'ENOENT') {
            return { path: filename };
        }
        throw error;
    }
}

/** Writes the new file. It gets the owner, group and mode of the old one. */
async function writeNewFile(
    filename: string,
    content: string,
    old: ITarget['attributes']
): Promise<void> {
    // Nobody else may read it before it has the right owner.
    const file = await open(filename, 'wx', old ? 0o600 : undefined);
    try {
        await file.writeFile(content);
        if (old) {
            const { gid, uid } = await file.stat();
            if (uid !== old.uid || gid !== old.gid) {
                await file.chown(old.uid, old.gid);
            }
            await file.chmod(old.mode);
        }
    } finally {
        await file.close();
    }
}

/**
 * Windows can refuse to replace a file while somebody has it open, e.g. a virus
 * scanner or another request. Other systems don't, so errors are final there.
 */
async function renameFile(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
        try {
            await rename(from, to);
            return;
        } catch (error) {
            if (
                process.platform !== 'win32' ||
                !isNotReplaceable(error) ||
                attempt === maxRenameAttempts
            ) {
                throw error;
            }
            await setTimeout(attempt * 10);
        }
    }
}

/**
 * Checks if a file was created by replaceFile and isn't complete yet. Such a file
 * also stays behind if the process ends while it is written.
 * @param filename the name or path of the file
 */
export function isTemporaryFile(filename: string): boolean {
    return temporaryFilePattern.test(path.basename(filename));
}

/**
 * Prepares to replace files, see replaceFile. Use this
 * - if something else has to be done first, e.g. if the old content is read: the
 *   preparation runs at the same time, so that a change waits for one access less.
 * - for files that belong together: no file is replaced before all new ones have
 *   been written. So a full disk changes none of them. Only if the process ends or
 *   there is an error while they are renamed, some can be new and others old.
 * @param filenames the paths of the files
 * @returns the function that writes the new contents (in the same order). It
 * doesn't have to be called.
 */
export function prepareToReplaceFiles(
    ...filenames: string[]
): (...contents: string[]) => Promise<void> {
    const preparation = Promise.all(filenames.map(getTarget));
    // Errors are thrown when the content is written. Without this, Node.js would
    // treat them as unhandled if that never happens.
    preparation.catch(() => undefined);

    return async (...contents) => {
        const files = (await preparation).map((target, i) => ({
            ...target,
            content: contents[i],
            // Must not contain the old name, as the new one could be too long.
            temporaryPath: path.join(
                path.dirname(target.path),
                `.h5p-${randomBytes(8).toString('hex')}.tmp`
            )
        }));
        const writeDirectly = (): Promise<void> =>
            waitForAll(files.map((f) => writeFile(f.path, f.content)));

        // Replacing a file doesn't need permissions for the file itself, so
        // write-protected ones would be changed.
        if (files.some((f) => f.attributes && !(f.attributes.mode & 0o222))) {
            await writeDirectly();
            return;
        }
        try {
            await waitForAll(
                files.map((f) =>
                    writeNewFile(f.temporaryPath, f.content, f.attributes)
                )
            );
            await waitForAll(
                files.map((f) => renameFile(f.temporaryPath, f.path))
            );
        } catch (error) {
            // An error here must not replace the original one.
            await Promise.allSettled(
                files.map((f) => rm(f.temporaryPath, { force: true }))
            );
            if (!isNotReplaceable(error)) {
                throw error;
            }
            // Links can lead to different directories.
            logDirectWriting(path.dirname(error.path ?? files[0].path), error);
            await writeDirectly();
        }
    };
}

/**
 * Creates a file or replaces its content, either completely or not at all. Use
 * this instead of `writeFile` for files that are changed while others can read
 * them: `writeFile` empties the file first, so that readers can get a part of it,
 * and an error, e.g. a full disk, destroys the old content.
 *
 * For this, the content is written to a new file, which is then renamed. Keep the
 * new file in the same directory, as files can't be renamed across file systems,
 * and its name unique, as several processes can write at the same time.
 *
 * Some files can be written, but not replaced, e.g. if they are mounted into a
 * container, if they belong to somebody else or if no files can be created in the
 * directory. They are written directly, without the advantages above.
 *
 * Owner, group, mode and symbolic links (if their target exists) are kept. Access
 * control lists and other hard links to the file aren't.
 *
 * The data isn't forced onto the disk (fsync), because this would make each call
 * wait for the disk. So it isn't safe against a power failure.
 * @param filename the path of the file
 * @param content
 * @throws the error of the file system. The old file is unchanged then, unless it
 * had to be written directly.
 */
export default async function replaceFile(
    filename: string,
    content: string
): Promise<void> {
    await prepareToReplaceFiles(filename)(content);
}
