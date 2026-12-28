import { isAxiosError } from 'axios';
import fs from 'fs';
import { type Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';

import { IH5PConfig } from '../types';
import H5pError from './H5pError';
import HttpClient from './HttpClient';

// Axios versions supported by this package do not all enforce maxContentLength
// on streams. Count the decoded bytes before forwarding them to the file.
function limitBytes(maxBytes: number): Transform {
    let received = 0;
    return new Transform({
        transform(chunk: Buffer, _encoding, callback) {
            received += chunk.length;
            if (received > maxBytes) {
                callback(new H5pError('content-hub-download-error', {}, 413));
                return;
            }
            callback(null, chunk);
        }
    });
}

/**
 * Downloads a Content Hub package into a temporary file.
 * @param fileUrl the package URL
 * @param outputLocationPath the temporary destination
 * @param config the HTTP client configuration
 * @throws H5pError if requesting or writing the package fails, including
 * exceeding the configured size (413) or deadline (504)
 */
export async function downloadFile(
    fileUrl: string,
    outputLocationPath: string,
    config: IH5PConfig
): Promise<any> {
    const maxBytes = config.contentHubDownloadMaxBytes ?? 0;
    const timeoutMs = config.contentHubDownloadTimeoutMs ?? 0;
    if (
        !Number.isSafeInteger(maxBytes) ||
        maxBytes < 0 ||
        !Number.isSafeInteger(timeoutMs) ||
        timeoutMs < 0 ||
        timeoutMs > 2147483647
    ) {
        throw new H5pError('content-hub-download-error');
    }

    const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
    let source: Readable;
    try {
        const response = await HttpClient(config)<Readable>({
            method: 'get',
            url: fileUrl,
            responseType: 'stream',
            signal
        });
        source = response.data;
    } catch (reason) {
        if (signal?.aborted) {
            throw new H5pError('content-hub-download-error', {}, 504);
        }
        if (isAxiosError<Readable>(reason)) {
            reason.response?.data?.destroy?.();
            throw new H5pError(
                'content-hub-download-error-with-message',
                { message: reason.message },
                Number.parseInt(reason.code, 10)
            );
        }
        throw new H5pError('content-hub-download-error');
    }

    let opened = false;
    try {
        const writer = fs.createWriteStream(outputLocationPath);
        writer.once('open', () => {
            opened = true;
        });
        if (maxBytes) {
            await pipeline(source, limitBytes(maxBytes), writer, { signal });
        } else {
            await pipeline(source, writer, { signal });
        }
    } catch (reason) {
        // The writer can fail synchronously before pipeline owns the response.
        source.destroy();
        if (opened) {
            try {
                await fs.promises.unlink(outputLocationPath);
            } catch {
                // Preserve the transfer error. The editor also cleans up its temp file.
            }
        }
        if (reason instanceof H5pError) {
            throw reason;
        }
        throw new H5pError(
            'content-hub-download-error',
            {},
            signal?.aborted ? 504 : 500
        );
    }
}
