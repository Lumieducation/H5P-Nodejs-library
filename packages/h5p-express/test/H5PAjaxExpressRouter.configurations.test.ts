import axios from 'axios';
import AxiosMockAdapter from 'axios-mock-adapter';
import bodyParser from 'body-parser';
import express from 'express';
import fileUpload from 'express-fileupload';
import path from 'path';
import supertest from 'supertest';
import { dir } from 'tmp-promise';
import { readFile } from 'fs/promises';

import * as H5P from '@lumieducation/h5p-server';

import User from './User';
import H5PAjaxExpressRouter from '../src/H5PAjaxRouter/H5PAjaxExpressRouter';
import type H5PAjaxExpressRouterOptions from '../src/H5PAjaxRouter/H5PAjaxExpressRouterOptions';

const axiosMock = new AxiosMockAdapter(axios);
interface RequestEx extends express.Request {
    language: string;
    languages: any;
    t: any;
    user: H5P.IUser;
}

describe('Configuration of the Express Ajax endpoint adapter', () => {
    const user: H5P.IUser = new User();
    let app: express.Application;
    let cleanup: () => Promise<void>;
    let h5pEditor: H5P.H5PEditor;
    let tempDir: string;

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
            path.resolve(path.join(tempDir, 'content')) // the path on the local disc where content is stored
        );
        axiosMock
            .onPost(h5pEditor.config.hubRegistrationEndpoint)
            .reply(
                200,
                JSON.parse(
                    await readFile(
                        path.resolve(
                            'test/data/content-type-cache/registration.json'
                        ),
                        'utf-8'
                    )
                )
            );
        axiosMock
            .onPost(h5pEditor.config.hubContentTypesEndpoint)
            .reply(
                200,
                JSON.parse(
                    await readFile(
                        path.resolve(
                            'test/data/content-type-cache/real-content-types.json'
                        ),
                        'utf-8'
                    )
                )
            );
        app.use((req: RequestEx, res, next) => {
            req.user = user;
            req.language = 'en';
            req.languages = 'en';
            req.t = (id, replacements) => id;
            next();
        });
    });

    afterEach(async () => {
        app = null;
        await cleanup();
        tempDir = '';
    });

    function mount(options?: H5PAjaxExpressRouterOptions, language?: string) {
        app.use((req, _res, next) => {
            let detected = 'en';
            Object.assign(req, {
                i18n: {
                    changeLanguage: async (value: string) => {
                        detected = value;
                    }
                },
                t: (id: string) => `${id} in ${detected}`
            });
            next();
        });
        app.use(
            H5PAjaxExpressRouter(h5pEditor, tempDir, tempDir, options, language)
        );
        const onError: express.ErrorRequestHandler = (
            err,
            _req,
            res,
            _next
        ) => {
            res.status(400).json({ handledByApp: err.errorId });
        };
        app.use(onError);
        return supertest(app);
    }

    describe.each(['/contentUserData/1/state/0', '/finishedData'])(
        'nested data route %s',
        (url) => {
            it('handles errors in the detected language by default', async () => {
                const res = await mount().post(url).expect(400);
                expect(res.body.message).toBe('malformed-request in en');
            });

            it('keeps existing custom parent settings local without opt-in', async () => {
                const res = await mount({ handleErrors: false }, 'de')
                    .post(url)
                    .expect(400);
                expect(res.body.message).toBe('malformed-request in en');
            });

            it('inherits the error language when requested', async () => {
                const res = await mount(
                    { inheritDataRouteErrorOptions: true },
                    'de'
                )
                    .post(url)
                    .expect(400);
                expect(res.body.message).toBe('malformed-request in de');
            });

            it('delegates errors to application middleware when requested', async () => {
                await mount({
                    inheritDataRouteErrorOptions: true,
                    handleErrors: false
                })
                    .post(url)
                    .expect(400, { handledByApp: 'malformed-request' });
            });

            it('leaves disabled routes unmounted', async () => {
                await mount({
                    inheritDataRouteErrorOptions: true,
                    routeContentUserData: false,
                    routeFinishedData: false
                })
                    .post(url)
                    .expect(404);
            });
        }
    );

    it('also delegates rejected state reads when requested', async () => {
        vi.spyOn(
            h5pEditor.contentUserDataManager,
            'getContentUserData'
        ).mockRejectedValueOnce(new H5P.H5pError('malformed-request', {}, 400));
        await mount({ inheritDataRouteErrorOptions: true, handleErrors: false })
            .get('/contentUserData/1/state/0')
            .expect(400, { handledByApp: 'malformed-request' });
    });

    it('should throw generic Express errors when then error handler is turned off in the configuration', async () => {
        app.use(
            H5PAjaxExpressRouter(
                h5pEditor,
                path.resolve(path.join(tempDir, 'core')), // the path on the local disc where the files of the JavaScript client of the player are stored
                path.resolve(path.join(tempDir, 'editor')), // the path on the local disc where the files of the JavaScript client of the editor are stored
                { handleErrors: true }
            )
        );
        const res = await supertest(app).get('/libraries/H5P.Test-1.0/test.js');
        expect(res.error).toBeDefined();
        expect((res.error as any).message).toEqual(
            'cannot GET /libraries/H5P.Test-1.0/test.js (404)'
        );
    });

    it('should not handle routes that are disabled in the configuration', async () => {
        app.use(
            H5PAjaxExpressRouter(
                h5pEditor,
                path.resolve(path.join(tempDir, 'core')), // the path on the local disc where the files of the JavaScript client of the player are stored
                path.resolve(path.join(tempDir, 'editor')), // the path on the local disc where the files of the JavaScript client of the editor are stored
                { routeGetLibraryFile: false }
            )
        );

        const installResult =
            await h5pEditor.packageImporter.installLibrariesFromPackage(
                path.resolve('test/data/validator/valid2.h5p')
            );
        expect(installResult.length).toEqual(1);
        expect(installResult[0].newVersion.machineName).toEqual(
            'H5P.GreetingCard'
        );
        expect(installResult[0].newVersion.majorVersion).toEqual(1);
        expect(installResult[0].newVersion.minorVersion).toEqual(0);
        const res = await supertest(app).get(
            '/libraries/H5P.GreetingCard-1.0/greetingcard.js'
        );
        expect(res.status).toBe(404);
    });
});
