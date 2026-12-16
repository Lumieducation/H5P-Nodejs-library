import express from 'express';
import supertest from 'supertest';
import { AggregateH5pError, H5pError, Logger } from '@lumieducation/h5p-server';

import { errorHandler } from '../src/expressErrorHandler';

describe('localized error diagnostics', () => {
    afterEach(() => vi.restoreAllMocks());

    const filename = 'synthetic-upload.jpg';
    const request = async (error: H5pError) => {
        const debug = vi
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => {});
        const app = express();
        app.get('/', (req, res, next) => {
            Object.assign(req, {
                t: (id: string, fields: Record<string, string>) =>
                    fields.filename ? `Unable to upload ${fields.filename}` : id
            });
            next(error);
        });
        app.use(errorHandler());
        const response = await supertest(app)
            .get('/')
            .expect(error.httpStatusCode);
        expect(JSON.stringify(debug.mock.calls)).not.toContain(filename);
        expect(debug).toHaveBeenCalledWith(
            `H5PError: ${error.httpStatusCode} - ${error.errorId}`
        );
        return response.body;
    };

    it('keeps translation-only replacements out of debug logs', async () => {
        const error = new H5pError('mongo-s3-content-storage:s3-upload-error');
        error.replacements = { filename };
        expect(await request(error)).toMatchObject({
            success: false,
            httpStatusCode: 500,
            message: `Unable to upload ${filename}`
        });
    });

    it('keeps nested error messages in the response and out of the logged stack', async () => {
        const error = new AggregateH5pError(
            'invalid-package',
            {},
            400,
            'invalid entry',
            'package'
        );
        error.addError(new H5pError('invalid-file', { filename }, 400));
        expect(await request(error)).toMatchObject({
            success: false,
            httpStatusCode: 400,
            message: 'invalid-package',
            errorCode: 'package',
            details: [
                {
                    code: 'invalid-file',
                    message: `Unable to upload ${filename}`
                }
            ]
        });
    });
});
