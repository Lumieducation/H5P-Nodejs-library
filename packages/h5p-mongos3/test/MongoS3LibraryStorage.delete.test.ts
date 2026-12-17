import type {
    DeleteObjectsCommand,
    ListObjectsV2Output,
    S3
} from '@aws-sdk/client-s3';
import type { Collection } from 'mongodb';

import MongoS3LibraryStorage from '../src/MongoS3LibraryStorage';

const library = {
    machineName: 'H5P.Example',
    majorVersion: 1,
    minorVersion: 0
};
const ubername = 'H5P.Example-1.0';
const firstPage = {
    Contents: [{ Key: `${ubername}/script.js` }],
    IsTruncated: true,
    NextContinuationToken: 'next'
};

function setup() {
    const listObjectsV2 = vi
        .fn()
        .mockRejectedValue(new Error('listing failed'));
    const send = vi.fn(async (command: DeleteObjectsCommand) => ({
        Deleted: command.input.Delete.Objects
    }));
    const findOne = vi.fn().mockResolvedValue({ ubername });
    const deleteOne = vi.fn().mockResolvedValue({ deletedCount: 1 });
    const storage = new MongoS3LibraryStorage(
        { listObjectsV2, send } as unknown as S3,
        { findOne, deleteOne } as unknown as Collection<any>,
        { s3Bucket: 'test' }
    );
    return { storage, listObjectsV2, send, deleteOne };
}

describe('listing library files before deletion', () => {
    it.each<[string, ListObjectsV2Output[], number]>([
        ['failed first page', [], 1],
        ['failed second page', [firstPage], 2],
        ['missing continuation', [{ IsTruncated: true }], 1],
        ['repeated continuation', [firstPage, firstPage], 2],
        ['inconsistent count', [{ KeyCount: 1 }], 1],
        ['missing key', [{ Contents: [{}] }], 1],
        ['unrelated prefix', [{ Contents: [{ Key: 'other/script.js' }] }], 1]
    ])('preserves the library on a %s', async (_, pages, calls) => {
        const { storage, listObjectsV2, send, deleteOne } = setup();
        for (const page of pages) {
            listObjectsV2.mockResolvedValueOnce(page);
        }

        await expect(storage.deleteLibrary(library)).rejects.toMatchObject({
            errorId: 'mongo-s3-library-storage:deleting-files-error',
            httpStatusCode: 500
        });
        expect(listObjectsV2).toHaveBeenCalledTimes(calls);
        expect(send).not.toHaveBeenCalled();
        expect(deleteOne).not.toHaveBeenCalled();
    });

    it('restarts a failed listing and deletes every file before the metadata', async () => {
        const { storage, listObjectsV2, send, deleteOne } = setup();
        listObjectsV2.mockResolvedValueOnce(firstPage);
        await expect(storage.deleteLibrary(library)).rejects.toMatchObject({
            httpStatusCode: 500
        });
        expect(send).not.toHaveBeenCalled();
        expect(deleteOne).not.toHaveBeenCalled();

        const secondPage = {
            Contents: [{ Key: `${ubername}/styles/main.css` }],
            IsTruncated: false
        };
        listObjectsV2
            .mockResolvedValueOnce(firstPage)
            .mockResolvedValueOnce(secondPage);
        await storage.deleteLibrary(library);
        expect(listObjectsV2).toHaveBeenNthCalledWith(3, {
            Bucket: 'test',
            Prefix: `${ubername}/`,
            ContinuationToken: undefined,
            MaxKeys: 1000
        });
        expect(listObjectsV2).toHaveBeenNthCalledWith(
            4,
            expect.objectContaining({ ContinuationToken: 'next' })
        );
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0][0].input.Delete.Objects).toEqual([
            ...firstPage.Contents,
            ...secondPage.Contents
        ]);
        expect(send).toHaveBeenCalledBefore(deleteOne);
        expect(deleteOne).toHaveBeenCalledWith({ ubername });
        expect(deleteOne).toHaveBeenCalledTimes(1);
    });

    it('deletes metadata for an empty prefix with no Contents', async () => {
        const { storage, listObjectsV2, send, deleteOne } = setup();
        listObjectsV2.mockResolvedValue({ IsTruncated: false, KeyCount: 0 });
        await storage.deleteLibrary(library);
        expect(send).not.toHaveBeenCalled();
        expect(deleteOne).toHaveBeenCalledWith({ ubername });
    });

    it('keeps the public listing fallback and clears only real files during updates', async () => {
        const { storage, listObjectsV2, send, deleteOne } = setup();
        await expect(storage.listFiles(library)).resolves.toEqual([]);
        listObjectsV2.mockResolvedValue({ Contents: firstPage.Contents });
        await expect(storage.listFiles(library)).resolves.toEqual([
            'script.js',
            'library.json'
        ]);
        await storage.clearFiles(library);
        expect(send.mock.calls[0][0].input.Delete.Objects).toEqual(
            firstPage.Contents
        );
        expect(deleteOne).not.toHaveBeenCalled();
    });
});
