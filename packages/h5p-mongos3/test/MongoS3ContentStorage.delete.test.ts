import type {
    DeleteObjectsCommand,
    ListObjectsV2Output,
    S3
} from '@aws-sdk/client-s3';
import { Logger } from '@lumieducation/h5p-server';
import { type Collection, ObjectId } from 'mongodb';

import MongoS3ContentStorage from '../src/MongoS3ContentStorage';
import User from './User';

const id = new ObjectId().toHexString();
const firstPage = {
    Contents: [{ Key: `${id}/one.png` }],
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
    const deleteOne = vi.fn().mockResolvedValue({ deletedCount: 1 });
    const storage = new MongoS3ContentStorage(
        { listObjectsV2, send } as unknown as S3,
        { deleteOne } as unknown as Collection<any>,
        { s3Bucket: 'test' }
    );
    return { storage, listObjectsV2, send, deleteOne };
}

describe('listing content files before deletion', () => {
    it.each<[string, ListObjectsV2Output[], number]>([
        ['failed first page', [], 1],
        ['failed second page', [firstPage], 2],
        ['missing continuation', [{ IsTruncated: true }], 1],
        ['repeated continuation', [firstPage, firstPage], 2],
        ['unexpected continuation', [{ ...firstPage, IsTruncated: false }], 1],
        ['missing object', [{ KeyCount: 1 }], 1],
        ['missing key', [{ Contents: [{}] }], 1],
        ['unrelated prefix', [{ Contents: [{ Key: 'other/one.png' }] }], 1]
    ])('preserves storage on a %s', async (_, pages, calls) => {
        const { storage, listObjectsV2, send, deleteOne } = setup();
        for (const page of pages) {
            listObjectsV2.mockResolvedValueOnce(page);
        }

        await expect(storage.deleteContent(id)).rejects.toMatchObject({
            errorId: 'mongo-s3-content-storage:deleting-content-error',
            httpStatusCode: 500
        });
        expect(listObjectsV2).toHaveBeenCalledTimes(calls);
        expect(send).not.toHaveBeenCalled();
        expect(deleteOne).not.toHaveBeenCalled();
    });

    it('can retry a transient failure without logging the provider message', async () => {
        const log = vi
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => {});
        const { storage, listObjectsV2, send, deleteOne } = setup();
        try {
            await expect(storage.deleteContent(id)).rejects.toMatchObject({
                httpStatusCode: 500
            });
            expect(JSON.stringify(log.mock.calls)).not.toContain(
                'listing failed'
            );
            listObjectsV2.mockResolvedValueOnce({
                Contents: firstPage.Contents
            });
            await storage.deleteContent(id);
            expect(send).toHaveBeenCalledTimes(1);
            expect(deleteOne).toHaveBeenCalledTimes(1);
        } finally {
            log.mockRestore();
        }
    });

    it('deletes metadata for a successful empty listing without Contents', async () => {
        const { storage, listObjectsV2, send, deleteOne } = setup();
        listObjectsV2.mockResolvedValue({ KeyCount: 0, IsTruncated: false });

        await storage.deleteContent(id);
        expect(send).not.toHaveBeenCalled();
        expect(deleteOne).toHaveBeenCalledWith({ _id: new ObjectId(id) });
    });

    it('collects every page before deleting the files and then the document', async () => {
        const { storage, listObjectsV2, send, deleteOne } = setup();
        const secondPage = {
            Contents: [{ Key: `${id}/images/two.png` }],
            IsTruncated: false
        };
        listObjectsV2
            .mockResolvedValueOnce(firstPage)
            .mockResolvedValueOnce(secondPage);

        await storage.deleteContent(id);
        expect(listObjectsV2).toHaveBeenNthCalledWith(2, {
            Bucket: 'test',
            Prefix: `${id}/`,
            ContinuationToken: 'next',
            MaxKeys: 1000
        });
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0][0].input.Delete.Objects).toEqual([
            ...firstPage.Contents,
            ...secondPage.Contents
        ]);
        expect(send).toHaveBeenCalledBefore(deleteOne);
        expect(deleteOne).toHaveBeenCalledTimes(1);
    });

    it('retains the empty list fallback for ordinary callers', async () => {
        const { storage } = setup();
        await expect(storage.listFiles(id, new User())).resolves.toEqual([]);
    });
});
