import {
    chmod,
    lstat,
    mkdir,
    open,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    symlink,
    writeFile
} from 'fs/promises';
import path from 'path';
import { dir, DirectoryResult } from 'tmp-promise';

import replaceFile, {
    isTemporaryFile,
    prepareToReplaceFiles
} from '../../src/helpers/replaceFile';
import Logger from '../../src/helpers/Logger';
import { failNextWrite } from './failNextWrite';

vi.mock('fs/promises', { spy: true });

const isRoot = process.getuid?.() === 0;
const isWindows = process.platform === 'win32';

let directory: DirectoryResult;
let file: string;
let otherFile: string;

beforeEach(async () => {
    directory = await dir({ unsafeCleanup: true });
    file = path.join(directory.path, 'data.json');
    otherFile = path.join(directory.path, 'other.json');
    await writeFile(file, 'old');
    await writeFile(otherFile, 'old');
});

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
    await directory.cleanup();
});

const read = (...files: string[]): Promise<string[]> =>
    Promise.all(files.map((f) => readFile(f, 'utf-8')));
const expectNoOtherFiles = (): Promise<void> =>
    expect(readdir(directory.path)).resolves.toHaveLength(2);
const createError = (code: string): Error =>
    Object.assign(new Error(code), { code });

describe('replaceFile', () => {
    it('replaces a file and creates a missing one', async () => {
        const missing = path.join(directory.path, 'missing.json');
        await replaceFile(file, 'ä new');
        await replaceFile(missing, '');
        await expect(read(file, missing)).resolves.toEqual(['ä new', '']);
        await expect(readdir(directory.path)).resolves.toHaveLength(3);
    });

    it('replaces files with very long names', async () => {
        const long = path.join(directory.path, `${'a'.repeat(250)}.json`);
        await replaceFile(long, 'old');
        await replaceFile(long, 'new');
        await expect(read(long)).resolves.toEqual(['new']);
        expect(rename).toHaveBeenCalledTimes(2);
    });

    it('keeps the old file if only a part can be written', async () => {
        let during: string[];
        const error = failNextWrite(async () => {
            during = await read(file);
        });
        await expect(replaceFile(file, 'new')).rejects.toBe(error);
        expect(during).toEqual(['old']);
        await expect(read(file)).resolves.toEqual(['old']);
        await expectNoOtherFiles();
    });

    it('reports the original error if cleaning up fails', async () => {
        const error = failNextWrite();
        vi.mocked(rm).mockRejectedValueOnce(createError('EIO'));
        await expect(replaceFile(file, 'new')).rejects.toBe(error);
    });

    it("changes nothing if the file can't be examined", async () => {
        const error = createError('EIO');
        vi.mocked(lstat).mockRejectedValueOnce(error);
        await expect(replaceFile(file, 'new')).rejects.toBe(error);
        await expect(read(file)).resolves.toEqual(['old']);
    });

    it('never shows an incomplete file to readers and other writers', async () => {
        const contents = ['a', 'b'].map((letter) => letter.repeat(500_000));
        await writeFile(file, contents[0]);
        let isWriting = true;
        const writers = Promise.all(
            contents.map(async (content) => {
                for (let i = 0; i < 20; i += 1) {
                    await replaceFile(file, content);
                }
            })
        ).finally(() => {
            isWriting = false;
        });
        while (isWriting) {
            const [content] = await read(file);
            expect(contents.includes(content)).toBe(true);
        }
        await writers;
        await expectNoOtherFiles();
    });

    it.skipIf(isWindows)('keeps the mode and symbolic links', async () => {
        const link = path.join(directory.path, 'links', 'link.json');
        await mkdir(path.dirname(link));
        await symlink(file, link);
        // 666 contains permissions that the umask usually removes.
        for (const mode of [0o600, 0o666]) {
            await chmod(file, mode);
            await replaceFile(link, `new ${mode}`);
            expect((await lstat(link)).isSymbolicLink()).toBe(true);
            await expect(read(file)).resolves.toEqual([`new ${mode}`]);
            expect((await stat(file)).mode & 0o777).toBe(mode);
        }
    });

    describe('if the file belongs to somebody else', () => {
        const changeOwner = async (chown: () => Promise<void>) => {
            const stats = await stat(file);
            vi.mocked(lstat).mockResolvedValueOnce(
                Object.assign(stats, { uid: stats.uid + 1 })
            );
            const original =
                await vi.importActual<typeof import('fs/promises')>(
                    'fs/promises'
                );
            const spy = vi.fn(chown);
            vi.mocked(open).mockImplementationOnce(async (...args) => {
                const handle = await original.open(...args);
                handle.chown = spy;
                return handle;
            });
            return { chown: spy, stats };
        };

        it('gives the new file the same owner', async () => {
            const { chown, stats } = await changeOwner(async () => {});
            await replaceFile(file, 'new');
            expect(chown).toHaveBeenCalledWith(stats.uid, stats.gid);
            expect(rename).toHaveBeenCalledOnce();
            await expect(read(file)).resolves.toEqual(['new']);
        });

        it.each(['EPERM', 'EINVAL'])(
            "writes directly to it if the owner can't be kept: %s",
            async (code) => {
                const { ino } = await stat(file);
                await changeOwner(() => Promise.reject(createError(code)));
                await replaceFile(file, 'new');
                await expect(read(file)).resolves.toEqual(['new']);
                expect(rename).not.toHaveBeenCalled();
                expect((await stat(file)).ino).toBe(ino);
                await expectNoOtherFiles();
            }
        );

        it('keeps the old file if the disk is full when the owner is set', async () => {
            const error = createError('ENOSPC');
            await changeOwner(() => Promise.reject(error));
            await expect(replaceFile(file, 'new')).rejects.toBe(error);
            await expect(read(file)).resolves.toEqual(['old']);
            await expectNoOtherFiles();
        });

        it('keeps all files if another one is too large for the disk', async () => {
            await changeOwner(() => Promise.reject(createError('EPERM')));
            const error = failNextWrite();
            await expect(
                prepareToReplaceFiles(file, otherFile)('new a', 'new b')
            ).rejects.toBe(error);
            await expect(read(file, otherFile)).resolves.toEqual([
                'old',
                'old'
            ]);
            await expectNoOtherFiles();
        });
    });

    it.skipIf(isRoot)("doesn't change write-protected files", async () => {
        await chmod(file, 0o444);
        await expect(replaceFile(file, 'new')).rejects.toMatchObject({
            code: expect.stringMatching(/^(EACCES|EPERM)$/)
        });
        await expect(read(file)).resolves.toEqual(['old']);
        await chmod(file, 0o644);
        await expectNoOtherFiles();
    });

    it.skipIf(isWindows || isRoot)(
        'writes directly to the file if its directory is read-only',
        async () => {
            await chmod(directory.path, 0o500);
            try {
                await replaceFile(file, 'new');
            } finally {
                await chmod(directory.path, 0o700);
            }
            await expect(read(file)).resolves.toEqual(['new']);
        }
    );

    it('logs only once for each directory why files are written directly', async () => {
        const warn = vi.spyOn(Logger.prototype, 'warn');
        const otherDirectory = path.join(directory.path, 'other');
        await mkdir(otherDirectory);
        vi.mocked(rename).mockRejectedValue(createError('EBUSY'));
        await replaceFile(file, 'secret');
        await replaceFile(otherFile, 'secret');
        await replaceFile(path.join(otherDirectory, 'a.json'), 'secret');
        expect(warn.mock.calls).toEqual([
            [expect.stringContaining(`${directory.path} can't be replaced`)],
            [expect.stringContaining(`${otherDirectory} can't be replaced`)]
        ]);
        expect(warn.mock.calls.join()).toContain('EBUSY');
        expect(warn.mock.calls.join()).not.toContain('secret');
    });

    describe('if the file is in use', () => {
        const usePlatform = (platform: string): void =>
            vi.stubGlobal(
                'process',
                Object.create(process, { platform: { value: platform } })
            );

        it.each(['EACCES', 'EBUSY', 'EPERM'])(
            'tries again on Windows after %s',
            async (code) => {
                usePlatform('win32');
                vi.mocked(rename)
                    .mockRejectedValueOnce(createError(code))
                    .mockRejectedValueOnce(createError(code));
                await replaceFile(file, 'new');
                expect(rename).toHaveBeenCalledTimes(3);
                await expect(read(file)).resolves.toEqual(['new']);
            }
        );

        it.each([
            ['win32', 'EPERM', 10],
            ['linux', 'EPERM', 1],
            ['linux', 'EBUSY', 1]
        ])(
            'writes directly to it on %s after %s',
            async (platform, code, numberOfAttempts) => {
                usePlatform(platform);
                vi.mocked(rename).mockRejectedValue(createError(code));
                await replaceFile(file, 'new');
                expect(rename).toHaveBeenCalledTimes(numberOfAttempts);
                await expect(read(file)).resolves.toEqual(['new']);
                await expectNoOtherFiles();
            }
        );
    });
});

