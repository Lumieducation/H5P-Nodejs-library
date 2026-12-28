import { once } from 'events';
import { PassThrough, Readable, Writable } from 'stream';
import { buffer, json } from 'stream/consumers';
import { setImmediate } from 'timers/promises';
import yauzl from 'yauzl-promise';

import LibraryManager from '../src/LibraryManager';
import PackageExporter from '../src/PackageExporter';
import type { IContentStorage } from '../src/types';
import User from './User';

function createExporter(
    location: 'content' | 'library',
    getFileStream: (filename: string) => Promise<Readable>,
    listFiles: () => Promise<string[]> = async () => [
        'first.txt',
        'second.txt'
    ],
    images: Record<string, { path: string }> = {}
) {
    const library = {
        machineName: 'H5P.Sample',
        majorVersion: 1,
        minorVersion: 0
    };
    const manager = {
        getSemantics: async () =>
            Object.keys(images).map((name) => ({ name, type: 'image' })),
        libraryStorage: { getLibrary: async () => ({}) },
        listFiles: async () => (location === 'library' ? listFiles() : []),
        getFileStream: (_owner: unknown, filename: string) =>
            getFileStream(filename)
    } as unknown as LibraryManager;
    const storage = {
        contentExists: async () => true,
        getParameters: async () => images,
        getMetadata: async () => ({
            mainLibrary: library.machineName,
            preloadedDependencies: [library]
        }),
        listFiles: async () => (location === 'content' ? listFiles() : []),
        getFileStream: (_owner: unknown, filename: string) =>
            getFileStream(filename)
    } as unknown as IContentStorage;
    return new PackageExporter(manager, storage, {
        exportMaxContentPathLength: 255
    });
}

it('writes a shared long image path once and points every reference to its ZIP entry', async () => {
    const shared = `images/${'a'.repeat(244)}.png`;
    const distinct = `images/${'a'.repeat(245)}.png`;
    const images = {
        first: { path: shared },
        other: { path: distinct },
        again: { path: shared },
        short: { path: 'images/small.png' }
    };
    const exporter = createExporter(
        'content',
        async () => Readable.from(['image data']),
        async () => [shared, distinct, 'images/small.png'],
        images
    );
    const output = new PassThrough();
    const [bytes] = await Promise.all([
        buffer(output),
        exporter.createPackage('1', output, new User())
    ]);
    const zip = await yauzl.fromBuffer(bytes);
    try {
        const entries = await zip.readEntries();
        const manifest = entries.find(
            (entry) => entry.filename === 'content/content.json'
        );
        const params = (await json(
            await manifest.openReadStream()
        )) as typeof images;
        expect(params.first.path).toBe(params.again.path);
        expect(params.first.path).not.toBe(shared);
        expect(params.other.path).not.toBe(params.first.path);
        expect(params.short.path).toBe('images/small.png');
        expect(
            entries
                .map((entry) => entry.filename)
                .filter((name) => name.startsWith('content/images/'))
                .sort()
        ).toEqual(
            [params.first.path, params.other.path, params.short.path]
                .map((name) => `content/${name}`)
                .sort()
        );
    } finally {
        await zip.close();
    }
});

it.each(['content', 'library'] as const)(
    'aborts an export when an open %s file later fails',
    async (location) => {
        const first = new PassThrough();
        const second = new PassThrough();
        const reading = once(first, 'resume');
        const exporter = createExporter(location, async (name) =>
            name === 'first.txt' ? first : second
        );
        const output = new Writable({
            write: (_data, _encoding, done) => done()
        });
        const cause = new Error('storage read failed');
        // Observe the source as well so an unhandled error cannot terminate the test.
        first.once('error', () => {});
        await exporter.createPackage('1', output, new User());
        expect(output.writableFinished).toBe(false);
        await reading;
        const observed = vi.fn();
        output.once('error', observed);
        first.write('one chunk');
        first.destroy(cause);
        await setImmediate();

        expect(observed).toHaveBeenCalledExactlyOnceWith(cause);
        expect(output.destroyed).toBe(true);
        expect(output.writableFinished).toBe(false);
        expect(second.destroyed).toBe(true);
    }
);

