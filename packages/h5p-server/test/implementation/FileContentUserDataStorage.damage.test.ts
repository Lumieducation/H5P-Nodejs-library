import { readdir, readFile, rm, writeFile } from 'fs/promises';
import path from 'path';
import { dir, DirectoryResult } from 'tmp-promise';
import { format } from 'util';

import FileContentUserDataStorage from '../../src/implementation/fs/FileContentUserDataStorage';
import Logger from '../../src/helpers/Logger';
import { failNextWrite } from '../helpers/failNextWrite';
import User from '../User';

vi.mock('fs/promises', { spy: true });

const user = new User();
const state = {
    contentId: '1',
    dataType: 'state',
    invalidate: false,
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
let stateFile: string;
let finishedFile: string;

beforeEach(async () => {
    directory = await dir({ unsafeCleanup: true });
    storage = new FileContentUserDataStorage(directory.path);
    stateFile = path.join(directory.path, '1-userdata.json');
    finishedFile = path.join(directory.path, '1-finished.json');
});

afterEach(async () => {
    vi.restoreAllMocks();
    await directory.cleanup();
});

it('keeps all states if the disk is full while one is saved', async () => {
    await storage.createOrUpdateContentUserData(state);
    let during: unknown;
    failNextWrite(async () => {
        during = await storage.getContentUserDataByUser(user);
    });
    const other = { ...state, userId: 'other' };
    await expect(
        storage.createOrUpdateContentUserData(other)
    ).rejects.toMatchObject({
        errorId: 'storage-file-implementations:user-data-write-failed',
        message: expect.not.stringContaining('/private/path')
    });
    expect(during).toEqual([state]);
    await expect(readdir(directory.path)).resolves.toEqual(['1-userdata.json']);

    await storage.createOrUpdateContentUserData(other);
    expect(JSON.parse(await readFile(stateFile, 'utf-8'))).toEqual([
        state,
        other
    ]);
});

describe('empty entries', () => {
    const others = { state: { ...state, userId: 'other' } };

    beforeEach(async () => {
        await writeFile(
            stateFile,
            JSON.stringify([null, { ...state, invalidate: true }, others.state])
        );
        await writeFile(finishedFile, JSON.stringify([null, finished]));
    });

    it("don't hide the other entries", async () => {
        const expected = { ...state, invalidate: true };
        await expect(
            storage.getContentUserData('1', 'state', '0', user.id)
        ).resolves.toEqual(expected);
        await expect(
            storage.getContentUserDataByContentIdAndUser('1', user.id)
        ).resolves.toEqual([expected]);
        await expect(storage.getContentUserDataByUser(user)).resolves.toEqual([
            expected
        ]);
        await expect(storage.getFinishedDataByUser(user)).resolves.toEqual([
            finished
        ]);
        await expect(storage.getFinishedDataByContentId('1')).resolves.toEqual([
            finished
        ]);
    });

    it.each([
        [
            'saving a state',
            () => storage.createOrUpdateContentUserData(state),
            () => [others.state, state]
        ],
        [
            'deleting invalidated states',
            () => storage.deleteInvalidatedContentUserData('1'),
            () => [others.state]
        ],
        [
            'deleting the states of a user',
            () => storage.deleteAllContentUserDataByUser(user),
            () => [others.state]
        ]
    ])("don't prevent %s", async (_description, change, expected) => {
        await change();
        expect(JSON.parse(await readFile(stateFile, 'utf-8'))).toEqual(
            expected()
        );
    });

    it("don't prevent changes of results", async () => {
        await storage.createOrUpdateFinishedData({ ...finished, score: 4 });
        expect(JSON.parse(await readFile(finishedFile, 'utf-8'))).toEqual([
            { ...finished, score: 4 }
        ]);
        await storage.deleteFinishedDataByUser(user);
        expect(JSON.parse(await readFile(finishedFile, 'utf-8'))).toEqual([]);
    });
});

describe('the log', () => {
    it('contains the reason of an unexpected error', async () => {
        const log = vi.spyOn(Logger.prototype, 'error');
        const reason = Object.assign(new Error('busy'), { code: 'EBUSY' });
        vi.mocked(rm).mockRejectedValueOnce(reason);
        await expect(
            storage.deleteAllContentUserDataByContentId('1')
        ).rejects.toMatchObject({
            errorId: 'storage-file-implementations:error-updating-user-data'
        });
        expect(log).toHaveBeenCalledWith(expect.any(String), stateFile, reason);
    });

    it.each([
        ['[{"userState":"private', 'SyntaxError'],
        ['{"userState":"private"}', 'not a list']
    ])(
        "contains the reason why a file can't be used, but no user data: %s",
        async (content, reason) => {
            const log = vi.spyOn(Logger.prototype, 'error');
            await writeFile(stateFile, content);
            await expect(
                storage.createOrUpdateContentUserData(state)
            ).rejects.toMatchObject({
                errorId: 'storage-file-implementations:error-reading-user-data'
            });
            expect(log).toHaveBeenCalledWith(
                expect.any(String),
                stateFile,
                reason
            );
            expect(JSON.stringify(log.mock.calls)).not.toContain('private');
        }
    );

    it.each([
        '[{"userState":"private',
        'private',
        '{"userState":"private"}',
        '"private"'
    ])('never contains user data: %s', async (content) => {
        const log = vi.fn();
        for (const level of [
            'debug',
            'error',
            'info',
            'silly',
            'verbose',
            'warn'
        ] as const) {
            vi.spyOn(Logger.prototype, level).mockImplementation(log);
        }
        const calls = [
            () => storage.getContentUserData('1', 'state', '0', user.id),
            () => storage.getContentUserDataByContentIdAndUser('1', user.id),
            () => storage.getContentUserDataByUser(user),
            () => storage.getFinishedDataByContentId('1'),
            () => storage.getFinishedDataByUser(user),
            () => storage.createOrUpdateContentUserData(state),
            () => storage.createOrUpdateFinishedData(finished),
            () => storage.deleteInvalidatedContentUserData('1'),
            () => storage.deleteAllContentUserDataByUser(user),
            () => storage.deleteFinishedDataByUser(user),
            () => storage.deleteAllContentUserDataByContentId('1'),
            () => storage.deleteFinishedDataByContentId('1')
        ];
        for (const call of calls) {
            await writeFile(stateFile, content);
            await writeFile(finishedFile, content);
            await call().catch(() => undefined);
        }
        expect(log).toHaveBeenCalled();
        // Errors have to be converted like the logger does it.
        expect(format(...log.mock.calls.flat())).not.toContain('private');
    });
});
