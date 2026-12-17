import { S3 } from '@aws-sdk/client-s3';
import { Logger } from '@lumieducation/h5p-server';
import { deleteObjects } from '../src/S3Utils';

describe('batch removal diagnostics', () => {
    afterEach(() => vi.restoreAllMocks());

    it('keeps the keys, responses and provider detail out of logs across batches', async () => {
        const debug = vi
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => {});
        const error = vi
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => {});
        const send = vi
            .fn()
            .mockRejectedValueOnce(new Error('private-provider-detail'))
            .mockResolvedValueOnce({
                Deleted: [{ Key: 'private-response' }],
                $metadata: { requestId: 'private-id' }
            });
        const keys = Array.from({ length: 1001 }, (_, i) => `private-key-${i}`);
        await expect(
            deleteObjects(keys, 'private-bucket', { send } as unknown as S3)
        ).rejects.toThrow(
            'Errors while deleting files in S3 storage. Failed batches: 1.'
        );
        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[1][0].input).toEqual({
            Bucket: 'private-bucket',
            Delete: { Objects: [{ Key: 'private-key-1000' }] }
        });
        expect(error).toHaveBeenCalledTimes(1);
        expect(
            JSON.stringify([debug.mock.calls, error.mock.calls])
        ).not.toContain('private-');
    });
});
