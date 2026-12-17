import { Readable } from 'stream';
import { NoSuchKey, S3 } from '@aws-sdk/client-s3';
import { Logger } from '@lumieducation/h5p-server';

import S3TemporaryFileStorage from '../src/S3TemporaryFileStorage';
import User from './User';

describe('reading temporary file metadata', () => {
    const user = new User();
    const s3 = new S3({});
    const storage = new S3TemporaryFileStorage(s3, { s3Bucket: 'test' });

    afterEach(() => vi.restoreAllMocks());
    afterAll(() => s3.destroy());

    it.each([401, 403, 404])(
        'keeps inaccessible files hidden for S3 HTTP %i',
        async (status) => {
            vi.spyOn(s3, 'headObject').mockRejectedValue({
                $metadata: { httpStatusCode: status }
            });

            await expect(storage.fileExists('sample.png', user)).resolves.toBe(
                false
            );
            await expect(
                storage.getFileStats('sample.png', user)
            ).rejects.toMatchObject({
                httpStatusCode: 404,
                errorId: 'file-not-found'
            });
        }
    );

    it.each([
        { $metadata: { httpStatusCode: 503 }, message: 'service detail' },
        new Error('transport detail')
    ])(
        'reports a failed lookup instead of accepting the filename as available',
        async (error) => {
            vi.spyOn(s3, 'headObject').mockRejectedValue(error);
            const expected = {
                httpStatusCode: 500,
                message: 's3-temporary-storage:head-error'
            };

            await expect(
                storage.fileExists('sample.png', user)
            ).rejects.toMatchObject(expected);
            await expect(
                storage.getFileStats('sample.png', user)
            ).rejects.toMatchObject(expected);
        }
    );
});

describe('temporary file diagnostics', () => {
    const filename = 'images/synthetic-private.png';
    const user = new User();
    const s3 = {
        headObject: vi.fn(),
        getObject: vi.fn(),
        deleteObject: vi.fn()
    };
    const storage = new S3TemporaryFileStorage(s3 as unknown as S3, {
        s3Bucket: 'test'
    });

    beforeEach(() => {
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it('checks, reads and deletes without logging the object name', async () => {
        const body = Readable.from(['abc']);
        s3.headObject.mockResolvedValueOnce({});
        s3.getObject.mockResolvedValueOnce({ Body: body });
        const object = { Bucket: 'test', Key: filename };
        await expect(storage.fileExists(filename, user)).resolves.toBe(true);
        await expect(storage.getFileStream(filename, user, 0, 2)).resolves.toBe(
            body
        );
        await storage.deleteFile(filename, user.id);
        expect(s3.headObject).toHaveBeenCalledWith(object);
        expect(s3.getObject).toHaveBeenCalledWith({
            ...object,
            Range: 'bytes=0-2'
        });
        expect(s3.deleteObject).toHaveBeenCalledWith(object);
        expect(vi.mocked(Logger.prototype.debug).mock.calls).toEqual([
            ['Checking if a temporary file exists.'],
            ['Getting a temporary file stream.'],
            ['Deleting a temporary file.']
        ]);
        expect(Logger.prototype.error).not.toHaveBeenCalled();
    });

    it('rejects unsafe names before S3 without logging the input', async () => {
        const invalid = `../${filename}`;
        const expected = {
            errorId: 'illegal-filename',
            httpStatusCode: 400,
            replacements: { filename: invalid }
        };
        await expect(storage.fileExists(invalid, user)).rejects.toMatchObject(
            expected
        );
        await expect(
            storage.getFileStream(invalid, user)
        ).rejects.toMatchObject(expected);
        await expect(
            storage.deleteFile(invalid, user.id)
        ).rejects.toMatchObject(expected);
        for (const operation of Object.values(s3)) {
            expect(operation).not.toHaveBeenCalled();
        }
        for (const logger of [Logger.prototype.debug, Logger.prototype.error]) {
            expect(JSON.stringify(vi.mocked(logger).mock.calls)).not.toContain(
                filename
            );
        }
    });

    it('preserves missing and denied reads without logging storage details', async () => {
        const denied = {
            $metadata: { httpStatusCode: 403 },
            message: filename
        };
        s3.getObject
            .mockRejectedValueOnce(
                new NoSuchKey({ message: filename, $metadata: {} })
            )
            .mockRejectedValueOnce(denied);
        await expect(
            storage.getFileStream(filename, user)
        ).rejects.toMatchObject({
            errorId: 's3-temporary-storage:file-not-found',
            httpStatusCode: 404
        });
        await expect(storage.getFileStream(filename, user)).rejects.toBe(
            denied
        );
        expect(Logger.prototype.error).not.toHaveBeenCalled();
        expect(
            JSON.stringify(vi.mocked(Logger.prototype.debug).mock.calls)
        ).not.toContain(filename);
    });

    it('keeps the localized deletion error but omits provider details from logs', async () => {
        s3.deleteObject.mockRejectedValueOnce(
            new Error(`synthetic provider detail for ${filename}`)
        );
        await expect(
            storage.deleteFile(filename, user.id)
        ).rejects.toMatchObject({
            errorId: 's3-temporary-storage:deleting-file-error',
            httpStatusCode: 500,
            replacements: { filename }
        });
        expect(vi.mocked(Logger.prototype.error).mock.calls).toEqual([
            ['Could not delete a temporary file from S3 storage.']
        ]);
    });
});
