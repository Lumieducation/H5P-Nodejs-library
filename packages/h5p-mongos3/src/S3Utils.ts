import { S3, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import crypto from 'crypto';

import { H5pError, Logger, utils } from '@lumieducation/h5p-server';

const { generalizedSanitizeFilename } = utils;

const log = new Logger('S3Utils');
const defaultInvalidCharacters = /[^A-Za-z0-9\-._!()@/]/;

export function getS3UploadDebugMessage(error: {
    $metadata?: { httpStatusCode?: number };
}): string | undefined {
    const status = error?.$metadata?.httpStatusCode;
    return Number.isInteger(status) && status >= 400 && status <= 599
        ? `S3 returned HTTP ${status}`
        : undefined;
}

// A missing S3 key can produce a 403 when the caller cannot list the bucket.
// Callers should keep inaccessible and missing files indistinguishable.
export function isMissingOrInaccessibleHead(error: {
    $metadata?: { httpStatusCode?: number };
}): boolean {
    const status = error?.$metadata?.httpStatusCode;
    return status === 401 || status === 403 || status === 404;
}

/**
 * Checks if the filename can be used in S3 storage. Throws errors if the
 * filename is not valid
 * @param filename the filename to check
 * @returns no return value; throws errors if the filename is not valid
 */
export function validateFilename(
    filename: string,
    invalidCharactersRegExp?: RegExp
): void {
    if (/\.\.\//.test(filename)) {
        log.error('Relative paths in filenames are not allowed');
        throw new H5pError('illegal-filename', { filename }, 400);
    }
    if (filename.startsWith('/')) {
        log.error('Absolute paths in filenames are not allowed');
        throw new H5pError('illegal-filename', { filename }, 400);
    }

    // See https://docs.aws.amazon.com/AmazonS3/latest/dev/UsingMetadata.html
    // for a list of problematic characters. We filter all of them out
    // expect for ranges of non-printable ASCII characters:
    // &$@=;:+ ,?\\{^}%`]'">[~<#

    // Global and sticky patterns carry lastIndex between calls to test().
    // Start at zero without changing a shared storage option.
    const invalidCharacters = invalidCharactersRegExp
        ? new RegExp(invalidCharactersRegExp)
        : defaultInvalidCharacters;
    if (invalidCharacters.test(filename)) {
        log.error('Found illegal character in filename');
        throw new H5pError('illegal-filename', { filename }, 400);
    }
}

/**
 * Temporary and content storage historically accepted the default character
 * set even with a stricter sanitizer. Keep those names usable and allow a
 * configured rule to admit additional characters in media names.
 */
export function validateMediaFilename(
    filename: string,
    invalidCharactersRegExp?: RegExp
): void {
    // Never let a relaxed character rule introduce Windows paths or controls.
    const useCustomRule =
        invalidCharactersRegExp &&
        defaultInvalidCharacters.test(filename) &&
        !/^[a-z]:|[\\\p{Cc}]/iu.test(filename);
    validateFilename(
        filename,
        useCustomRule ? invalidCharactersRegExp : undefined
    );
}

/**
 * Sanitizes a filename or path by shortening it to the specified maximum length
 * and removing the invalid characters in the RegExp. If you don't specify a
 * RegExp a very strict invalid character list will be used that only leaves
 * alphanumeric filenames untouched.
 * @param filename the filename or path (with UNIX slash separator) to sanitize
 * @param maxFileLength the filename will be shortened to this length
 * @param invalidCharactersRegExp these characters will be removed from the
 * filename
 * @returns the cleaned filename
 */
export function sanitizeFilename(
    filename: string,
    maxFileLength: number,
    invalidCharactersRegExp?: RegExp
): string {
    return generalizedSanitizeFilename(
        filename,
        invalidCharactersRegExp ?? new RegExp(defaultInvalidCharacters, 'g'),
        maxFileLength
    );
}

/**
 * Deletes a list of objects from the S3 bucket. We can't use the normal
 * S3.deleteObjects function as it doesn't generate the MD5 hash needed by S3.
 * @param keys a list of keys to delete
 * @param bucket
 * @param s3
 * @param mode Library updates keep their previous best-effort behavior for per-key errors.
 */
export async function deleteObjects(
    keys: string[],
    bucket: string,
    s3: S3,
    mode: 'delete' | 'library-update' = 'delete'
): Promise<void> {
    // S3 batch deletes only work with 1000 files at a time, so we
    // might have to do this in several requests.

    let failedBatches = 0;

    while (keys.length > 0) {
        const nextFiles = keys.splice(0, 1000);
        if (nextFiles.length > 0) {
            log.debug(
                `Batch deleting ${nextFiles.length} file(s) in S3 storage.`
            );
            const deleteParams = {
                Bucket: bucket,
                Delete: {
                    Objects: nextFiles.map((key) => ({
                        Key: key
                    }))
                }
            };
            const deletePayload = JSON.stringify(deleteParams.Delete);
            const md5Hash = crypto
                .createHash('md5')
                .update(deletePayload)
                .digest('base64');
            const command = new DeleteObjectsCommand(deleteParams);
            command.middlewareStack.add(
                (next) => async (args) => {
                    (args.request as any).headers['Content-MD5'] = md5Hash;
                    return next(args);
                },
                {
                    step: 'build'
                }
            );
            try {
                const result = await s3.send(command);
                // A successful HTTP response can still report individual failures.
                if (result?.Errors?.length) {
                    log.error('S3 rejected one or more file deletions.');
                    if (mode === 'delete') failedBatches += 1;
                } else {
                    log.debug('Deleted files in S3 storage.');
                }
            } catch {
                log.error(
                    'S3 batch deletion failed. Continuing with remaining batches.'
                );
                failedBatches += 1;
            }
        }
    }
    // Both storage adapters log this message. Provider errors can contain keys.
    if (failedBatches > 0) {
        throw new Error(
            `Errors while deleting files in S3 storage. Failed batches: ${failedBatches}.`
        );
    }
}

/** A truncated page cannot advance to a fresh continuation token. */
export class InvalidS3ContinuationError extends Error {}

/** Read relative names for public listings without returning partial pages. */
export async function listS3Files(
    s3: S3,
    bucket: string,
    prefix: string
): Promise<string[]> {
    const files: string[] = [];
    const seen = new Set<string>();
    let continuation: string | undefined;
    do {
        log.debug('Requesting list from S3 storage.');
        // eslint-disable-next-line no-await-in-loop
        const page = await s3.listObjectsV2({
            Bucket: bucket,
            Prefix: prefix,
            ContinuationToken: continuation,
            MaxKeys: 1000
        });
        continuation = page.IsTruncated
            ? page.NextContinuationToken
            : undefined;
        if (page.IsTruncated) {
            if (!continuation || seen.has(continuation)) {
                throw new InvalidS3ContinuationError(
                    'Invalid S3 continuation.'
                );
            }
            seen.add(continuation);
        }
        for (const object of page.Contents) {
            files.push(object.Key.slice(prefix.length));
        }
    } while (continuation);
    return files;
}
