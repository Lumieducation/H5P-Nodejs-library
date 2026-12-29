import { readdir, rm } from 'fs/promises';
import path from 'path';
import { setTimeout } from 'timers/promises';
import { dir, DirectoryResult } from 'tmp-promise';

import FileLibraryStorage from '../src/implementation/fs/FileLibraryStorage';
import { ILibraryMetadata } from '../src/types';
import { failNextWrite } from './helpers/failNextWrite';

vi.mock('fs/promises', { spy: true });

const library: ILibraryMetadata = {
    machineName: 'Test',
    majorVersion: 1,
    minorVersion: 0,
    patchVersion: 0,
    runnable: 1,
    title: 'old'
};

let directory: DirectoryResult;
let storage: FileLibraryStorage;

beforeEach(async () => {
    directory = await dir({ unsafeCleanup: true });
    storage = new FileLibraryStorage(directory.path);
    await storage.addLibrary(library, false);
});

afterEach(async () => {
    vi.resetAllMocks();
    await directory.cleanup();
});

const changes: [string, () => Promise<unknown>][] = [
    [
        'updateLibrary',
        () => storage.updateLibrary({ ...library, title: 'new' })
    ],
    [
        'updateAdditionalMetadata',
        () => storage.updateAdditionalMetadata(library, { restricted: true })
    ]
];

it.each(changes)(
    'keeps the library usable if %s fails and while it runs',
    async (_method, change) => {
        const before = await storage.getLibrary(library);
        let during: unknown[];
        failNextWrite(async () => {
            during = [
                await storage.getLibrary(library),
                await storage.listFiles(library)
            ];
        });
        await expect(change()).rejects.toThrow('no space left');
        expect(during).toEqual([before, ['library.json']]);
        await expect(storage.getLibrary(library)).resolves.toEqual(before);
        await expect(
            readdir(path.join(directory.path, 'Test-1.0'))
        ).resolves.toEqual(['library.json']);
    }
);

it('deletes a library completely if library.json is replaced at the same time', async () => {
    await storage.deleteLibrary(library);
    for (let i = 0; i < 300; i += 1) {
        await storage.addLibrary(library, false);
        const change = storage
            .updateAdditionalMetadata(library, { restricted: true })
            .catch(() => undefined);
        await setTimeout(Math.random());
        await storage.deleteLibrary(library);
        await change;
        await expect(readdir(directory.path)).resolves.toEqual([]);
    }
});

it.each([
    ['ENOTEMPTY', 3],
    ['EBUSY', 1]
])(
    'reports that a library could not be deleted: %s',
    async (code, numberOfAttempts) => {
        const failure = Object.assign(new Error(code), { code });
        vi.mocked(rm).mockRejectedValue(failure);
        await expect(storage.deleteLibrary(library)).rejects.toBe(failure);
        expect(rm).toHaveBeenCalledTimes(numberOfAttempts);
    }
);
