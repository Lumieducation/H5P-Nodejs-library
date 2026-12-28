import type { S3 } from '@aws-sdk/client-s3';
import { LibraryManager, PackageExporter } from '@lumieducation/h5p-server';
import type { Collection } from 'mongodb';
import { PassThrough, Readable } from 'stream';
import { buffer } from 'stream/consumers';

import MongoS3ContentStorage from '../src/MongoS3ContentStorage';
import User from './User';

const id = '0123456789abcdef01234567';
const library = {
    machineName: 'H5P.Example',
    majorVersion: 1,
    minorVersion: 0
};
const firstPage = {
    Contents: [{ Key: `${id}/image.png` }],
    IsTruncated: true,
    NextContinuationToken: 'next'
};

function setup() {
    const listObjectsV2 = vi
        .fn()
        .mockRejectedValue(new Error('provider detail'));
    const getObject = vi.fn(async () => ({ Body: Readable.from(['media']) }));
    const storage = new MongoS3ContentStorage(
        { listObjectsV2, getObject } as unknown as S3,
        {
            findOne: async () => ({
                metadata: {
                    mainLibrary: library.machineName,
                    preloadedDependencies: [library]
                },
                parameters: {}
            })
        } as unknown as Collection<any>,
        { s3Bucket: 'test' }
    );
    const manager = {
        getSemantics: async () => [],
        libraryStorage: { getLibrary: async () => ({}) },
        listFiles: async () => []
    } as unknown as LibraryManager;
    const exporter = new PackageExporter(manager, storage, {
        exportMaxContentPathLength: 255
    });
    const output = new PassThrough();
    return {
        listObjectsV2,
        getObject,
        output,
        run: () => exporter.createPackage(id, output, new User())
    };
}

describe('exporting content files from S3', () => {
    it.each([1, 2])('rejects a failed listing on page %i', async (page) => {
        const { listObjectsV2, getObject, output, run } = setup();
        if (page === 2) listObjectsV2.mockResolvedValueOnce(firstPage);
        try {
            await expect(run()).rejects.toMatchObject({
                errorId: 'download-content-unreadable-data',
                httpStatusCode: 500
            });
            expect(listObjectsV2).toHaveBeenCalledTimes(page);
            expect(getObject).not.toHaveBeenCalled();
        } finally {
            output.destroy();
        }
    });

    it('exports an empty prefix when S3 omits Contents', async () => {
        const { listObjectsV2, getObject, output, run } = setup();
        listObjectsV2.mockResolvedValueOnce({
            KeyCount: 0,
            IsTruncated: false
        });
        const [zip] = await Promise.all([buffer(output), run()]);
        expect(zip.includes('content/content.json')).toBe(true);
        expect(getObject).not.toHaveBeenCalled();
    });

    it('includes media from every page', async () => {
        const { listObjectsV2, output, run } = setup();
        listObjectsV2.mockResolvedValueOnce(firstPage).mockResolvedValueOnce({
            Contents: [{ Key: `${id}/audio.mp3` }]
        });
        const [zip] = await Promise.all([buffer(output), run()]);
        expect(zip.includes('content/image.png')).toBe(true);
        expect(zip.includes('content/audio.mp3')).toBe(true);
    });
});