it('rejects setup with an entry error while another file is opening', async () => {
    const first = new PassThrough();
    first.once('error', () => {});
    const reading = once(first, 'resume');
    const second = new PassThrough();
    let finishOpening: (stream: Readable) => void;
    const pending = new Promise<Readable>((resolve) => {
        finishOpening = resolve;
    });
    const exporter = createExporter('content', async (name) =>
        name === 'first.txt' ? first : pending
    );
    const output = new Writable({ write: (_data, _encoding, done) => done() });
    const cause = new Error('storage read failed during setup');
    const rejected = vi.fn();
    const setup = exporter
        .createPackage('1', output, new User())
        .catch(rejected);
    await reading;
    first.write('one chunk');
    first.destroy(cause);
    await setImmediate();
    try {
        expect(rejected).toHaveBeenCalledExactlyOnceWith(cause);
        expect(output.destroyed).toBe(false);
    } finally {
        finishOpening(second);
        await setup;
        await setImmediate();
        output.destroy();
    }
    expect(second.destroyed).toBe(true);
});

it('cleans up queued readers if the destination closes during an export', async () => {
    const first = new PassThrough();
    const second = new PassThrough();
    const exporter = createExporter('content', async (name) =>
        name === 'first.txt' ? first : second
    );
    const output = new Writable({ write: (_data, _encoding, done) => done() });
    await exporter.createPackage('1', output, new User());
    output.destroy();
    await setImmediate();
    expect(first.destroyed).toBe(true);
    expect(second.destroyed).toBe(true);
});

it('keeps an opening failure on the setup promise', async () => {
    const cause = new Error('storage could not open file');
    const exporter = createExporter('content', async () => {
        throw cause;
    });
    const output = new Writable({ write: (_data, _encoding, done) => done() });
    await expect(exporter.createPackage('1', output, new User())).rejects.toBe(
        cause
    );
    expect(output.destroyed).toBe(false);
    output.destroy();
});

it.each(['content', 'library'] as const)(
    'does not open a %s file after cancellation during listing',
    async (location) => {
        let resume: (files: string[]) => void;
        const listing = new Promise<string[]>((resolve) => {
            resume = resolve;
        });
        const open = vi.fn(async () => Readable.from(['example']));
        const output = new Writable({
            write: (_data, _encoding, done) => done()
        });
        const exporter = createExporter(location, open, async () => {
            output.destroy();
            return listing;
        });

        await expect(
            exporter.createPackage('1', output, new User())
        ).rejects.toMatchObject({
            code: 'ERR_STREAM_PREMATURE_CLOSE'
        });
        // The listing can resolve after the caller already saw the failure.
        resume(['late.txt']);
        await setImmediate();
        expect(open).not.toHaveBeenCalled();
    }
);

it.each([
    ['content', undefined],
    ['library', undefined],
    ['content', new Error('destination failed')],
    ['library', new Error('destination failed')]
] as const)(
    'stops before the %s reader when destroy(%s) precedes close',
    async (location, cause) => {
        const open = vi.fn(async () => Readable.from(['example']));
        const output = new Writable({
            write: (_data, _encoding, done) => done()
        });
        const exporter = createExporter(location, open, async () => {
            output.destroy(cause);
            return ['late.txt'];
        });

        const setup = exporter.createPackage('1', output, new User());
        if (cause) {
            await expect(setup).rejects.toBe(cause);
        } else {
            await expect(setup).rejects.toMatchObject({
                code: 'ERR_STREAM_PREMATURE_CLOSE'
            });
        }
        await setImmediate();
        expect(open).not.toHaveBeenCalled();
        expect(output.listenerCount('error')).toBe(0);
    }
);
