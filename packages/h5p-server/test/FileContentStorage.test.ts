import { Readable } from 'stream';
import { withDir } from 'tmp-promise';
import path from 'path';
import { mkdir, readdir, writeFile } from 'fs/promises';

import FileContentStorage from '../src/implementation/fs/FileContentStorage';
import { IContentMetadata } from '../src/types';

import User from './User';

describe('FileContentStorage (repository that saves content objects to a local directory)', () => {
    function createMetadataMock(): IContentMetadata {
        return {
            embedTypes: ['iframe'],
            language: '',
            mainLibrary: '',
            preloadedDependencies: [],
            title: '',
            defaultLanguage: 'en',
            license: 'U'
        };
    }

    it('assigns a new id for new content', async () => {
        await withDir(
            async ({ path: tempDirPath }) => {
                const storage = new FileContentStorage(tempDirPath);
                let id = await storage.addContent(
                    createMetadataMock(),
                    {},
                    new User()
                );
                expect(typeof id).toBe('number');
                id = await storage.addContent(
                    createMetadataMock(),
                    {},
                    new User(),
                    null
                );
                expect(typeof id).toBe('number');
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it('throws an error if the passed path is not writable', async () => {
        expect(() => new FileContentStorage('/*:%illegal-path')).toThrow();
    });

    it('throws an error if you add content to non-existent contentId', async () => {
        await withDir(
            async ({ path: tempDirPath }) => {
                const storage = new FileContentStorage(tempDirPath);
                const user = new User();

                const id = await storage.addContent(
                    createMetadataMock(),
                    {},
                    user
                );
                await expect(
                    storage.addFile(id + 1, 'test.png', null, user)
                ).rejects.toThrow(
                    'storage-file-implementations:add-file-content-not-found'
                );
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it('deletes content', async () => {
        await withDir(
            async ({ path: tempDirPath }) => {
                const user = new User();
                const storage = new FileContentStorage(tempDirPath);
                const id = await storage.addContent(
                    createMetadataMock(),
                    {},
                    user
                );
                expect((await readdir(tempDirPath)).length).toEqual(1);
                await storage.deleteContent(id, user);
                expect((await readdir(tempDirPath)).length).toEqual(0);
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it('Throws an error if non-existent content is deleted', async () => {
        await withDir(
            async ({ path: tempDirPath }) => {
                const storage = new FileContentStorage(tempDirPath);
                await expect(
                    storage.deleteContent('1', new User())
                ).rejects.toThrow(
                    'storage-file-implementations:delete-content-not-found'
                );
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it('correctly checks if content exists', async () => {
        await withDir(
            async ({ path: tempDirPath }) => {
                const user = new User();
                const storage = new FileContentStorage(tempDirPath);
                const id = await storage.addContent(
                    createMetadataMock(),
                    {},
                    user
                );
                await expect(storage.contentExists(id)).resolves.toEqual(true);
                const unusedId = 'unused-123';
                await expect(storage.contentExists(unusedId)).resolves.toEqual(
                    false
                );
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it('gets a list of content files', async () => {
        await withDir(
            async ({ path: tempDirPath }) => {
                const user = new User();
                const storage = new FileContentStorage(tempDirPath);
                const id = await storage.addContent(
                    createMetadataMock(),
                    {},
                    user
                );
                const stream1 = new Readable();
                // eslint-disable-next-line no-underscore-dangle
                stream1._read = () => {};
                stream1.push('dummy');
                stream1.push(null);
                await storage.addFile(id, 'file1.txt', stream1, user);
                const stream2 = new Readable();
                // eslint-disable-next-line no-underscore-dangle
                stream2._read = () => {};
                stream2.push('dummy');
                stream2.push(null);
                await storage.addFile(id, 'file2.txt', stream2, user);
                const files = await storage.listFiles(id, user);
                expect(files.sort()).toMatchObject(['file1.txt', 'file2.txt']);
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it("doesn't accept relative paths", async () => {
        await withDir(
            async ({ path: tempDirPath }) => {
                const user = new User();
                const storage = new FileContentStorage(tempDirPath);
                const id = await storage.addContent(
                    createMetadataMock(),
                    {},
                    user
                );
                const stream1 = new Readable();
                // eslint-disable-next-line no-underscore-dangle
                stream1._read = () => {};
                stream1.push('dummy');
                stream1.push(null);
                await expect(
                    storage.addFile(id, '../file1.txt', stream1, user)
                ).rejects.toThrow(
                    'storage-file-implementations:illegal-relative-filename'
                );
                await expect(
                    storage.fileExists(id, '../file1.txt')
                ).rejects.toThrow(
                    'storage-file-implementations:illegal-relative-filename'
                );
                await expect(
                    storage.deleteFile(id, '../file1.txt')
                ).rejects.toThrow(
                    'storage-file-implementations:illegal-relative-filename'
                );
                await expect(
                    storage.getFileStream(id, '../file1.txt', user)
                ).rejects.toThrow(
                    'storage-file-implementations:illegal-relative-filename'
                );
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it.each([
        '',
        '.',
        '..',
        '../outside',
        '..\\outside',
        '/outside',
        '123/images',
        '123\\images',
        '123\0'
    ])('rejects the content id %j in every method', async (id) => {
        await withDir(
            async ({ path: tempDirPath }) => {
                const contentPath = path.join(tempDirPath, 'content');
                const storage = new FileContentStorage(contentPath);
                const user = new User();
                const outside = path.join(tempDirPath, 'outside');
                await mkdir(outside);
                await writeFile(path.join(outside, 'secret.txt'), 'secret');

                for (const call of [
                    () =>
                        storage.addContent(createMetadataMock(), {}, user, id),
                    () =>
                        storage.addFile(
                            id,
                            'new.txt',
                            Readable.from(['new']),
                            user
                        ),
                    () => storage.contentExists(id),
                    () => storage.deleteContent(id, user),
                    () => storage.deleteFile(id, 'secret.txt'),
                    () => storage.fileExists(id, 'secret.txt'),
                    () => storage.getFileStats(id, 'secret.txt', user),
                    () => storage.getFileStream(id, 'secret.txt', user),
                    () => storage.getMetadata(id, user),
                    () => storage.getParameters(id, user),
                    () => storage.listFiles(id, user)
                ]) {
                    await expect(call()).rejects.toMatchObject({
                        errorId:
                            'storage-file-implementations:illegal-content-id',
                        httpStatusCode: 400
                    });
                }

                expect(await readdir(contentPath)).toEqual([]);
                expect(await readdir(outside)).toEqual(['secret.txt']);
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it.each(['123', '507f1f77bcf86cd799439011', 'my..content', 'a b'])(
        'accepts the content id %j',
        async (id) => {
            await withDir(
                async ({ path: tempDirPath }) => {
                    const storage = new FileContentStorage(tempDirPath);
                    await storage.addContent(
                        createMetadataMock(),
                        {},
                        new User(),
                        id
                    );
                    expect(await storage.contentExists(id)).toBe(true);
                },
                { keep: false, unsafeCleanup: true }
            );
        }
    );
});
