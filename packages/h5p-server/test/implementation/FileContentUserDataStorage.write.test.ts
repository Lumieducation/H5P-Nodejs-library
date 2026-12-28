import { writeFile } from 'fs/promises';
import { dir, DirectoryResult } from 'tmp-promise';

import FileContentUserDataStorage from '../../src/implementation/fs/FileContentUserDataStorage';
import User from '../User';

vi.mock('fs/promises', { spy: true });

describe('FileContentUserDataStorage write failures', () => {
    const user = new User();
    const state = {
        contentId: '1',
        dataType: 'state',
        invalidate: true,
        preload: true,
        subContentId: '0',
        userId: user.id,
        userState: 'original'
    };
    const finished = {
        completionTime: 5,
        contentId: '1',
        finishedTimestamp: 10,
        maxScore: 10,
        openedTimestamp: 5,
        score: 3,
        userId: user.id
    };
    let directory: DirectoryResult;
    let storage: FileContentUserDataStorage;

    beforeEach(async () => {
        directory = await dir({ unsafeCleanup: true });
        storage = new FileContentUserDataStorage(directory.path);
        await storage.createOrUpdateContentUserData(state);
        await storage.createOrUpdateFinishedData(finished);
    });

    afterEach(async () => {
        await directory.cleanup();
    });

    it('does not create a state file during invalidation', async () => {
        vi.mocked(writeFile).mockClear();
        await storage.deleteInvalidatedContentUserData('missing');
        expect(writeFile).not.toHaveBeenCalled();
    });

    it('leaves valid states untouched during invalidation', async () => {
        const valid = { ...state, invalidate: false };
        await storage.createOrUpdateContentUserData(valid);
        vi.mocked(writeFile).mockClear();

        await storage.deleteInvalidatedContentUserData(state.contentId);

        expect(writeFile).not.toHaveBeenCalled();
        await expect(storage.getContentUserDataByUser(user)).resolves.toEqual([
            valid
        ]);
    });

    it('skips state files belonging only to other users', async () => {
        const other = { ...state, contentId: '2', userId: 'other' };
        await storage.createOrUpdateContentUserData(other);
        vi.mocked(writeFile).mockClear();

        await storage.deleteAllContentUserDataByUser(user);

        expect(writeFile).toHaveBeenCalledOnce();
        await expect(storage.getContentUserDataByUser(user)).resolves.toEqual(
            []
        );
        await expect(
            storage.getContentUserDataByContentIdAndUser('2', 'other')
        ).resolves.toEqual([other]);
    });

    it('skips completion files belonging only to other users', async () => {
        const other = { ...finished, contentId: '2', userId: 'other' };
        await storage.createOrUpdateFinishedData(other);
        vi.mocked(writeFile).mockClear();

        await storage.deleteFinishedDataByUser(user);

        expect(writeFile).toHaveBeenCalledOnce();
        await expect(storage.getFinishedDataByUser(user)).resolves.toEqual([]);
        await expect(storage.getFinishedDataByContentId('2')).resolves.toEqual([
            other
        ]);
    });

    it.each([
        [
            'states',
            () => storage.deleteAllContentUserDataByUser(user),
            () => storage.getContentUserDataByUser(user)
        ],
        [
            'completions',
            () => storage.deleteFinishedDataByUser(user),
            () => storage.getFinishedDataByUser(user)
        ]
    ] as const)(
        'continues deleting %s in other files after a write failure',
        async (_label, remove, read) => {
            await storage.createOrUpdateContentUserData({
                ...state,
                contentId: '2'
            });
            await storage.createOrUpdateFinishedData({
                ...finished,
                contentId: '2'
            });
            vi.mocked(writeFile).mockRejectedValueOnce(
                new Error('write failed')
            );

            await expect(remove()).rejects.toMatchObject({
                errorId: 'storage-file-implementations:user-data-write-failed'
            });
            await expect(read()).resolves.toHaveLength(1);
        }
    );

    it.each([
        [
            'save state',
            () =>
                storage.createOrUpdateContentUserData({
                    ...state,
                    userState: 'new'
                })
        ],
        [
            'invalidate state',
            () => storage.deleteInvalidatedContentUserData('1')
        ],
        [
            'delete states by user',
            () => storage.deleteAllContentUserDataByUser(user)
        ],
        [
            'save completion',
            () => storage.createOrUpdateFinishedData({ ...finished, score: 8 })
        ],
        [
            'delete completions by user',
            () => storage.deleteFinishedDataByUser(user)
        ]
    ] as const)(
        'rejects a failed write to %s without disclosing the path',
        async (_label, save) => {
            const failure = Object.assign(
                new Error('cannot write /synthetic/private'),
                { code: 'ENOSPC' }
            );
            vi.mocked(writeFile).mockRejectedValueOnce(failure);

            await expect(save()).rejects.toMatchObject({
                errorId: 'storage-file-implementations:user-data-write-failed',
                httpStatusCode: 500,
                replacements: {},
                message: expect.not.stringContaining('/synthetic/private')
            });
            await expect(
                storage.getContentUserDataByUser(user)
            ).resolves.toEqual([state]);
            await expect(storage.getFinishedDataByUser(user)).resolves.toEqual([
                finished
            ]);
        }
    );
});
