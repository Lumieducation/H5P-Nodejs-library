import { createCache } from 'cache-manager';
import { mkdir, readdir, writeFile } from 'fs/promises';
import { dir, DirectoryResult } from 'tmp-promise';

import CachedLibraryStorage from '../src/implementation/cache/CachedLibraryStorage';
import FileLibraryStorage from '../src/implementation/fs/FileLibraryStorage';
import LibraryManager from '../src/LibraryManager';

vi.mock('fs/promises', { spy: true });

describe('FileLibraryStorage.addLibrary', () => {
    const metadata = {
        machineName: 'H5P.Example1',
        majorVersion: 1,
        minorVersion: 1,
        patchVersion: 1,
        title: 'Original',
        runnable: true
    };
    const duplicate = {
        errorId:
            'storage-file-implementations:install-library-already-installed'
    };

    let directory: DirectoryResult;
    let storage: FileLibraryStorage;

    beforeEach(async () => {
        directory = await dir({ unsafeCleanup: true });
        storage = new FileLibraryStorage(directory.path);
    });

    afterEach(async () => {
        await directory.cleanup();
    });

    it('allows only one writer when two stores add the same version', async () => {
        const second = new FileLibraryStorage(directory.path);
        const results = await Promise.allSettled([
            storage.addLibrary(metadata),
            second.addLibrary({ ...metadata, title: 'Second' })
        ]);
        const winner = results.findIndex(
            (result) => result.status === 'fulfilled'
        );
        expect(winner).toBeGreaterThanOrEqual(0);
        expect(results[1 - winner]).toMatchObject({
            status: 'rejected',
            reason: duplicate
        });
        await expect(storage.getLibrary(metadata)).resolves.toMatchObject({
            title: winner === 0 ? metadata.title : 'Second'
        });
    });

    it('keeps a competing installation intact after a cached miss and permits an explicit patch', async () => {
        const cached = new CachedLibraryStorage(storage);
        const manager = new LibraryManager(cached);
        const patch = `${__dirname}/data/patches/H5P.Example1-1.1.2`;

        await expect(cached.isInstalled(metadata)).resolves.toBe(false);
        await storage.addLibrary(metadata);
        const remove = vi.spyOn(storage, 'deleteLibrary');

        await expect(manager.installFromDirectory(patch)).rejects.toMatchObject(
            duplicate
        );
        expect(remove).not.toHaveBeenCalled();
        await expect(storage.getLibrary(metadata)).resolves.toMatchObject(
            metadata
        );
        await expect(
            manager.installFromDirectory(patch)
        ).resolves.toMatchObject({ type: 'patch' });
    });

    it('patches an installed minor version while a sibling directory is claimed', async () => {
        await storage.addLibrary(metadata);
        // addLibrary claims the directory before writing library.json.
        const sibling = { ...metadata, minorVersion: 2 };
        const claimed = `${directory.path}/H5P.Example1-1.2`;
        await mkdir(claimed);
        const manager = new LibraryManager(storage);
        const patch = `${__dirname}/data/patches/H5P.Example1-1.1.2`;

        await expect(
            manager.installFromDirectory(patch)
        ).resolves.toMatchObject({
            type: 'patch',
            oldVersion: { minorVersion: 1, patchVersion: 1 },
            newVersion: { minorVersion: 1, patchVersion: 2 }
        });
        await expect(storage.getLibrary(metadata)).resolves.toMatchObject({
            patchVersion: 2
        });
        await expect(readdir(claimed)).resolves.toEqual([]);
        await expect(
            manager.isPatchedLibrary(sibling)
        ).resolves.toBeUndefined();
        await writeFile(`${claimed}/library.json`, JSON.stringify(sibling));
        await expect(
            manager.isPatchedLibrary({ ...sibling, patchVersion: 2 })
        ).resolves.toMatchObject({
            minorVersion: 2,
            patchVersion: 1
        });
    });

    it('propagates a failed metadata read for the requested version', async () => {
        await storage.addLibrary(metadata);
        const failure = new Error('metadata read failed');
        vi.spyOn(storage, 'getLibrary').mockRejectedValueOnce(failure);
        const manager = new LibraryManager(storage);
        await expect(
            manager.isPatchedLibrary({ ...metadata, patchVersion: 2 })
        ).rejects.toBe(failure);
    });

    it('handles a duplicate before starting asynchronous cache invalidation', async () => {
        const cache = createCache();
        const invalidate = vi.spyOn(cache, 'del');
        const cached = new CachedLibraryStorage(storage, cache);
        await storage.addLibrary(metadata);

        const pending = cached.addLibrary(metadata, false);
        const invalidatedBeforeResult = invalidate.mock.calls.length;
        await expect(pending).rejects.toMatchObject(duplicate);
        expect(invalidatedBeforeResult).toBe(0);
        expect(invalidate).toHaveBeenCalled();
    });

    it('does not roll back an existing directory if creation fails', async () => {
        await storage.addLibrary(metadata);
        const failure = Object.assign(new Error('mkdir failed'), {
            code: 'EIO'
        });
        vi.mocked(mkdir).mockRejectedValueOnce(failure);
        await expect(storage.addLibrary(metadata)).rejects.toBe(failure);
        await expect(storage.getLibrary(metadata)).resolves.toMatchObject(
            metadata
        );
    });

    it('cleans up its own directory after a metadata write fails and allows retry', async () => {
        const failure = new Error('write failed');
        vi.mocked(writeFile).mockRejectedValueOnce(failure);
        await expect(storage.addLibrary(metadata)).rejects.toBe(failure);
        await expect(readdir(directory.path)).resolves.toEqual([]);
        await expect(storage.addLibrary(metadata)).resolves.toMatchObject({
            machineName: metadata.machineName
        });
    });
});
