import { readdir } from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { dir, DirectoryResult } from 'tmp-promise';

import FileContentStorage from '../src/implementation/fs/FileContentStorage';
import { IContentMetadata } from '../src/types';
import { failNextWrite } from './helpers/failNextWrite';
import User from './User';

vi.mock('fs/promises', { spy: true });

const user = new User();
const createMetadata = (title: string): IContentMetadata => ({
    embedTypes: ['iframe'],
    language: '',
    mainLibrary: '',
    preloadedDependencies: [],
    title,
    defaultLanguage: 'en',
    license: 'U'
});
const failure = {
    errorId: 'storage-file-implementations:error-creating-content',
    httpStatusCode: 500
};

describe('saving content on a full disk', () => {
    let directory: DirectoryResult;
    let storage: FileContentStorage;

    beforeEach(async () => {
        directory = await dir({ unsafeCleanup: true });
        storage = new FileContentStorage(directory.path);
    });

    afterEach(async () => {
        vi.resetAllMocks();
        await directory.cleanup();
    });

    it('keeps the old content, also while the new one is written', async () => {
        await storage.addContent(createMetadata('old'), { a: 1 }, user, '1');
        await storage.addFile('1', 'a.txt', Readable.from('a'), user);
        const getContent = async (): Promise<unknown[]> => [
            await storage.getMetadata('1'),
            await storage.getParameters('1'),
            await storage.listFiles('1', user)
        ];
        const before = await getContent();
        let during: unknown[];
        failNextWrite(async () => {
            during = await getContent();
        });

        await expect(
            storage.addContent(createMetadata('new'), { a: 2 }, user, '1')
        ).rejects.toMatchObject(failure);

        expect(before).toEqual([createMetadata('old'), { a: 1 }, ['a.txt']]);
        expect(during).toEqual(before);
        await expect(getContent()).resolves.toEqual(before);
        await expect(
            readdir(path.join(directory.path, '1'))
        ).resolves.toHaveLength(3);
    });

    it('leaves nothing of new content', async () => {
        failNextWrite();
        await expect(
            storage.addContent(createMetadata('new'), {}, user, '1')
        ).rejects.toMatchObject(failure);
        await expect(readdir(directory.path)).resolves.toEqual([]);
    });
});
