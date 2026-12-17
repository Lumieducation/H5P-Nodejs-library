import { access } from 'fs/promises';

import FileLibraryStorage from '../src/implementation/fs/FileLibraryStorage';
import CachedLibraryStorage from '../src/implementation/cache/CachedLibraryStorage';

vi.mock('fs/promises', { spy: true });

describe('FileLibraryStorage.isInstalled', () => {
    const storage = new FileLibraryStorage(
        `${__dirname}/../../../test/data/libraries`
    );
    const library = {
        machineName: 'H5P.Example1',
        majorVersion: 1,
        minorVersion: 1
    };

    it('reports installed and missing libraries and keeps the missing metadata 404', async () => {
        const absent = { ...library, machineName: 'H5P.Absent' };
        await expect(storage.isInstalled(library)).resolves.toBe(true);
        await expect(storage.isInstalled(absent)).resolves.toBe(false);
        await expect(storage.getLibrary(absent)).rejects.toMatchObject({
            httpStatusCode: 404
        });
    });

    it.each(['EACCES', 'EIO', 'ENOTDIR'])(
        'rejects %s without caching a missing library or exposing paths',
        async (code) => {
            const cached = new CachedLibraryStorage(storage);
            vi.mocked(access).mockRejectedValueOnce(
                Object.assign(new Error('private path'), { code })
            );
            await expect(cached.isInstalled(library)).rejects.toMatchObject({
                httpStatusCode: 500,
                message:
                    'storage-file-implementations:error-checking-library-installation'
            });
            await expect(cached.isInstalled(library)).resolves.toBe(true);
        }
    );
});
