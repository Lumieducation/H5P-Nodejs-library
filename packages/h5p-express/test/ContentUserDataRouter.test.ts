import { dir } from 'tmp-promise';
import bodyParser from 'body-parser';
import express from 'express';
import fileUpload from 'express-fileupload';
import path from 'path';
import supertest from 'supertest';
import * as H5P from '@lumieducation/h5p-server';

import User from './User';
import ContentUserDataExpressRouter from '../src/ContentUserDataRouter/ContentUserDataExpressRouter';

// Mock Setup
const mockReturnData = { userState: 'returndata' };
const MockContentUserDataManager = vi.fn().mockImplementation(() => {
    return {
        getContentUserData: vi.fn().mockImplementation(() => {
            return mockReturnData;
        }),
        createOrUpdateContentUserData: vi.fn().mockImplementation(() => {
            return '';
        }),
        setFinished: vi.fn().mockImplementation(() => {
            return '';
        })
    };
});

describe('ContentUserData endpoint adapter', () => {
    const user: H5P.IUser = new User();
    let app: express.Application;
    let cleanup: () => Promise<void>;
    let h5pEditor: H5P.H5PEditor;
    let tempDir: string;
    let mockContentUserDataManager: any;

    beforeEach(async () => {
        app = express();
        const tDir = await dir({ unsafeCleanup: true });

        app.use(bodyParser.json());
        app.use(
            bodyParser.urlencoded({
                extended: true
            })
        );
        app.use(
            fileUpload({
                limits: { fileSize: 50 * 1024 * 1024 }
            })
        );
        tempDir = tDir.path;
        cleanup = tDir.cleanup;
        h5pEditor = H5P.fs(
            new H5P.H5PConfig(new H5P.fsImplementations.InMemoryStorage(), {
                baseUrl: ''
            }),
            path.resolve(path.join(tempDir, 'libraries')), // the path on the local disc where libraries should be stored
            path.resolve(path.join(tempDir, 'temporary-storage')), // the path on the local disc where temporary files (uploads) should be stored
            path.resolve(path.join(tempDir, 'content')) // the path on the local disc where content is stored,
        );
        mockContentUserDataManager = MockContentUserDataManager();

        app.use((req: any, res, next) => {
            req.user = user;
            req.language = 'en';
            req.languages = ['en'];
            req.t = (id) => id;
            next();
        });
        app.use(
            `/contentUserData`,
            ContentUserDataExpressRouter(
                mockContentUserDataManager,
                h5pEditor.config
            )
        );
    });

    afterEach(async () => {
        app = null;
        await cleanup();
        tempDir = '';
    });

    it.each([undefined, { invalidate: 1, preload: 0 }])(
        'rejects a POST without data before saving %j',
        async (body) => {
            const res = await supertest(app)
                .post('/contentUserData/contentId/state/0')
                .send(body);

            expect(
                mockContentUserDataManager.createOrUpdateContentUserData
            ).not.toHaveBeenCalled();
            expect(res.status).toBe(400);
            expect(res.body).toMatchObject({
                success: false,
                message: 'malformed-request'
            });
        }
    );

    it.each([0, '0', ''])(
        'forwards explicit data %j unchanged',
        async (data) => {
            const res = await supertest(app)
                .post('/contentUserData/contentId/state/0')
                .send({ data, invalidate: 0, preload: 1 });

            expect(res.status).toBe(200);
            expect(
                mockContentUserDataManager.createOrUpdateContentUserData
            ).toHaveBeenCalledWith(
                'contentId',
                'state',
                '0',
                data,
                false,
                true,
                user,
                undefined,
                undefined
            );
        }
    );

    it.each([
        { interval: 30, status: 200 },
        { interval: false, status: 403 }
    ])(
        'handles ignorePost=yes before checking data when the save interval is $interval',
        async ({ interval, status }) => {
            h5pEditor.config.contentUserStateSaveInterval = interval;
            const res = await supertest(app).post(
                '/contentUserData/contentId/state/0?ignorePost=yes'
            );

            expect(res.status).toBe(status);
            expect(
                mockContentUserDataManager.createOrUpdateContentUserData
            ).not.toHaveBeenCalled();
        }
    );

    it('calls createOrUpdateContentUserData on POST without contextId', async () => {
        const contentId = 'contentId';
        const dataType = 'state';
        const subContentId = '0';
        const body = { data: 'testData', invalidate: 0, preload: 1 };

        const res = await supertest(app)
            .post(`/contentUserData/${contentId}/${dataType}/${subContentId}`)
            .send(body);

        expect(
            mockContentUserDataManager.createOrUpdateContentUserData
        ).toHaveBeenCalledWith(
            contentId,
            dataType,
            subContentId,
            body.data,
            false,
            true,
            user,
            undefined,
            undefined
        );
        expect(res.status).toBe(200);
    });

    it('calls createOrUpdateContentUserData on POST with contextId', async () => {
        const contentId = 'contentId';
        const dataType = 'state';
        const subContentId = '0';
        const body = { data: 'testData', invalidate: 0, preload: 1 };

        const res = await supertest(app)
            .post(
                `/contentUserData/${contentId}/${dataType}/${subContentId}?contextId=cid1`
            )
            .send(body);

        expect(
            mockContentUserDataManager.createOrUpdateContentUserData
        ).toHaveBeenCalledWith(
            contentId,
            dataType,
            subContentId,
            body.data,
            false,
            true,
            user,
            'cid1',
            undefined
        );
        expect(res.status).toBe(200);
    });

    it('calls getContentUserData on GET without contextId', async () => {
        const contentId = 'contentId';
        const dataType = 'state';
        const subContentId = '0';

        const res = await supertest(app).get(
            `/contentUserData/${contentId}/${dataType}/${subContentId}`
        );

        expect(
            mockContentUserDataManager.getContentUserData
        ).toHaveBeenCalledWith(
            contentId,
            dataType,
            subContentId,
            user,
            undefined,
            undefined
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            data: mockReturnData.userState,
            success: true
        });
    });

    it('calls getContentUserData on GET with contextId', async () => {
        const contentId = 'contentId';
        const dataType = 'state';
        const subContentId = '0';

        const res = await supertest(app).get(
            `/contentUserData/${contentId}/${dataType}/${subContentId}?contextId=cid1`
        );

        expect(
            mockContentUserDataManager.getContentUserData
        ).toHaveBeenCalledWith(
            contentId,
            dataType,
            subContentId,
            user,
            'cid1',
            undefined
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            data: mockReturnData.userState,
            success: true
        });
    });

    it('returns 403 when calling POST with feature disabled', async () => {
        const contentId = 'contentId';
        const dataType = 'state';
        const subContentId = '0';
        const body = { data: 'testData', invalidate: 0, preload: 1 };

        h5pEditor.config.contentUserStateSaveInterval = false;

        const res = await supertest(app)
            .post(`/contentUserData/${contentId}/${dataType}/${subContentId}`)
            .send(body);

        expect(res.status).toBe(403);
    });

    it('returns 403 when calling GET with feature disabled', async () => {
        const contentId = 'contentId';
        const dataType = 'state';
        const subContentId = '0';

        h5pEditor.config.contentUserStateSaveInterval = false;

        const res = await supertest(app).get(
            `/contentUserData/${contentId}/${dataType}/${subContentId}`
        );

        expect(res.status).toBe(403);
    });
});
