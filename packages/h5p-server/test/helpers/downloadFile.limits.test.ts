import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { downloadFile } from '../../src/helpers/downloadFile';
import H5PConfig from '../../src/implementation/H5PConfig';
import InMemoryStorage from '../../src/implementation/InMemoryStorage';

describe('Content Hub package download limits', () => {
    let server: Server;
    let url: string;
    let folder: string;
    let output: string;

    beforeEach(async () => {
        vi.stubEnv('no_proxy', '127.0.0.1');
        folder = await mkdtemp(join(tmpdir(), 'hub-download-'));
        output = join(folder, 'package.h5p');
        server = createServer();
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/export`;
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await rm(folder, { recursive: true, force: true });
    });

    it('keeps unpacked size limits separate when download limits are disabled', async () => {
        const config = new H5PConfig(undefined, {
            maxFileSize: 1,
            maxTotalSize: 1
        });
        server.on('request', (_req, res) => res.end('package'));

        await downloadFile(url, output, config);

        expect(await readFile(output, 'utf8')).toBe('package');
    });

    it('accepts exactly the configured number of bytes', async () => {
        const config = new H5PConfig(undefined, {
            contentHubDownloadMaxBytes: 7,
            contentHubDownloadTimeoutMs: 5000
        });
        server.on('request', (_req, res) => res.end('package'));

        await downloadFile(url, output, config);

        expect(await readFile(output, 'utf8')).toBe('package');
    });

    it('counts across chunks and stops before the server ends the response', async () => {
        const config = new H5PConfig(undefined, {
            contentHubDownloadMaxBytes: 6,
            contentHubDownloadTimeoutMs: 2000
        });
        server.on('request', (_req, res) => {
            res.write('pack');
            setImmediate(() => res.write('age'));
        });

        await expect(downloadFile(url, output, config)).rejects.toMatchObject({
            errorId: 'content-hub-download-error',
            httpStatusCode: 413
        });
        expect(await readdir(folder)).toEqual([]);
    }, 4000);

    it('limits decoded package bytes even with a smaller HTTP Content-Length', async () => {
        const config = new H5PConfig(undefined, {
            contentHubDownloadMaxBytes: 64
        });
        const compressed = gzipSync(Buffer.alloc(1024));
        server.on('request', (_req, res) => {
            res.writeHead(200, {
                'Content-Encoding': 'gzip',
                'Content-Length': compressed.length
            });
            res.end(compressed);
        });

        await expect(downloadFile(url, output, config)).rejects.toMatchObject({
            errorId: 'content-hub-download-error',
            httpStatusCode: 413
        });
        expect(await readdir(folder)).toEqual([]);
    });

    it.each(['before headers', 'mid-body', 'during a slow stream'])(
        'enforces the download deadline %s',
        async (phase) => {
            const config = new H5PConfig(undefined, {
                contentHubDownloadTimeoutMs: 500
            });
            const closed = vi.fn();
            server.on('request', (_req, res) => {
                res.once('close', closed);
                if (phase === 'mid-body') {
                    res.write('part');
                } else if (phase === 'during a slow stream') {
                    const timer = setInterval(() => res.write('x'), 20);
                    res.once('close', () => clearInterval(timer));
                }
            });

            await expect(
                downloadFile(url, output, config)
            ).rejects.toMatchObject({
                errorId: 'content-hub-download-error',
                httpStatusCode: 504
            });
            await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
            expect(await readdir(folder)).toEqual([]);
        },
        4000
    );

    it.each([
        { contentHubDownloadMaxBytes: -1 },
        { contentHubDownloadTimeoutMs: 0.5 },
        { contentHubDownloadTimeoutMs: 2147483648 }
    ])(
        'rejects invalid limits before issuing a request (%o)',
        async (settings) => {
            const requested = vi.fn();
            server.on('request', requested);
            await expect(
                downloadFile(url, output, new H5PConfig(undefined, settings))
            ).rejects.toMatchObject({ errorId: 'content-hub-download-error' });
            expect(requested).not.toHaveBeenCalled();
            expect(await readdir(folder)).toEqual([]);
        },
        4000
    );
});

it('keeps the limits off by default and out of the settings store', async () => {
    const storage = new InMemoryStorage();
    const load = vi.spyOn(storage, 'load');
    const save = vi.spyOn(storage, 'save');
    expect(new H5PConfig()).toMatchObject({
        contentHubDownloadMaxBytes: 0,
        contentHubDownloadTimeoutMs: 0
    });
    const settings = {
        contentHubDownloadMaxBytes: 1000,
        contentHubDownloadTimeoutMs: 3000
    };
    const config = new H5PConfig(storage, settings);
    await config.load();
    expect(config).toMatchObject(settings);
    await config.save();
    for (const key of Object.keys(settings)) {
        expect(load).not.toHaveBeenCalledWith(key);
        expect(save).not.toHaveBeenCalledWith(key, expect.anything());
    }
});
