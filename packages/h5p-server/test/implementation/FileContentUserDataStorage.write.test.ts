import {
    access,
    chmod,
    lstat,
    open,
    readFile,
    readdir,
    rename,
    stat,
    symlink,
    writeFile
} from 'fs/promises';
import { join } from 'path';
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
    let fs: typeof import('fs/promises');
    let directory: DirectoryResult;
    let storage: FileContentUserDataStorage;
    let atomic: FileContentUserDataStorage;

    beforeAll(async () => {
        fs = await vi.importActual('fs/promises');
    });

    beforeEach(async () => {
        directory = await dir({ unsafeCleanup: true });
        storage = new FileContentUserDataStorage(directory.path);
        atomic = new FileContentUserDataStorage(directory.path, {
            atomicWrites: true
        });
        await storage.createOrUpdateContentUserData(state);
        await storage.createOrUpdateFinishedData(finished);
    });

    afterEach(async () => {
        vi.resetAllMocks();
        await directory.cleanup();
    });

    const writeError = {
        errorId: 'storage-file-implementations:user-data-write-failed',
        httpStatusCode: 500,
        replacements: {}
    };

    it.skipIf(process.platform === 'win32')(
        'updates an existing file in a read-only directory by default',
        async () => {
            const file = join(directory.path, '1-userdata.json');
            const before = await stat(file);
            const next = { ...state, userState: 'new' };
            await chmod(directory.path, 0o500);
            try {
                await storage.createOrUpdateContentUserData(next);
                expect((await stat(file)).ino).toBe(before.ino);
                expect(await storage.getContentUserDataByUser(user)).toEqual([
                    next
                ]);
            } finally {
                await chmod(directory.path, 0o700);
            }
        }
    );

    it('preserves damaged data even when atomic writes are enabled', async () => {
        const file = join(directory.path, '1-userdata.json');
        await fs.writeFile(file, '[');
        await expect(
            atomic.createOrUpdateContentUserData(state)
        ).rejects.toMatchObject({
            errorId: 'storage-file-implementations:error-reading-user-data'
        });
        expect(await readFile(file, 'utf8')).toBe('[');
    });

    it('uses atomic writes when erasing a user from a file', async () => {
        vi.mocked(rename).mockRejectedValueOnce(new Error(directory.path));
        await expect(
            atomic.deleteFinishedDataByUser(user)
        ).rejects.toMatchObject(writeError);
        expect(await storage.getFinishedDataByUser(user)).toEqual([finished]);
    });

    it('keeps the previous state visible during and after a partial write', async () => {
        const before = await readdir(directory.path);
        let visible: unknown;
        vi.mocked(writeFile).mockImplementationOnce(async (file) => {
            await fs.writeFile(file, '[');
            visible = await storage.getContentUserDataByUser(user);
            throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        });

        const next = { ...state, userState: 'new' };
        await expect(
            atomic.createOrUpdateContentUserData(next)
        ).rejects.toMatchObject(writeError);
        expect(visible).toEqual([state]);
        expect(open).toHaveBeenLastCalledWith(expect.any(String), 'wx', 0o600);
        expect(await storage.getContentUserDataByUser(user)).toEqual([state]);
        expect(await readdir(directory.path)).toEqual(before);

        await atomic.createOrUpdateContentUserData(next);
        expect(await storage.getContentUserDataByUser(user)).toEqual([next]);
    });

    it('leaves no incomplete file after a failed first save', async () => {
        const before = await readdir(directory.path);
        const first = { ...finished, contentId: '2' };
        vi.mocked(writeFile).mockImplementationOnce(async (file) => {
            await fs.writeFile(file, '[');
            throw new Error('interrupted');
        });
        await expect(
            atomic.createOrUpdateFinishedData(first)
        ).rejects.toMatchObject(writeError);
        expect(await readdir(directory.path)).toEqual(before);
        await atomic.createOrUpdateFinishedData(first);
        expect(await storage.getFinishedDataByContentId('2')).toEqual([first]);
    });

    it('cleans up an unpublished completion and preserves the old score if rename fails', async () => {
        const before = await readdir(directory.path);
        vi.mocked(rename).mockRejectedValueOnce(new Error(directory.path));
        const next = { ...finished, score: 8 };
        await expect(
            atomic.createOrUpdateFinishedData(next)
        ).rejects.toMatchObject({
            ...writeError,
            message: expect.not.stringContaining(directory.path)
        });
        expect(await storage.getFinishedDataByUser(user)).toEqual([finished]);
        expect(await readdir(directory.path)).toEqual(before);
        await atomic.createOrUpdateFinishedData(next);
        expect(await storage.getFinishedDataByUser(user)).toEqual([next]);
    });

    it('does not remove another file if exclusive creation fails', async () => {
        vi.mocked(open).mockImplementationOnce(async (file, flags, mode) => {
            await fs.writeFile(file, 'keep');
            return fs.open(file, flags, mode);
        });
        await expect(
            atomic.createOrUpdateContentUserData(state)
        ).rejects.toMatchObject(writeError);
        const [file] = vi.mocked(open).mock.lastCall;
        expect(await readFile(file, 'utf8')).toBe('keep');
        expect(await storage.getContentUserDataByUser(user)).toEqual([state]);
    });

    it.each([
        ['metadata', lstat],
        ['write access', access]
    ] as const)(
        'leaves the file alone when checking %s fails',
        async (_label, check) => {
            const denied = Object.assign(new Error(directory.path), {
                code: 'EACCES'
            });
            vi.mocked(check).mockRejectedValueOnce(denied);
            vi.mocked(open).mockClear();
            await expect(
                atomic.deleteInvalidatedContentUserData('1')
            ).rejects.toMatchObject(writeError);
            expect(open).not.toHaveBeenCalled();
            expect(await storage.getContentUserDataByUser(user)).toEqual([
                state
            ]);
        }
    );

    it('does not publish the replacement if file ownership cannot be preserved', async () => {
        const before = await readdir(directory.path);
        const previous = await lstat(join(directory.path, '1-userdata.json'));
        previous.gid += 1;
        vi.mocked(lstat).mockResolvedValueOnce(previous);
        const chown = vi.fn().mockRejectedValue(new Error('permission denied'));
        vi.mocked(open).mockImplementationOnce(async (file, flags, mode) => {
            const handle = await fs.open(file, flags, mode);
            handle.chown = chown;
            return handle;
        });
        await expect(
            atomic.deleteInvalidatedContentUserData('1')
        ).rejects.toMatchObject(writeError);
        expect(chown).toHaveBeenCalledWith(previous.uid, previous.gid);
        expect(await readdir(directory.path)).toEqual(before);
        expect(await storage.getContentUserDataByUser(user)).toEqual([state]);
    });

    it.skipIf(process.platform === 'win32')(
        'keeps the file mode when replacing a symlink target',
        async () => {
            const file = join(directory.path, '1-userdata.json');
            const target = join(directory.path, 'original');
            await rename(file, target);
            await symlink(target, file);
            await chmod(target, 0o640);
            const next = { ...state, userState: 'new' };
            await atomic.createOrUpdateContentUserData(next);
            expect((await stat(target)).mode & 0o777).toBe(0o640);
            expect(JSON.parse(await readFile(target, 'utf8'))).toEqual([next]);
            expect(await storage.getContentUserDataByUser(user)).toEqual([
                next
            ]);
        }
    );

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
