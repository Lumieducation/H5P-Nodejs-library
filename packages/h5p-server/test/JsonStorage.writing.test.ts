import { open, readdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { setTimeout } from 'timers/promises';
import { dir, DirectoryResult } from 'tmp-promise';

import JsonStorage from '../src/implementation/fs/JsonStorage';
import { failNextWrite } from './helpers/failNextWrite';

vi.mock('fs/promises', { spy: true });

describe('writing the file of JsonStorage', () => {
    let directory: DirectoryResult;
    let file: string;
    let storage: JsonStorage;

    beforeEach(async () => {
        directory = await dir({ unsafeCleanup: true });
        file = path.join(directory.path, 'config.json');
        await writeFile(file, '{"a":"old"}');
        storage = await JsonStorage.create(file);
    });

    afterEach(async () => {
        vi.resetAllMocks();
        await directory.cleanup();
    });

    it('keeps the old file after an error', async () => {
        const error = failNextWrite();
        await expect(storage.save('a', 'new')).rejects.toBe(error);
        await expect(readFile(file, 'utf-8')).resolves.toBe('{"a":"old"}');
        await expect(readdir(directory.path)).resolves.toEqual(['config.json']);

        await storage.save('b', 1);
        await expect(readFile(file, 'utf-8')).resolves.toBe(
            '{"a":"new","b":1}'
        );
    });

    it('keeps the values of all simultaneous calls', async () => {
        const original =
            await vi.importActual<typeof import('fs/promises')>('fs/promises');
        let slowSave: Promise<unknown>;
        await new Promise<void>((resolve) => {
            vi.mocked(open).mockImplementationOnce(async (...args) => {
                resolve();
                await setTimeout(50);
                return original.open(...args);
            });
            slowSave = storage.save('b', 1);
        });
        // The first call doesn't know this value and would be done later.
        await Promise.all([slowSave, storage.save('c', 2)]);
        await expect(readFile(file, 'utf-8')).resolves.toBe(
            '{"a":"old","b":1,"c":2}'
        );
    });
});
