import bodyParser from 'body-parser';
import express from 'express';
import fileUpload from 'express-fileupload';
import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import supertest from 'supertest';
import { dir } from 'tmp-promise';

import {
    ContentPermission,
    fs,
    fsImplementations,
    GeneralPermission,
    H5PConfig,
    H5PEditor,
    IUser,
    LaissezFairePermissionSystem
} from '@lumieducation/h5p-server';

import H5PAjaxExpressRouter from '../src/H5PAjaxRouter/H5PAjaxExpressRouter';
import LibraryAdministrationExpressRouter from '../src/LibraryAdministrationRouter/LibraryAdministrationExpressRouter';
import User from './User';

const packagePath = path.resolve('test/data/validator/valid2.h5p');
const ubername = 'H5P.GreetingCard-1.0';

/**
 * Only lets the user with the id "admin" manage libraries and download content.
 */
class RestrictivePermissionSystem extends LaissezFairePermissionSystem {
    public async checkForContent(
        actingUser?: IUser,
        permission?: ContentPermission
    ): Promise<boolean> {
        return (
            permission !== ContentPermission.Download ||
            actingUser?.id === 'admin'
        );
    }

    public async checkForGeneralAction(
        actingUser?: IUser,
        permission?: GeneralPermission
    ): Promise<boolean> {
        return (
            permission === GeneralPermission.UpdateAndInstallLibraries &&
            actingUser?.id === 'admin'
        );
    }
}

describe('Express routers with a restrictive permission system', () => {
    const admin: IUser = Object.assign(new User(), { id: 'admin' });
    const student: IUser = Object.assign(new User(), { id: 'student' });
    let app: express.Application;
    let cleanup: () => Promise<void>;
    let currentUser: IUser | undefined;
    let h5pEditor: H5PEditor;
    let tempDir: string;

    const installedLibraryCount = async (): Promise<number> =>
        (await h5pEditor.libraryStorage.getInstalledLibraryNames()).length;

    beforeEach(async () => {
        ({ path: tempDir, cleanup } = await dir({ unsafeCleanup: true }));
        h5pEditor = fs(
            new H5PConfig(new fsImplementations.InMemoryStorage(), {
                baseUrl: ''
            }),
            path.join(tempDir, 'libraries'),
            path.join(tempDir, 'temporary-storage'),
            path.join(tempDir, 'content'),
            undefined,
            undefined,
            undefined,
            undefined,
            { permissionSystem: new RestrictivePermissionSystem() }
        );

        app = express();
        app.use(bodyParser.json());
        app.use(fileUpload());
        app.use((req: any, res, next) => {
            req.user = currentUser;
            next();
        });
        app.use('/admin', LibraryAdministrationExpressRouter(h5pEditor));
        app.use(
            H5PAjaxExpressRouter(
                h5pEditor,
                path.join(tempDir, 'core'),
                path.join(tempDir, 'editor')
            )
        );
    });

    afterEach(async () => {
        await cleanup();
    });

    describe('library administration', () => {
        describe.each([
            ['a user without the permission', student],
            ['a request without a user', undefined]
        ])('%s', (_description, user) => {
            it('cannot install libraries', async () => {
                currentUser = user;
                const res = await supertest(app)
                    .post('/admin')
                    .attach('file', packagePath);
                expect(res.status).toBe(403);
                expect(await installedLibraryCount()).toBe(0);
            });

            it('cannot delete, restrict or read libraries', async () => {
                await h5pEditor.packageImporter.installLibrariesFromPackage(
                    packagePath
                );
                currentUser = user;

                const responses = [
                    await supertest(app).get('/admin'),
                    await supertest(app).get(`/admin/${ubername}`),
                    await supertest(app)
                        .patch(`/admin/${ubername}`)
                        .send({ restricted: true }),
                    await supertest(app).delete(`/admin/${ubername}`)
                ];

                expect(responses.map((r) => r.status)).toEqual([
                    403, 403, 403, 403
                ]);
                expect(await installedLibraryCount()).toBe(1);
                const { restricted } =
                    await h5pEditor.libraryManager.getLibrary({
                        machineName: 'H5P.GreetingCard',
                        majorVersion: 1,
                        minorVersion: 0
                    });
                expect(restricted).toBe(false);
            });
        });

        it('stays available to users with the permission', async () => {
            currentUser = admin;
            const installed = await supertest(app)
                .post('/admin')
                .attach('file', packagePath);
            expect(installed.status).toBe(200);
            expect(installed.body.installed).toBe(1);

            const responses = [
                await supertest(app).get('/admin'),
                await supertest(app).get(`/admin/${ubername}`),
                await supertest(app)
                    .patch(`/admin/${ubername}`)
                    .send({ restricted: true }),
                await supertest(app).delete(`/admin/${ubername}`)
            ];
            expect(responses.map((r) => r.status)).toEqual([
                200, 200, 204, 204
            ]);
        });
    });

    describe('H5PEditor.uploadPackage with onlyInstallLibraries', () => {
        it('checks the permission of the user', async () => {
            await expect(
                h5pEditor.uploadPackage(packagePath, student, {
                    onlyInstallLibraries: true
                })
            ).rejects.toMatchObject({ httpStatusCode: 403 });
            expect(await installedLibraryCount()).toBe(0);
        });

        it('installs libraries for trusted code without a user', async () => {
            await h5pEditor.uploadPackage(packagePath, undefined, {
                onlyInstallLibraries: true
            });
            expect(await installedLibraryCount()).toBe(1);
        });
    });

    describe('package download', () => {
        it('is only possible with the download permission', async () => {
            const { id } =
                await h5pEditor.packageImporter.addPackageLibrariesAndContent(
                    packagePath,
                    admin
                );

            currentUser = student;
            expect((await supertest(app).get(`/download/${id}`)).status).toBe(
                403
            );

            currentUser = admin;
            expect((await supertest(app).get(`/download/${id}`)).status).toBe(
                200
            );
        });
    });

    describe('content ids', () => {
        it.each(['..%2Foutside', '..%5Coutside', '%2E%2E'])(
            'does not serve files outside of the content directory for %s',
            async (id) => {
                await mkdir(path.join(tempDir, 'outside'));
                for (const directory of ['outside', '.']) {
                    for (const file of ['secret.txt', 'content.json']) {
                        await writeFile(
                            path.join(tempDir, directory, file),
                            '{"secret":true}'
                        );
                    }
                }
                currentUser = admin;

                for (const url of [
                    `/content/${id}/secret.txt`,
                    `/params/${id}`,
                    `/download/${id}`
                ]) {
                    const res = await supertest(app).get(url);
                    expect(res.status).toBeGreaterThanOrEqual(400);
                    expect(res.status).toBeLessThan(500);
                    expect(res.text).not.toContain('secret":true');
                }
            }
        );
    });
});
