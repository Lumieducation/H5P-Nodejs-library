import { isAxiosError } from 'axios';
import fs from 'fs';
import type { Readable } from 'stream';
import { pipeline } from 'stream/promises';

import { IH5PConfig } from '../types';
import H5pError from './H5pError';
import HttpClient from './HttpClient';

/**
 * Downloads a Content Hub package into a temporary file.
 * @param fileUrl the package URL
 * @param outputLocationPath the temporary destination
 * @param config the HTTP client configuration
 * @throws H5pError if requesting or writing the package fails
 */
export async function downloadFile(
    fileUrl: string,
    outputLocationPath: string,
    config: IH5PConfig
): Promise<any> {
    let source: Readable;
    try {
        const response = await HttpClient(config)<Readable>({
            method: 'get',
            url: fileUrl,
            responseType: 'stream'
        });
        source = response.data;
    } catch (reason) {
        if (isAxiosError<Readable>(reason)) {
            reason.response?.data?.destroy?.();
            // Axios codes describe the failure, not the upstream HTTP status.
            const status = reason.response?.status;
            throw new H5pError(
                'content-hub-download-error-with-message',
                { message: reason.message },
                Number.isInteger(status) && status >= 400 && status <= 599
                    ? status
                    : 502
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
        await pipeline(source, writer);
    } catch {
        // The writer can fail synchronously before pipeline owns the response.
        source.destroy();
        if (opened) {
            try {
                await fs.promises.unlink(outputLocationPath);
            } catch {
                // Preserve the transfer error. The editor also cleans up its temp file.
            }
        }
        throw new H5pError('content-hub-download-error');
    }
}
