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
    images: Record<string, { path: string }> = {},
    deferExportFileStreams?: boolean,
    listLibraryFiles: () => Promise<string[]> = async () => []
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
        listFiles: location === 'library' ? listFiles : listLibraryFiles,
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
        exportMaxContentPathLength: 255,
        deferExportFileStreams
    });
}

it.each(['content', 'library'] as const)(
    'defers opening each %s file until its ZIP entry is consumed when enabled',
    async (location) => {
        const first = new PassThrough();
        const reading = once(first, 'resume');
        const open = vi.fn(async (name: string) =>
            name === 'first.txt' ? first : Readable.from(['second'])
        );
        const exporter = createExporter(location, open, undefined, {}, true);
        const output = new PassThrough();
        const bytes = buffer(output);
        await exporter.createPackage('1', output, new User());
        await reading;
        const started = open.mock.calls.length;
        first.end('first');

        const zip = await yauzl.fromBuffer(await bytes);
        try {
            expect(started).toBe(1);
            expect(open.mock.calls).toEqual([['first.txt'], ['second.txt']]);
            const entries = await zip.readEntries();
            const folder =
                location === 'content' ? 'content' : 'H5P.Sample-1.0';
            expect(entries.map((entry) => entry.filename)).toEqual([
                'content/content.json',
                'h5p.json',
                `${folder}/first.txt`,
                `${folder}/second.txt`
            ]);
            expect(await buffer(await entries[2].openReadStream())).toEqual(
                Buffer.from('first')
            );
            expect(await buffer(await entries[3].openReadStream())).toEqual(
                Buffer.from('second')
            );
        } finally {
            await zip.close();
        }
    }
);

it('stops the active reader and skips queued files on a deferred export disconnect', async () => {
    const first = new PassThrough();
    const reading = once(first, 'resume');
    const open = vi.fn(async () => first);
    const exporter = createExporter('content', open, undefined, {}, true);
    const output = new PassThrough();
    await exporter.createPackage('1', output, new User());
    await reading;
    output.destroy();
    await setImmediate();
    expect(first.destroyed).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
});

it('destroys a deferred reader that opens after a disconnect', async () => {
    let resolveOpen: (stream: Readable) => void;
    const pending = new Promise<Readable>((resolve) => {
        resolveOpen = resolve;
    });
    const open = vi.fn(() => pending);
    const exporter = createExporter('library', open, undefined, {}, true);
    const output = new PassThrough();
    await exporter.createPackage('1', output, new User());
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    output.destroy();
    await setImmediate();
    const late = new PassThrough();
    resolveOpen(late);
    await setImmediate();
    expect(late.destroyed).toBe(true);
    expect(open).toHaveBeenCalledOnce();
});

it.each([new Error('storage unavailable'), undefined])(
    'reports a deferred opening failure (%s) after setup on the destination',
    async (cause) => {
        const first = new PassThrough();
        const exporter = createExporter(
            'content',
            async (name) => {
                if (name === 'first.txt') return first;
                throw cause;
            },
            undefined,
            {},
            true
        );
        const output = new PassThrough();
        const failed = once(output, 'error');
        await exporter.createPackage('1', output, new User());
        first.end('first');
        const [error] = await failed;
        expect(error).toBeInstanceOf(Error);
        if (cause) expect(error).toBe(cause);
        expect(output.writableFinished).toBe(false);
    }
);

it('rejects setup if a deferred open fails during library discovery', async () => {
    const cause = new Error('read unavailable');
    const open = vi.fn(async () => {
        throw cause;
    });
    let resume: (files: string[]) => void;
    const listing = new Promise<string[]>((resolve) => {
        resume = resolve;
    });
    const exporter = createExporter(
        'content',
        open,
        undefined,
        {},
        true,
        () => listing
    );
    const output = new PassThrough();
    await expect(exporter.createPackage('1', output, new User())).rejects.toBe(
        cause
    );
    expect(output.destroyed).toBe(false);
    resume(['late.txt']);
    await setImmediate();
    expect(open).toHaveBeenCalledOnce();
    output.destroy();
});

it('forwards deferred read errors without opening the next file', async () => {
    const first = new PassThrough();
    const reading = once(first, 'resume');
    const open = vi.fn(async () => first);
    const exporter = createExporter('library', open, undefined, {}, true);
    const output = new PassThrough();
    const failed = once(output, 'error');
    await exporter.createPackage('1', output, new User());
    await reading;
    const cause = new Error('storage read failed');
    first.write('partial');
    first.destroy(cause);
    expect(await failed).toEqual([cause]);
    expect(open).toHaveBeenCalledOnce();
});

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
