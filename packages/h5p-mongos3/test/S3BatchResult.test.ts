import type { S3 } from '@aws-sdk/client-s3';
import { Logger } from '@lumieducation/h5p-server';
import { type Collection, ObjectId } from 'mongodb';

import MongoS3ContentStorage from '../src/MongoS3ContentStorage';
import MongoS3LibraryStorage from '../src/MongoS3LibraryStorage';
import { deleteObjects } from '../src/S3Utils';

const partial = {
    $metadata: { httpStatusCode: 200 },
    Deleted: [{ Key: 'private-removed' }],
    Errors: [
        {
            Key: 'private-refused',
            Code: 'AccessDenied',
            Message: 'private-detail'
        }
    ]
};

function storage(prefix: string) {
    const send = vi.fn().mockResolvedValue(partial);
    const listObjectsV2 = vi.fn().mockResolvedValue({
        Contents: [
            { Key: prefix + '/private-removed' },
            { Key: prefix + '/private-refused' }
        ]
    });
    const deleteOne = vi.fn().mockResolvedValue({ deletedCount: 1 });
    const findOne = vi.fn().mockResolvedValue({ ubername: prefix });
    const collection = { findOne, deleteOne } as unknown as Collection<any>;
    const s3 = { send, listObjectsV2 } as unknown as S3;
    return { s3, send, collection, deleteOne };
}

describe('per-object errors in S3 batch deletions', () => {
    const library = {
        machineName: 'H5P.Example',
        majorVersion: 1,
        minorVersion: 0
    };
    const config = { s3Bucket: 'test' };
    afterEach(() => vi.restoreAllMocks());

    it('retains content metadata and allows retry', async () => {
        const id = new ObjectId().toHexString();
        const { s3, send, collection, deleteOne } = storage(id);
        const adapter = new MongoS3ContentStorage(s3, collection, config);
        await expect(adapter.deleteContent(id)).rejects.toMatchObject({
            errorId: 'mongo-s3-content-storage:deleting-content-error'
        });
        expect(deleteOne).not.toHaveBeenCalled();
        send.mockResolvedValue({ Errors: [] });
        await adapter.deleteContent(id);
        expect(deleteOne).toHaveBeenCalledTimes(1);
    });

    it('retains library metadata on a partial deletion', async () => {
        const { s3, collection, deleteOne } = storage('H5P.Example-1.0');
        const adapter = new MongoS3LibraryStorage(s3, collection, config);
        await expect(adapter.deleteLibrary(library)).rejects.toMatchObject({
            errorId: 'mongo-s3-library-storage:deleting-files-error'
        });
        expect(deleteOne).not.toHaveBeenCalled();
    });

    it('keeps best-effort cleanup during a library update', async () => {
        const { s3, send, collection, deleteOne } = storage('H5P.Example-1.0');
        const adapter = new MongoS3LibraryStorage(s3, collection, config);
        await adapter.clearFiles(library);
        expect(send).toHaveBeenCalledTimes(1);
        expect(deleteOne).not.toHaveBeenCalled();
        send.mockRejectedValue(new Error('unavailable'));
        await expect(adapter.clearFiles(library)).rejects.toMatchObject({
            errorId: 'mongo-s3-library-storage:deleting-files-error'
        });
    });

    it('counts the failed batch without exposing errors and continues', async () => {
        const debug = vi
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => {});
        const error = vi
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => {});
        const send = vi
            .fn()
            .mockResolvedValueOnce(partial)
            .mockResolvedValueOnce({});
        const keys = Array.from({ length: 1001 }, (_, i) => 'private-' + i);
        await expect(
            deleteObjects(keys, 'test', { send } as unknown as S3)
        ).rejects.toThrow(
            'Errors while deleting files in S3 storage. Failed batches: 1.'
        );
        expect(send).toHaveBeenCalledTimes(2);
        expect(error).toHaveBeenCalledTimes(1);
        expect(
            JSON.stringify([debug.mock.calls, error.mock.calls])
        ).not.toContain('private-');
    });
});