describe('prepareToReplaceFiles', () => {
    it('replaces several files', async () => {
        await prepareToReplaceFiles(file, otherFile)('new a', 'new b');
        await expect(read(file, otherFile)).resolves.toEqual([
            'new a',
            'new b'
        ]);
    });

    it('replaces no file if one of them cannot be written', async () => {
        const error = failNextWrite();
        await expect(
            prepareToReplaceFiles(file, otherFile)('new a', 'new b')
        ).rejects.toBe(error);
        await expect(read(file, otherFile)).resolves.toEqual(['old', 'old']);
        await expectNoOtherFiles();
    });

    it('replaces all files if one of them has to be written directly', async () => {
        const original =
            await vi.importActual<typeof import('fs/promises')>('fs/promises');
        vi.mocked(rename)
            .mockImplementationOnce(original.rename)
            .mockRejectedValueOnce(createError('EBUSY'));
        await prepareToReplaceFiles(file, otherFile)('new a', 'new b');
        await expect(read(file, otherFile)).resolves.toEqual([
            'new a',
            'new b'
        ]);
        await expectNoOtherFiles();
    });

    it.skipIf(isWindows || isRoot)(
        'logs the directory that caused the problem',
        async () => {
            const warn = vi.spyOn(Logger.prototype, 'warn');
            const readOnly = path.join(directory.path, 'read-only');
            const link = path.join(directory.path, 'link.json');
            await mkdir(readOnly);
            await writeFile(path.join(readOnly, 'target.json'), 'old');
            await symlink(path.join(readOnly, 'target.json'), link);
            await chmod(readOnly, 0o500);
            await prepareToReplaceFiles(file, link)('new a', 'new b');
            await chmod(readOnly, 0o700);
            await expect(read(file, link)).resolves.toEqual(['new a', 'new b']);
            expect(warn).toHaveBeenCalledExactlyOnceWith(
                expect.stringContaining(`${readOnly} can't be replaced`)
            );
        }
    );

    it("changes nothing if the function isn't called", async () => {
        // Must not cause an unhandled rejection either.
        vi.mocked(lstat).mockRejectedValueOnce(createError('EIO'));
        prepareToReplaceFiles(file, otherFile);
        await new Promise((resolve) => {
            setImmediate(resolve);
        });
        await expect(read(file, otherFile)).resolves.toEqual(['old', 'old']);
    });
});

describe('isTemporaryFile', () => {
    it('recognizes only the files of replaceFile', async () => {
        await replaceFile(file, 'new');
        const [temporaryFile] = vi.mocked(open).mock.lastCall;
        expect(isTemporaryFile(`${temporaryFile}`)).toBe(true);
        for (const name of ['library.json', 'a.tmp', '.h5p-a.tmp']) {
            expect(isTemporaryFile(name)).toBe(false);
        }
    });
});
