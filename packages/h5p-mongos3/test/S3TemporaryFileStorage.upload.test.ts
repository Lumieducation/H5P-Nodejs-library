import { createReadStream } from 'fs';
import { S3 } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { H5pError, Logger } from '@lumieducation/h5p-server';

import S3TemporaryFileStorage from '../src/S3TemporaryFileStorage';
import User from './User';

describe('upload diagnostics', () => {
    const s3 = new S3({});
    const storage = new S3TemporaryFileStorage(s3, { s3Bucket: 'test' });

    afterEach(() => vi.restoreAllMocks());
    afterAll(() => s3.destroy());

    it.each([500, undefined])(
        'keeps the filename for localization only (S3 status %s)',
        async (status) => {
            const filename = 'images/synthetic-private.jpg';
            const debug = vi
                .spyOn(Logger.prototype, 'debug')
                .mockImplementation(() => {});
            const log = vi
                .spyOn(Logger.prototype, 'error')
                .mockImplementation(() => {});
            vi.spyOn(Upload.prototype, 'done').mockRejectedValue({
                $metadata: { httpStatusCode: status }
            });
            const stream = createReadStream(__filename);
            const error = await storage
                .saveFile(filename, stream, new User(), new Date())
                .catch((cause) => cause);
            stream.destroy();

            const errorId = 's3-temporary-storage:s3-upload-error';
            const debugMessage = status ? 'S3 returned HTTP 500' : undefined;
            const message = debugMessage
                ? `${errorId}: ${debugMessage}`
                : errorId;
            expect(error).toBeInstanceOf(H5pError);
            expect(error).toMatchObject({
                errorId,
                httpStatusCode: 500,
                replacements: { filename },
                debugMessage,
                message
            });
            expect(error.stack).not.toContain(filename);
            expect(log).toHaveBeenCalledWith(message);
            expect(JSON.stringify(debug.mock.calls)).not.toContain(filename);
        }
    );
});
