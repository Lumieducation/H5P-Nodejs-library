import path from 'path';

/**
 * Sanitizes a filename. Removes invalid characters and shortens to the max
 * length.
 * @param filename
 * @param invalidCharacterRegex
 * @param maxLength
 * @returns the sanitized filename
 */
export function generalizedSanitizeFilename(
    filename: string,
    invalidCharacterRegex: RegExp,
    maxLength: number
): string {
    // First remove all invalid characters.
    // We keep / and \ as the "filename" can be a relative path with
    // directories. We don't use the sanitize-filename package, as it
    // also removes directory separators.
    let cleanedFilename = filename.replace(invalidCharacterRegex, '');

    // Filtering can erase an entire directory (e.g. 写真/example.png).
    // Keep relative paths relative without normalizing unsafe input or
    // overriding a custom rule that removes separators.
    if (cleanedFilename.startsWith('/') || cleanedFilename.includes('//')) {
        const original = filename.split('/');
        const parts = cleanedFilename.split('/');
        if (
            parts.length === original.length &&
            !new RegExp(invalidCharacterRegex).test('f') &&
            !filename.includes('\\') &&
            original.every((part) => part && part !== '.' && part !== '..')
        ) {
            for (let i = 0; i < parts.length - 1; i++) {
                if (!parts[i]) parts[i] = 'f';
            }
            cleanedFilename = parts.join('/');
        }
    }

    // Should the filename only contain the extension now (because all
    // characters of the basename were invalid), we add a generic filename.
    let extension = path.posix.extname(cleanedFilename);
    let basename = path.posix.basename(cleanedFilename, extension);
    const dirname = path.posix.dirname(cleanedFilename);
    if (extension === '') {
        extension = basename;
        basename = 'file';
        cleanedFilename = `${dirname}/${basename}${extension}`;
    }

    // Shorten the filename if it is too long.
    const numberOfCharactersToCut = cleanedFilename.length - maxLength;
    if (numberOfCharactersToCut < 0) {
        return cleanedFilename;
    }

    const finalBasenameLength = Math.max(
        1,
        basename.length - numberOfCharactersToCut
    );
    return `${dirname}/${basename.substr(0, finalBasenameLength)}${extension}`;
}
