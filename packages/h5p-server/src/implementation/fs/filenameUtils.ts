import H5pError from '../../helpers/H5pError';
import { ContentId } from '../../types';
import { generalizedSanitizeFilename } from '../utils';

/**
 * Checks for unsafe characters in a filename. Throws an error if any are found.
 * Allows paths with sub-directories, as they are needed in H5P.
 * @param filename
 */
export function checkFilename(filename: string): void {
    // Backslashes are directory separators on Windows.
    if (/\.\.[/\\]/.test(filename)) {
        throw new H5pError(
            'storage-file-implementations:illegal-relative-filename',
            { filename },
            400
        );
    }

    if (filename.startsWith('/')) {
        throw new H5pError(
            'storage-file-implementations:illegal-absolute-filename',
            { filename },
            400
        );
    }

    const unsafeCharactersRegex = /[<>:"|?*]/;
    if (unsafeCharactersRegex.test(filename)) {
        throw new H5pError(
            'storage-file-implementations:illegal-character',
            { filename },
            400
        );
    }
}

/**
 * Checks if a content id can safely be used as the name of a single directory.
 * Content ids can come directly from request URLs, so they must never be able
 * to point to another directory. Throws an error if the id is illegal.
 * @param contentId
 */
export function checkContentId(contentId: ContentId): void {
    // Ids are typed as strings, but generated ids are numbers at runtime.
    const id = contentId?.toString() ?? '';
    if (id === '' || id === '.' || id === '..' || /[/\\\0]/.test(id)) {
        throw new H5pError(
            'storage-file-implementations:illegal-content-id',
            { contentId: id },
            400
        );
    }
}

/**
 * Sanitizes a filename or path by shortening it to the specified maximum length
 * and removing the invalid characters in the RegExp. If you don't specify a
 * RegExp a very strict invalid character list will be used that only leaves
 * alphanumeric filenames untouched.
 * @param filename the filename or path (with UNIX slash separator) to sanitize
 * @param maxFileLength the filename will be shortened to this length
 * @param invalidCharactersRegex these characters will be removed from the
 * filename
 * @returns the cleaned filename
 */
export function sanitizeFilename(
    filename: string,
    maxFileLength: number,
    invalidCharactersRegex?: RegExp
): string {
    return generalizedSanitizeFilename(
        filename,
        invalidCharactersRegex ?? /[^A-Za-z0-9\-._!()/]/g,
        maxFileLength
    );
}
