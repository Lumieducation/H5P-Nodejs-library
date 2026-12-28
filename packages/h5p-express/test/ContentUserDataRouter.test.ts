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

    // setUserData serializes zero as JSON. deleteUserData sends a numeric
    // zero. Both arrive as data=0 after form encoding.
    it.each([
        { data: JSON.stringify(0), flag: 0 },
        { data: 0, flag: 0 },
        { data: JSON.stringify(0), flag: 1 },
        { data: 0, flag: 1 }
    ])(
        'preserves form-encoded $data with preload and invalidate set to $flag',
        async ({ data, flag }) => {
            const manager = new H5P.ContentUserDataManager(
                new H5P.fsImplementations.FileContentUserDataStorage(tempDir),
                new H5P.LaissezFairePermissionSystem()
            );
            app.use(
                '/stored',
                ContentUserDataExpressRouter(manager, h5pEditor.config)
            );
            const url = '/stored/1/state/0';
            const client = supertest(app);
            await client.get(url).expect(200, { success: true, data: false });

            await client.post(url).type('form').send({ data: '1' }).expect(200);
            await client
                .post(url)
                .type('form')
                .send({ data, preload: flag, invalidate: flag })
                .expect(200);
            await client.get(url).expect(200, { success: true, data: '0' });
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
