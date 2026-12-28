import AsyncLock from 'async-lock';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import { dir, DirectoryResult } from 'tmp-promise';

import FileContentUserDataStorage from '../../src/implementation/fs/FileContentUserDataStorage';
import User from '../User';

const state = (userId: string) => ({
    contentId: '1',
    dataType: 'state',
    invalidate: false,
    preload: true,
    subContentId: '0',
    userId,
    userState: '{}'
});

const result = (userId: string) => ({
    contentId: '1',
    completionTime: 1000,
    finishedTimestamp: 2000,
    maxScore: 10,
    openedTimestamp: 1000,
    score: 5,
    userId
});

describe('FileContentUserDataStorage updates', () => {
    let directory: DirectoryResult;
    let storage: FileContentUserDataStorage;

    beforeEach(async () => {
        directory = await dir({ unsafeCleanup: true });
        storage = new FileContentUserDataStorage(directory.path);
    });

    afterEach(async () => {
        await directory.cleanup();
    });

    const users = Array.from({ length: 20 }, (_, i) => String(i));

    it('preserves overlapping states and orders replacements by key', async () => {
        await Promise.all([
            ...users.map((id) =>
                storage.createOrUpdateContentUserData(state(id))
            ),
            storage.createOrUpdateContentUserData({
                ...state('1'),
                contextId: 'other'
            }),
            storage.createOrUpdateContentUserData({
                ...state('1'),
                userState: 'latest'
            })
        ]);

        const saved = await Promise.all(
            users.map((id) => storage.getContentUserData('1', 'state', '0', id))
        );
        expect(saved).toEqual(
            users.map((id) => ({
                ...state(id),
                userState: id === '1' ? 'latest' : '{}'
            }))
        );
        expect(
            await storage.getContentUserData('1', 'state', '0', '1', 'other')
        ).toEqual({
            ...state('1'),
            contextId: 'other'
        });
    });

    it('preserves concurrent scores and replaces only the same user', async () => {
        await Promise.all([
            ...users.map((id) =>
                storage.createOrUpdateFinishedData(result(id))
            ),
            storage.createOrUpdateFinishedData({ ...result('1'), score: 9 })
        ]);

        const results = await storage.getFinishedDataByContentId('1');
        expect(results).toHaveLength(users.length);
        for (const id of users) {
            expect(results).toContainEqual({
                ...result(id),
                score: id === '1' ? 9 : 5
            });
        }
    });

    it('serializes invalidation with saves', async () => {
        await Promise.all([
            storage.createOrUpdateContentUserData({
                ...state('1'),
                invalidate: true
            }),
            storage.createOrUpdateContentUserData(state('2')),
            storage.deleteInvalidatedContentUserData('1')
        ]);
        expect(
            await storage.getContentUserData('1', 'state', '0', '1')
        ).toBeNull();
        expect(
            await storage.getContentUserData('1', 'state', '0', '2')
        ).toEqual(state('2'));
    });

    it('keeps other users when deleting during saves', async () => {
        const user = new User();
        await storage.createOrUpdateFinishedData(result(user.id));
        await storage.createOrUpdateContentUserData(state(user.id));
        await Promise.all([
            storage.createOrUpdateContentUserData(state('2')),
            storage.deleteAllContentUserDataByUser(user),
            storage.createOrUpdateFinishedData(result('2')),
            storage.deleteFinishedDataByUser(user)
        ]);
        expect(
            await storage.getContentUserData('1', 'state', '0', user.id)
        ).toBeNull();
        expect(
            await storage.getContentUserData('1', 'state', '0', '2')
        ).toEqual(state('2'));
        expect(await storage.getFinishedDataByContentId('1')).toEqual([
            result('2')
        ]);
    });

    it('orders whole-file deletion after pending saves', async () => {
        await Promise.all([
            storage.createOrUpdateContentUserData(state('1')),
            storage.deleteAllContentUserDataByContentId('1'),
            storage.createOrUpdateFinishedData(result('1')),
            storage.deleteFinishedDataByContentId('1')
        ]);
        expect(
            await storage.getContentUserData('1', 'state', '0', '1')
        ).toBeNull();
        expect(await storage.getFinishedDataByContentId('1')).toBeUndefined();
    });

    const readError = {
        errorId: 'storage-file-implementations:error-reading-user-data',
        httpStatusCode: 500
    };

    it.each([
        ['userdata', () => storage.createOrUpdateContentUserData(state('1'))],
        ['finished', () => storage.createOrUpdateFinishedData(result('1'))]
    ] as const)(
        'protects unreadable %s and releases the lock after failure',
        async (type, save) => {
            const file = join(directory.path, `1-${type}.json`);
            const assertPreserved = async (contents: string) => {
                await writeFile(file, contents);
                await expect(save()).rejects.toMatchObject(readError);
                expect(await readFile(file, 'utf8')).toBe(contents);
            };
            await assertPreserved('[{"truncated":');
            await assertPreserved('{}');
            await writeFile(file, '[]');
            await save();
            expect(JSON.parse(await readFile(file, 'utf8'))).toHaveLength(1);
        }
    );

    it('deletes from readable files and reports a damaged file', async () => {
        const user = new User();
        const damaged = join(directory.path, '0-userdata.json');
        await writeFile(damaged, '[');
        await storage.createOrUpdateContentUserData(state(user.id));
        await storage.createOrUpdateContentUserData({
            ...state('other'),
            contentId: '2'
        });
        await expect(
            storage.deleteAllContentUserDataByUser(user)
        ).rejects.toMatchObject(readError);
        expect(await readFile(damaged, 'utf8')).toBe('[');
        expect(
            await storage.getContentUserData('1', 'state', '0', user.id)
        ).toBeNull();
        expect(
            await storage.getContentUserData('2', 'state', '0', 'other')
        ).toEqual({ ...state('other'), contentId: '2' });
    });

    it('keeps the storage path out of lock errors', async () => {
        const acquire = vi
            .spyOn(AsyncLock.prototype, 'acquire')
            .mockImplementationOnce(() => {
                throw new Error(
                    'Too many pending tasks in queue /synthetic/private'
                );
            });
        try {
            await expect(
                storage.createOrUpdateContentUserData(state('1'))
            ).rejects.toMatchObject({
                errorId:
                    'storage-file-implementations:error-updating-user-data',
                httpStatusCode: 500,
                message: expect.not.stringContaining('/synthetic/private')
            });
        } finally {
            acquire.mockRestore();
        }
    });

    it('rejects a filesystem read failure other than a missing file', async () => {
        await mkdir(join(directory.path, '1-userdata.json'));
        await expect(
            storage.createOrUpdateContentUserData(state('1'))
        ).rejects.toMatchObject(readError);
    });

    it('does not invalidate by replacing damaged state with an empty list', async () => {
        const file = join(directory.path, '1-userdata.json');
        await writeFile(file, '[');
        await expect(
            storage.deleteInvalidatedContentUserData('1')
        ).rejects.toMatchObject(readError);
        expect(await readFile(file, 'utf8')).toBe('[');
    });
});
