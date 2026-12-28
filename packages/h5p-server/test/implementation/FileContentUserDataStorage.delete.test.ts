import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { dir, DirectoryResult } from 'tmp-promise';

import FileContentUserDataStorage from '../../src/implementation/fs/FileContentUserDataStorage';

vi.mock('fs/promises', { spy: true });

describe.each([
    ['userdata', 'deleteAllContentUserDataByContentId'],
    ['finished', 'deleteFinishedDataByContentId']
] as const)('FileContentUserDataStorage %s deletion', (suffix, remove) => {
    let directory: DirectoryResult;
    let storage: FileContentUserDataStorage;
    let file: string;
    const failure = {
        errorId: 'storage-file-implementations:error-updating-user-data',
        httpStatusCode: 500,
        replacements: {}
    };

    beforeEach(async () => {
        directory = await dir({ unsafeCleanup: true });
        storage = new FileContentUserDataStorage(directory.path);
        file = join(directory.path, `1-${suffix}.json`);
    });

    afterEach(async () => {
        await directory.cleanup();
    });

    it('rejects a failed removal without leaking the path and allows a retry', async () => {
        await writeFile(file, '[]');
        vi.mocked(rm).mockRejectedValueOnce(
            Object.assign(new Error(`permission denied for ${file}`), {
                code: 'EACCES'
            })
        );

        await expect(storage[remove]('1')).rejects.toMatchObject({
            ...failure,
            message: expect.not.stringContaining(directory.path)
        });
        await expect(readFile(file, 'utf8')).resolves.toBe('[]');

        await storage[remove]('1');
        await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(storage[remove]('1')).resolves.toBeUndefined();
    });

    it('preserves a directory found in place of the data file', async () => {
        await mkdir(file);
        const marker = join(file, 'marker');
        await writeFile(marker, 'keep');

        await expect(storage[remove]('1')).rejects.toMatchObject(failure);
        await expect(readFile(marker, 'utf8')).resolves.toBe('keep');
    });
});
