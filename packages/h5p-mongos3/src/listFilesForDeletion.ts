import type { ListObjectsV2Output, S3 } from '@aws-sdk/client-s3';

/**
 * Collect every relative filename before starting any deletes. The public
 * listFiles fallback cannot distinguish an empty prefix from a failed read.
 */
export default async function listFilesForDeletion(
    s3: S3,
    bucket: string,
    prefix: string
): Promise<string[]> {
    const files: string[] = [];
    const seen = new Set<string>();
    let continuation: string | undefined;
    do {
        let page: ListObjectsV2Output;
        try {
            // eslint-disable-next-line no-await-in-loop
            page = await s3.listObjectsV2({
                Bucket: bucket,
                Prefix: prefix,
                ContinuationToken: continuation,
                MaxKeys: 1000
            });
        } catch {
            // The deletion handler logs the message. Omit provider details.
            throw new Error('Could not list files for deletion.');
        }

        // S3 omits Contents for an empty prefix.
        const objects = page.Contents ?? [];
        if (page.KeyCount !== undefined && page.KeyCount !== objects.length) {
            throw new Error('Incomplete S3 object list.');
        }
        for (const object of objects) {
            if (!object.Key?.startsWith(prefix)) {
                throw new Error('Unexpected S3 object in listing.');
            }
            files.push(object.Key.slice(prefix.length));
        }

        continuation = page.NextContinuationToken;
        if (
            Boolean(page.IsTruncated) !== Boolean(continuation) ||
            (continuation && seen.has(continuation))
        ) {
            throw new Error('Invalid S3 continuation.');
        }
        if (continuation) seen.add(continuation);
    } while (continuation);
    return files;
}
