import { createWriteStream } from 'fs';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'fs/promises';
import * as path from 'path';
import promisepipe from 'promisepipe';
import { BufferWritableMock } from 'stream-mock';
import { dir, withDir } from 'tmp-promise';
import yazl from 'yazl';

import AggregateH5pError from '../src/helpers/AggregateH5pError';
import ContentManager from '../src/ContentManager';
import ContentStorer from '../src/ContentStorer';
import FileContentStorage from '../src/implementation/fs/FileContentStorage';
import FileLibraryStorage from '../src/implementation/fs/FileLibraryStorage';
import H5PConfig from '../src/implementation/H5PConfig';
import { LaissezFairePermissionSystem } from '../src/implementation/LaissezFairePermissionSystem';
import LibraryManager from '../src/LibraryManager';
import PackageImporter from '../src/PackageImporter';
import {
    GeneralPermission,
    IFileMalwareScanner,
    IUser,
    MalwareScanResult
} from '../src/types';

import User from './User';
import { createH5PEditor } from './helpers/H5PEditor';

/**
 * Recursively zips a directory into a .h5p package file. Used by tests that
 * need a package fixture that isn't already checked in as a .h5p file.
 */
async function zipDirectory(
    sourceDir: string,
    targetZipPath: string
): Promise<void> {
    const zipFile = new yazl.ZipFile();
    const outputFinished = new Promise<void>((resolve, reject) => {
        const writeStream = createWriteStream(targetZipPath);
        writeStream.on('close', resolve);
        writeStream.on('error', reject);
        zipFile.outputStream.pipe(writeStream);
    });

    async function addDirectory(dir: string, prefix: string): Promise<void> {
        const entries = await readdir(dir);
        for (const entry of entries) {
            const entryPath = path.join(dir, entry);
            const entryPrefix = prefix ? `${prefix}/${entry}` : entry;
            // eslint-disable-next-line no-await-in-loop
            const stats = await stat(entryPath);
            if (stats.isDirectory()) {
                // eslint-disable-next-line no-await-in-loop
                await addDirectory(entryPath, entryPrefix);
            } else {
                zipFile.addFile(entryPath, entryPrefix);
            }
        }
    }
    await addDirectory(sourceDir, '');
    zipFile.end();
    await outputFinished;
}

