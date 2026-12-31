import fs from 'fs';
import { join } from 'path';
import { Readable } from 'stream';
import { withDir } from 'tmp-promise';

import { downloadFile } from '../../src/helpers/downloadFile';
import type { IH5PConfig } from '../../src/types';

const { request, client } = vi.hoisted(() => {
    const request = vi.fn();
    return { request, client: vi.fn(() => request) };
});

vi.mock('../../src/helpers/HttpClient', () => ({ default: client }));

const config = {} as IH5PConfig;
const url = 'https://example.invalid/content/export';

function droppedResponse() {
    return Readable.from(
        (async function* () {
            yield 'first';
            throw new Error('disconnected');
        })()
    );
}

function withDownload(test: (path: string) => Promise<void>) {
    return withDir(({ path }) => test(join(path, 'download.h5p')), {
        unsafeCleanup: true
    });
}

it('finishes writing the complete response before returning', () =>
    withDownload(async (path) => {
        request.mockResolvedValueOnce({
            data: Readable.from(['first', 'second'])
        });
        await downloadFile(url, path, config);
        expect(await fs.promises.readFile(path, 'utf8')).toBe('firstsecond');
    }));

it(
    'rejects a dropped response and removes its partial download',
    () =>
        withDownload(async (path) => {
            const source = droppedResponse();
            request.mockResolvedValueOnce({ data: source });
            await expect(downloadFile(url, path, config)).rejects.toMatchObject(
                {
                    errorId: 'content-hub-download-error'
                }
            );
            expect(source.destroyed).toBe(true);
            expect(fs.existsSync(path)).toBe(false);
        }),
    3000
);

it('closes the response if opening the destination fails', () =>
    withDownload(async (path) => {
        const source = new Readable({ read() {} });
        request.mockResolvedValueOnce({ data: source });
        await expect(
            downloadFile(url, join(path, 'missing'), config)
        ).rejects.toMatchObject({
            errorId: 'content-hub-download-error'
        });
        expect(source.destroyed).toBe(true);
    }));

it('closes the response if the writer cannot be constructed', async () => {
    const source = new Readable({ read() {} });
    request.mockResolvedValueOnce({ data: source });
    await expect(downloadFile(url, '\0', config)).rejects.toMatchObject({
        errorId: 'content-hub-download-error'
    });
    expect(source.destroyed).toBe(true);
});

it('does not truncate the destination if creating the client fails', () =>
    withDownload(async (path) => {
        await fs.promises.writeFile(path, 'existing');
        client.mockImplementationOnce(() => {
            throw new Error('configuration failure');
        });
        await expect(downloadFile(url, path, config)).rejects.toMatchObject({
            errorId: 'content-hub-download-error'
        });
        expect(await fs.promises.readFile(path, 'utf8')).toBe('existing');
    }));

it('disposes the error response without opening the destination', () =>
    withDownload(async (path) => {
        const source = new Readable({ read() {} });
        request.mockRejectedValueOnce({
            isAxiosError: true,
            message: 'unavailable',
            response: { data: source, status: 503 }
        });
        await expect(downloadFile(url, path, config)).rejects.toMatchObject({
            errorId: 'content-hub-download-error-with-message'
        });
        expect(source.destroyed).toBe(true);
        expect(fs.existsSync(path)).toBe(false);
    }));

it('keeps the download error if partial file removal fails', () =>
    withDownload(async (path) => {
        const unlink = vi
            .spyOn(fs.promises, 'unlink')
            .mockRejectedValueOnce(new Error('cleanup failed'));
        try {
            const source = droppedResponse();
            request.mockResolvedValueOnce({ data: source });
            await expect(downloadFile(url, path, config)).rejects.toMatchObject(
                {
                    errorId: 'content-hub-download-error'
                }
            );
            expect(unlink).toHaveBeenCalledWith(path);
        } finally {
            unlink.mockRestore();
        }
    }));

it.each([
    ['ERR_BAD_REQUEST', 400, 400],
    ['ERR_BAD_REQUEST', 404, 404],
    ['ERR_BAD_RESPONSE', 503, 503],
    ['ERR_BAD_RESPONSE', 599, 599],
    ['ECONNRESET', undefined, 502],
    ['ERR_NETWORK', 302, 502],
    ['ERR_NETWORK', 400.5, 502],
    ['ERR_NETWORK', 600, 502],
    ['ERR_NETWORK', '404', 502]
] as const)(
    'maps Axios %s with response status %s to HTTP %s',
    async (code, status, expected) => {
        request.mockRejectedValueOnce({
            isAxiosError: true,
            message: 'download failed',
            code,
            response: status === undefined ? undefined : { status }
        });
        await expect(downloadFile(url, 'unused', config)).rejects.toMatchObject(
            {
                errorId: 'content-hub-download-error-with-message',
                httpStatusCode: expected,
                replacements: { message: 'download failed' }
            }
        );
    }
);
