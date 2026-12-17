import { S3 } from '@aws-sdk/client-s3';
import { Logger } from '@lumieducation/h5p-server';
import { Readable } from 'stream';

import MongoS3ContentStorage from '../src/MongoS3ContentStorage';
import User from './User';

describe('content file diagnostics', () => {
    const user = new User();
    const contentId = 'synthetic-content';
    const s3 = {
        headObject: vi.fn(),
        getObject: vi.fn(),
        deleteObject: vi.fn()
    };
    const storage = new MongoS3ContentStorage(s3 as unknown as S3, null, {
        s3Bucket: 'test'
    });

    afterEach(() => vi.restoreAllMocks());

    function captureLogs() {
        const debug = vi
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => {});
        const error = vi
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => {});
        return () => JSON.stringify([debug.mock.calls, error.mock.calls]);
    }

    it('omits rejected filenames from logs and preserves localization', async () => {
        const logs = captureLogs();
        const filename = 'images/synthetic label.png';
        const failure = {
            errorId: 'illegal-filename',
            httpStatusCode: 400,
            replacements: { filename }
        };
        await expect(
            storage.fileExists(contentId, filename)
        ).rejects.toMatchObject(failure);
        await expect(
            storage.getFileStream(contentId, filename, user)
        ).rejects.toMatchObject(failure);
        expect(logs()).not.toContain(filename);
    });

    it('uses the original key for reads and deletion without logging it or the provider message', async () => {
        const logs = captureLogs();
        const filename = 'images/synthetic-private.png';
        const key = { Bucket: 'test', Key: `${contentId}/${filename}` };
        const body = Readable.from('test');
        s3.headObject.mockResolvedValue({});
        s3.getObject.mockResolvedValue({ Body: body });
        s3.deleteObject.mockRejectedValue(new Error('provider detail'));
        await expect(storage.fileExists(contentId, filename)).resolves.toBe(
            true
        );
        await expect(
            storage.getFileStream(contentId, filename, user, 0, 3)
        ).resolves.toBe(body);
        await expect(
            storage.deleteFile(contentId, filename, user)
        ).rejects.toMatchObject({
            errorId: 'mongo-s3-content-storage:deleting-file-error',
            httpStatusCode: 500,
            replacements: { filename }
        });
        expect(s3.headObject).toHaveBeenCalledWith(key);
        expect(s3.getObject).toHaveBeenCalledWith({
            ...key,
            Range: 'bytes=0-3'
        });
        expect(s3.deleteObject).toHaveBeenCalledWith(key);
        expect(logs()).not.toContain(filename);
        expect(logs()).not.toContain(contentId);
        expect(logs()).not.toContain('provider detail');
    });
});