describe('package importer', () => {
    describe('library directory without a version', () => {
        async function extract() {
            const { path: root, cleanup } = await dir({ unsafeCleanup: true });
            onTestFinished(() => cleanup());
            const source = path.join(root, 'package');
            await PackageImporter.extractPackage(
                path.resolve('test/data/validator/valid2.h5p'),
                source,
                {
                    includeContent: true,
                    includeLibraries: true,
                    includeMetadata: true
                }
            );
            const library = path.join(source, 'H5P.GreetingCard');
            await rename(path.join(source, 'H5P.GreetingCard-1.0'), library);
            const { h5pEditor, libraryStorage } = createH5PEditor(root);
            return {
                library,
                libraryStorage,
                async upload() {
                    const archive = path.join(root, 'upload.h5p');
                    await zipDirectory(source, archive);
                    return h5pEditor.uploadPackage(archive, new User());
                }
            };
        }

        it('installs the preloaded JavaScript and CSS under the declared version', async () => {
            const { library, libraryStorage, upload } = await extract();
            const { installedLibraries, metadata } = await upload();
            expect(metadata.mainLibrary).toBe('H5P.GreetingCard');
            const version = {
                machineName: 'H5P.GreetingCard',
                majorVersion: 1,
                minorVersion: 0
            };
            expect(installedLibraries).toMatchObject([
                { type: 'new', newVersion: version }
            ]);
            const verifyFile = async (file: string) => {
                const original = await readFile(
                    path.join(library, file),
                    'utf8'
                );
                await expect(
                    libraryStorage.getFileAsString(version, file)
                ).resolves.toEqual(original);
            };
            await verifyFile('greetingcard.js');
            await verifyFile('greetingcard.css');
        });

        it.each([
            ['greetingcard.js', 'other.js'],
            ['greetingcard.css', 'GreetingCard.css']
        ])(
            'reports a missing %s with the library version',
            async (file, replacement) => {
                const { library, upload } = await extract();
                await rename(
                    path.join(library, file),
                    path.join(library, replacement)
                );
                await expect(upload()).rejects.toMatchObject({
                    message: `package-validation-failed:library-file-missing (filename: ${file}, library: H5P.GreetingCard-1.0)`
                });
            }
        );

        it('rejects malformed translations before installing the library', async () => {
            const { library, upload, libraryStorage } = await extract();
            await writeFile(path.join(library, 'language/fr.json'), '{');
            await expect(upload()).rejects.toThrow(
                'invalid-language-file-json'
            );
            await expect(
                libraryStorage.getInstalledLibraryNames()
            ).resolves.toEqual([]);
        });

        it('retains the versioned check when both directory forms are present', async () => {
            const { library, upload } = await extract();
            const duplicate = `${library}-1.0`;
            await mkdir(duplicate);
            const manifest = JSON.parse(
                await readFile(path.join(library, 'library.json'), 'utf8')
            );
            delete manifest.preloadedJs;
            delete manifest.preloadedCss;
            await writeFile(
                path.join(duplicate, 'library.json'),
                JSON.stringify(manifest)
            );
            await expect(upload()).rejects.toThrow('library-file-missing');
        });
    });

    it('stages packaged media when sanitization removes a directory name', async () => {
        await withDir(
            async ({ path: root }) => {
                const extracted = path.join(root, 'package');
                await PackageImporter.extractPackage(
                    path.resolve('test/data/validator/valid2.h5p'),
                    extracted,
                    {
                        includeContent: true,
                        includeLibraries: true,
                        includeMetadata: true
                    }
                );
                const content = path.join(extracted, 'content');
                await mkdir(path.join(content, '写真'));
                await rename(
                    path.join(content, 'earth.jpg'),
                    path.join(content, '写真', 'earth.jpg')
                );
                await writeFile(
                    path.join(content, 'content.json'),
                    JSON.stringify({ image: { path: '写真/earth.jpg' } })
                );
                const archive = path.join(root, 'upload.h5p');
                await zipDirectory(extracted, archive);
                const { h5pEditor, temporaryStorage } = createH5PEditor(root);
                const user = new User();
                const { parameters } = await h5pEditor.uploadPackage(
                    await readFile(archive),
                    user
                );
                expect(parameters.image.path).toMatch(
                    /^f\/earth-[a-z0-9]{8}\.jpg#tmp$/i
                );
                await expect(
                    temporaryStorage.fileExists(
                        parameters.image.path.slice(0, -4),
                        user
                    )
                ).resolves.toBe(true);
            },
            { unsafeCleanup: true }
        );
    });

    it.each(['media', '#tmp'])(
        'rejects a media reference resolving to a directory (%s) before staging it',
        async (reference) => {
            await withDir(
                async ({ path: root }) => {
                    const extracted = path.join(root, 'package');
                    await PackageImporter.extractPackage(
                        path.resolve('test/data/validator/valid2.h5p'),
                        extracted,
                        {
                            includeContent: true,
                            includeLibraries: true,
                            includeMetadata: true
                        }
                    );
                    const content = path.join(extracted, 'content');
                    await mkdir(path.join(content, 'media'));
                    await rename(
                        path.join(content, 'earth.jpg'),
                        path.join(content, 'media', 'earth.jpg')
                    );
                    const { h5pEditor, temporaryStorage } =
                        createH5PEditor(root);
                    const save = vi.spyOn(temporaryStorage, 'saveFile');
                    const upload = async (imagePath: string) => {
                        await writeFile(
                            path.join(content, 'content.json'),
                            JSON.stringify({ image: { path: imagePath } })
                        );
                        const archive = path.join(root, 'upload.h5p');
                        await zipDirectory(extracted, archive);
                        return h5pEditor.uploadPackage(
                            await readFile(archive),
                            new User()
                        );
                    };

                    await expect(upload(reference)).rejects.toMatchObject({
                        errorId: 'upload-validation-error',
                        clientErrorId: 'invalid-file-reference',
                        httpStatusCode: 400,
                        message: 'upload-validation-error'
                    });
                    expect(save).not.toHaveBeenCalled();
                    await expect(
                        upload('media/missing.jpg')
                    ).resolves.toMatchObject({
                        parameters: { image: { path: '' } }
                    });
                    expect(save).not.toHaveBeenCalled();
                    const { parameters } = await upload('media/earth.jpg');
                    expect(parameters.image.path).toMatch(/#tmp$/);
                    expect(save).toHaveBeenCalledTimes(1);
                },
                { unsafeCleanup: true }
            );
        }
    );

    it('installs libraries', async () => {
        await withDir(
            async ({ path: tmpDirPath }) => {
                const libraryDir = path.join(tmpDirPath, 'libraries');
                await mkdir(libraryDir, { recursive: true });

                const libraryManager = new LibraryManager(
                    new FileLibraryStorage(libraryDir)
                );
                const packageImporter = new PackageImporter(
                    libraryManager,
                    new H5PConfig(null),
                    new LaissezFairePermissionSystem()
                );
                const installedLibraryNames =
                    await packageImporter.installLibrariesFromPackage(
                        path.resolve('test/data/validator/valid2.h5p')
                    );

                expect(installedLibraryNames.length).toEqual(1);
                expect(installedLibraryNames[0].type).toEqual('new');
                expect(installedLibraryNames[0].oldVersion).toBeUndefined();
                expect(installedLibraryNames[0].newVersion).toMatchObject({
                    machineName: 'H5P.GreetingCard',
                    majorVersion: 1,
                    minorVersion: 0,
                    patchVersion: 6
                });

                // Check if library was installed correctly
                const installedLibraries =
                    await libraryManager.listInstalledLibraries();
                expect(installedLibraries['H5P.GreetingCard']).toBeDefined();
                expect(installedLibraries['H5P.GreetingCard'].length).toEqual(
                    1
                );
                expect(
                    installedLibraries['H5P.GreetingCard'][0].majorVersion
                ).toEqual(1);
                expect(
                    installedLibraries['H5P.GreetingCard'][0].minorVersion
                ).toEqual(0);
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it('adds content', async () => {
        await withDir(
            async ({ path: tmpDirPath }) => {
                const contentDir = path.join(tmpDirPath, 'content');
                const libraryDir = path.join(tmpDirPath, 'libraries');
                await mkdir(contentDir, { recursive: true });
                await mkdir(libraryDir, { recursive: true });

                const user = new User();

                const contentManager = new ContentManager(
                    new FileContentStorage(contentDir),
                    new LaissezFairePermissionSystem()
                );
                const libraryManager = new LibraryManager(
                    new FileLibraryStorage(libraryDir)
                );
                const packageImporter = new PackageImporter(
                    libraryManager,
                    new H5PConfig(null),
                    new LaissezFairePermissionSystem(),
                    contentManager,
                    new ContentStorer(contentManager, libraryManager, undefined)
                );
                const contentId = (
                    await packageImporter.addPackageLibrariesAndContent(
                        path.resolve('test/data/validator/valid2.h5p'),
                        user
                    )
                ).id;

                // Check if library was installed
                const installedLibraries =
                    await libraryManager.listInstalledLibraries();
                expect(installedLibraries['H5P.GreetingCard']).toBeDefined();

                // Check if metadata (h5p.json) was added correctly
                expect(
                    (await contentManager.getContentMetadata(contentId, user))
                        .title
                ).toEqual('Greeting card');
                expect(
                    (await contentManager.getContentMetadata(contentId, user))
                        .mainLibrary
                ).toEqual('H5P.GreetingCard');

                // Check if content (content/content.json) was added correctly
                expect(
                    (
                        (await contentManager.getContentParameters(
                            contentId,
                            user
                        )) as any
                    ).greeting
                ).toEqual('Hello world!');
                const fileStream = await contentManager.getContentFileStream(
                    contentId,
                    'earth.jpg',
                    user
                );
                expect(fileStream).toBeDefined();

                // Check if image can be read
                const mockWriteStream = new BufferWritableMock();
                const onFinish = vi.fn();
                mockWriteStream.on('finish', onFinish);
                await promisepipe(fileStream, mockWriteStream);
                expect(onFinish).toHaveBeenCalled();
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it('rejects content whose main library is absent from preloadedDependencies before installing anything', async () => {
        await withDir(
            async ({ path: tmp }) => {
                const extracted = path.join(tmp, 'extracted');
                const libraries = path.join(tmp, 'libraries');
                const content = path.join(tmp, 'content');
                await Promise.all(
                    [extracted, libraries, content].map((dir) => mkdir(dir))
                );
                await PackageImporter.extractPackage(
                    path.resolve('test/data/validator/valid2.h5p'),
                    extracted,
                    {
                        includeContent: true,
                        includeLibraries: true,
                        includeMetadata: true
                    }
                );
                const manifestPath = path.join(extracted, 'h5p.json');
                const manifest = JSON.parse(
                    await readFile(manifestPath, 'utf-8')
                );
                manifest.mainLibrary = 'H5P.Unlisted';
                await writeFile(manifestPath, JSON.stringify(manifest));
                const archive = path.join(tmp, 'unlisted.h5p');
                await zipDirectory(extracted, archive);

                const libraryManager = new LibraryManager(
                    new FileLibraryStorage(libraries)
                );
                const permissions = new LaissezFairePermissionSystem();
                const contentManager = new ContentManager(
                    new FileContentStorage(content),
                    permissions
                );
                const importer = new PackageImporter(
                    libraryManager,
                    new H5PConfig(null),
                    permissions,
                    contentManager,
                    new ContentStorer(contentManager, libraryManager, undefined)
                );
                const user = new User();
                const rejection = {
                    errorId: 'package-validation-failed',
                    httpStatusCode: 400,
                    message: expect.stringContaining(
                        'mainLibrary must be listed in preloadedDependencies'
                    )
                };
                await expect(
                    importer.addPackageLibrariesAndTemporaryFiles(archive, user)
                ).rejects.toMatchObject(rejection);
                await expect(
                    importer.addPackageLibrariesAndContent(archive, user)
                ).rejects.toMatchObject(rejection);
                expect(await readdir(libraries)).toEqual([]);
                expect(await readdir(content)).toEqual([]);
                await expect(
                    importer.installLibrariesFromPackage(archive)
                ).resolves.toHaveLength(1);
            },
            { unsafeCleanup: true }
        );
    });

    it('rejects content if libraries are missing', async () => {
        await withDir(
            async ({ path: tmpDirPath }) => {
                const contentDir = path.join(tmpDirPath, 'content');
                const libraryDir = path.join(tmpDirPath, 'libraries');
                await mkdir(contentDir, { recursive: true });
                await mkdir(libraryDir, { recursive: true });

                const user = new User();

                const permissionSystem =
                    new (class extends LaissezFairePermissionSystem {
                        async checkForGeneralAction(
                            _actingUser: IUser,
                            permission: GeneralPermission
                        ): Promise<boolean> {
                            return (
                                permission !==
                                GeneralPermission.UpdateAndInstallLibraries
                            );
                        }
                    })();

                const contentManager = new ContentManager(
                    new FileContentStorage(contentDir),
                    permissionSystem
                );
                const libraryManager = new LibraryManager(
                    new FileLibraryStorage(libraryDir)
                );
                const packageImporter = new PackageImporter(
                    libraryManager,
                    new H5PConfig(null),
                    permissionSystem,
                    contentManager,
                    new ContentStorer(contentManager, libraryManager, undefined)
                );
                // The only dependency valid2.h5p's h5p.json declares is its
                // own main library (H5P.GreetingCard), so this exercises the
                // "missing main library" shape of the aggregate error.
                let thrownError: unknown;
                try {
                    await packageImporter.addPackageLibrariesAndContent(
                        path.resolve('test/data/validator/valid2.h5p'),
                        user
                    );
                } catch (error) {
                    thrownError = error;
                }
                expect(thrownError).toBeInstanceOf(AggregateH5pError);
                const aggregateError = thrownError as AggregateH5pError;
                expect(aggregateError.errorId).toEqual(
                    'install-missing-libraries'
                );
                const errorIds = aggregateError
                    .getErrors()
                    .map((e) => e.errorId);
                expect(errorIds).not.toContain('install-missing-libraries');
                expect(aggregateError.clientErrorId).toEqual(
                    'VALIDATION_FAILED'
                );
                expect(errorIds).toContain('missing-main-library');
                expect(errorIds).not.toContain('missing-required-library');
                const mainLibraryError = aggregateError
                    .getErrors()
                    .find((e) => e.errorId === 'missing-main-library');
                expect(mainLibraryError.replacements.library).toEqual(
                    'H5P.GreetingCard-1.0'
                );
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it('reports each missing dependency version once across dependency lists', async () => {
        await withDir(
            async ({ path: tmpDirPath }) => {
                const contentDir = path.join(tmpDirPath, 'content');
                const libraryDir = path.join(tmpDirPath, 'libraries');
                const extractDir = path.join(tmpDirPath, 'extracted');
                await mkdir(contentDir, { recursive: true });
                await mkdir(libraryDir, { recursive: true });
                await mkdir(extractDir, { recursive: true });

                // Build a package fixture based on valid2.h5p, but with an
                // absent dependency shared by three lists and a second
                // version of the same library that is also missing.
                await PackageImporter.extractPackage(
                    path.resolve('test/data/validator/valid2.h5p'),
                    extractDir,
                    {
                        includeContent: true,
                        includeLibraries: true,
                        includeMetadata: true
                    }
                );
                const h5pJsonPath = path.join(extractDir, 'h5p.json');
                const h5pJson = JSON.parse(
                    await readFile(h5pJsonPath, 'utf-8')
                );
                const shared = {
                    machineName: 'H5P.NotShipped',
                    majorVersion: '1',
                    minorVersion: '0'
                };
                h5pJson.editorDependencies = [shared];
                h5pJson.dynamicDependencies = [
                    shared,
                    { ...shared, minorVersion: '1' }
                ];
                h5pJson.preloadedDependencies.push(shared);
                await writeFile(h5pJsonPath, JSON.stringify(h5pJson), 'utf-8');
                const packagePath = path.join(
                    tmpDirPath,
                    'package-with-missing-dependency.h5p'
                );
                await zipDirectory(extractDir, packagePath);

                const user = new User();

                const contentManager = new ContentManager(
                    new FileContentStorage(contentDir),
                    new LaissezFairePermissionSystem()
                );
                const libraryManager = new LibraryManager(
                    new FileLibraryStorage(libraryDir)
                );
                const packageImporter = new PackageImporter(
                    libraryManager,
                    new H5PConfig(null),
                    new LaissezFairePermissionSystem(),
                    contentManager,
                    new ContentStorer(contentManager, libraryManager, undefined)
                );

                let thrownError: unknown;
                try {
                    await packageImporter.addPackageLibrariesAndContent(
                        packagePath,
                        user
                    );
                } catch (error) {
                    thrownError = error;
                }
                expect(thrownError).toBeInstanceOf(AggregateH5pError);
                const aggregateError = thrownError as AggregateH5pError;
                expect(aggregateError.errorId).toEqual(
                    'install-missing-libraries'
                );
                const errorIds = aggregateError
                    .getErrors()
                    .map((e) => e.errorId);
                expect(errorIds).not.toContain('install-missing-libraries');
                expect(aggregateError.clientErrorId).toEqual(
                    'VALIDATION_FAILED'
                );
                expect(errorIds).toContain('missing-required-library');
                expect(errorIds).not.toContain('missing-main-library');
                expect(aggregateError.httpStatusCode).toBe(400);
                expect(aggregateError.replacements.libraries).toEqual(
                    'H5P.NotShipped-1.0, H5P.NotShipped-1.1'
                );
                expect(
                    aggregateError
                        .getErrors()
                        .map((error) => error.replacements.library)
                ).toEqual(['H5P.NotShipped-1.0', 'H5P.NotShipped-1.1']);
            },
            { keep: false, unsafeCleanup: true }
        );
    });

    it('rejects content with virus', async () => {
        await withDir(
            async ({ path: tmpDirPath }) => {
                // prepare
                const contentDir = path.join(tmpDirPath, 'content');
                const libraryDir = path.join(tmpDirPath, 'libraries');
                await mkdir(contentDir, { recursive: true });
                await mkdir(libraryDir, { recursive: true });

                const user = new User();

                const contentManager = new ContentManager(
                    new FileContentStorage(contentDir),
                    new LaissezFairePermissionSystem()
                );
                const libraryManager = new LibraryManager(
                    new FileLibraryStorage(libraryDir)
                );
                const mockMalwareScanner: IFileMalwareScanner = {
                    name: 'Mock malware scanner',
                    scan: async (filepath) => {
                        if (filepath.includes('eicar')) {
                            return {
                                result: MalwareScanResult.MalwareFound,
                                viruses: 'EICAR test virus'
                            };
                        }
                        return { result: MalwareScanResult.Clean };
                    }
                };
                const malwareScannerSpy = vi.spyOn(mockMalwareScanner, 'scan');
                const packageImporter = new PackageImporter(
                    libraryManager,
                    new H5PConfig(null),
                    new LaissezFairePermissionSystem(),
                    contentManager,
                    new ContentStorer(
                        contentManager,
                        libraryManager,
                        undefined,
                        {
                            malwareScanners: [mockMalwareScanner]
                        }
                    )
                );
                // act + assert
                await expect(
                    packageImporter.addPackageLibrariesAndContent(
                        path.resolve('test/data/validator/h5p-with-virus.h5p'),
                        user
                    )
                ).rejects.toThrow('upload-malware-found');

                expect(malwareScannerSpy).toHaveBeenCalled();
                const addedContent = await contentManager.listContent();
                expect(addedContent.length).toBe(0);
            },
            { keep: false, unsafeCleanup: true }
        );
    });
});
