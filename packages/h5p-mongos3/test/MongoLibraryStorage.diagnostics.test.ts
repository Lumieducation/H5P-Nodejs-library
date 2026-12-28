import type { Collection } from 'mongodb';

import MongoLibraryStorage from '../src/MongoLibraryStorage';

it.each(['getFileStats', 'getFileStream'] as const)(
    '%s names the library in the missing file translation',
    async (method) => {
        const findOne = vi.fn().mockResolvedValue(null);
        const storage = new MongoLibraryStorage({
            findOne
        } as unknown as Collection<any>);
        const library = {
            machineName: 'H5P.Example',
            majorVersion: 2,
            minorVersion: 3
        };

        await expect(
            storage[method](library, 'missing.js')
        ).rejects.toMatchObject({
            errorId: 'library-file-missing',
            httpStatusCode: 404,
            replacements: {
                library: 'H5P.Example-2.3',
                ubername: 'H5P.Example-2.3',
                filename: 'missing.js'
            }
        });
    }
);
