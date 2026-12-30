import * as path from 'path';
import { dir, withDir } from 'tmp-promise';
import { readFile, rm, writeFile } from 'fs/promises';

import H5PConfig from '../src/implementation/H5PConfig';
import { IH5PConfig } from '../src/types';
import PackageImporter from '../src/PackageImporter';
import PackageValidator from '../src/PackageValidator';
import { validatePackage } from './helpers/PackageValidatorHelper';

vi.mock('fs/promises', { spy: true });

const libraryManagerMock = {
    isPatchedLibrary: () => Promise.resolve(undefined),
    libraryExists: () => Promise.resolve(false),
    getNotInstalledLibraries: () => Promise.resolve([])
} as any;

describe('validating H5P files', () => {
    it('correctly validates valid h5p files', async () => {
        const h5pFile1 = path.resolve('test/data/validator/valid1.h5p');
        const h5pFile2 = path.resolve('test/data/validator/valid2.h5p');

        let result = await validatePackage(
            libraryManagerMock,
            new H5PConfig(null),
            h5pFile1
        );
        expect(result).toBeDefined();
        result = await validatePackage(
            libraryManagerMock,
            new H5PConfig(null),
            h5pFile2
        );
        expect(result).toBeDefined();
    });

    it('rejects non-valid zip files', async () => {
        const h5pFile = path.resolve('test/data/validator/corrupt_archive.h5p');

        await expect(
            validatePackage(libraryManagerMock, new H5PConfig(null), h5pFile)
        ).rejects.toThrow('unable-to-unzip');
    });

    it('rejects too large content', async () => {
        const h5pFile = path.resolve('test/data/validator/valid2.h5p');
        const config = new H5PConfig(null);
        config.maxFileSize = 1024;

        await expect(
            validatePackage(libraryManagerMock, config, h5pFile)
        ).rejects.toThrow('package-validation-failed:file-size-too-large');
    });

    it('rejects too large total content size', async () => {
        const h5pFile = path.resolve('test/data/validator/valid1.h5p');
        const config = new H5PConfig(null);
        config.maxTotalSize = 10;

        await expect(
            validatePackage(libraryManagerMock, config, h5pFile)
        ).rejects.toThrow('package-validation-failed:total-size-too-large');
    });

    it('rejects invalid file extensions', async () => {
        const h5pFile = path.resolve('test/data/validator/valid2.h5p');
        const config = new H5PConfig(null);
        config.libraryWhitelist = 'json js css';
        config.contentWhitelist = 'json';

        await expect(
            validatePackage(libraryManagerMock, config, h5pFile)
        ).rejects.toThrow('package-validation-failed:not-in-whitelist');
    });

    it.each([
        ['broken-h5p-json.h5p', 'invalid-manifest-json'],
        ['broken-content-json.h5p', 'invalid-content-json']
    ])(
        'identifies JSON syntax errors in %s',
        async (fixture, clientErrorId) => {
            const failure = await validatePackage(
                libraryManagerMock,
                new H5PConfig(null),
                path.resolve('test/data/validator', fixture)
            ).catch((error) => error);
            expect(failure).toMatchObject({
                errorId: 'package-validation-failed',
                clientErrorId: 'VALIDATION_FAILED',
                httpStatusCode: 400,
                message: expect.stringContaining(
                    'package-validation-failed:unable-to-parse-package'
                )
            });
            expect(failure.getErrors()).toMatchObject([
                {
                    errorId: 'unable-to-parse-package',
                    httpStatusCode: 400,
                    clientErrorId
                }
            ]);
        }
    );

    it('does not report a read failure as malformed JSON', async () => {
        await withDir(
            async ({ path: root }) => {
                await PackageImporter.extractPackage(
                    path.resolve('test/data/validator/valid2.h5p'),
                    root,
                    {
                        includeContent: true,
                        includeMetadata: true,
                        includeLibraries: false
                    }
                );
                const validator = new PackageValidator(
                    new H5PConfig(null),
                    libraryManagerMock
                );
                // Load the schemas before intercepting the manifest read.
                await validator.validateExtractedPackage(root, true, false);
                vi.mocked(readFile).mockRejectedValueOnce(
                    new SyntaxError('read failed')
                );
                const failure = await validator
                    .validateExtractedPackage(root, true, false)
                    .catch((error) => error);
                expect(failure.getErrors()).toMatchObject([
                    {
                        errorId: 'unable-to-parse-package',
                        clientErrorId: undefined
                    }
                ]);
            },
            { unsafeCleanup: true }
        );
    });

    describe('content/content.json', () => {
        const validate = (json: string, checkContent = true) =>
            withDir(
                async ({ path: root }) => {
                    await PackageImporter.extractPackage(
                        path.resolve('test/data/validator/valid2.h5p'),
                        root,
                        {
                            includeContent: true,
                            includeLibraries: true,
                            includeMetadata: true
                        }
                    );
                    await writeFile(
                        path.join(root, 'content/content.json'),
                        json
                    );
                    return new PackageValidator(
                        new H5PConfig(null),
                        libraryManagerMock
                    ).validateExtractedPackage(root, checkContent);
                },
                { unsafeCleanup: true }
            );

        it.each(['[]', '[{}]', 'null', 'false', '1', '"example"'])(
            'rejects a non-object root (%s) before installation',
            async (json) => {
                await expect(validate(json)).rejects.toMatchObject({
                    errorId: 'package-validation-failed',
                    httpStatusCode: 400,
                    clientErrorId: 'VALIDATION_FAILED',
                    message: expect.stringContaining(
                        'invalid-content-parameters'
                    )
                });
            }
        );

        it.each(['{}', '{"slides":[{"elements":[]}]}'])(
            'accepts object parameters (%s)',
            async (json) => {
                await expect(validate(json)).resolves.toBe(true);
            }
        );

        it('ignores content parameters when only checking libraries', async () => {
            await expect(validate('[]', false)).resolves.toBe(true);
        });
    });

    it('rejects files with h5p.json not conforming to schema', async () => {
        const h5pFile = path.resolve(
            'test/data/validator/invalid-h5p-json-schema.h5p'
        );

        await expect(
            validatePackage(libraryManagerMock, new H5PConfig(null), h5pFile)
        ).rejects.toThrow('package-validation-failed:invalid-h5p-json-file-2');
    });

    it('rejects files with malformed library directory names', async () => {
        const h5pFile = path.resolve(
            'test/data/validator/malformed-library-directory.h5p'
        );

        await expect(
            validatePackage(libraryManagerMock, new H5PConfig(null), h5pFile)
        ).rejects.toThrow('package-validation-failed:invalid-library-name');
    });

    it('rejects files with library.json not conforming to schema', async () => {
        const h5pFile = path.resolve(
            'test/data/validator/invalid-library-json.h5p'
        );

        await expect(
            validatePackage(libraryManagerMock, new H5PConfig(null), h5pFile)
        ).rejects.toThrow(
            'package-validation-failed:invalid-schema-library-json-file'
        );
    });

    it('rejects files with missing preloaded JavaScript files', async () => {
        const h5pFile = path.resolve(
            'test/data/validator/missing-preloaded-js.h5p'
        );

        await expect(
            validatePackage(libraryManagerMock, new H5PConfig(null), h5pFile)
        ).rejects.toThrow('package-validation-failed:library-file-missing');
    });

    it('rejects files with invalid library directory names', async () => {
        const h5pFile = path.resolve(
            'test/data/validator/invalid-library-directory-name.h5p'
        );

        await expect(
            validatePackage(libraryManagerMock, new H5PConfig(null), h5pFile)
        ).rejects.toThrow(
            'package-validation-failed:library-directory-name-mismatch'
        );
    });

    it('rejects files with invalid language files', async () => {
        const h5pFile = path.resolve(
            'test/data/validator/invalid-language-file-json.h5p'
        );

        await expect(
            validatePackage(libraryManagerMock, new H5PConfig(null), h5pFile)
        ).rejects.toThrow(
            'package-validation-failed:invalid-language-file-json'
        );
    });

    it('rejects too high core API version requirements', async () => {
        const h5pFile = path.resolve(
            'test/data/validator/invalid-core-version.h5p'
        );
        const config = new H5PConfig(null);
        config.coreApiVersion.minor = 1;
        await expect(
            validatePackage(libraryManagerMock, config, h5pFile)
        ).rejects.toThrow('package-validation-failed:api-version-unsupported');
    });

    it('detects errors in several libraries', async () => {
        const h5pFile = path.resolve(
            'test/data/validator/2-invalid-libraries.h5p'
        );
        const config = new H5PConfig(null);
        await expect(
            validatePackage(libraryManagerMock, config, h5pFile)
        ).rejects.toThrow(
            "package-validation-failed:invalid-language-file (file: XXX!.json, library: H5P.GreetingCard-1.0),invalid-schema-library-json-file (name: H5P.GreetingCard2-1.0, reason: must have required property 'title')"
        );
    });

    it('skips library validation when library is already installed', async () => {
        const h5pFile = path.resolve(
            'test/data/validator/missing-preloaded-js.h5p'
        );
        const config = new H5PConfig(null);
        await expect(
            validatePackage(
                {
                    isPatchedLibrary: () => Promise.resolve(false),
                    libraryExists: () => Promise.resolve(true),
                    getNotInstalledLibraries: () => Promise.resolve([])
                } as any,
                config,
                h5pFile
            )
        ).resolves.toBeDefined();
    });

    it('accepts packages that contain all libraries their libraries depend on', async () => {
        const h5pFile = path.resolve('test/data/validator/valid1.h5p');
        const config = new H5PConfig(null);
        await expect(
            validatePackage(
                {
                    isPatchedLibrary: () => Promise.resolve(undefined),
                    libraryExists: () => Promise.resolve(false),
                    // nothing is installed on the system, so the package must
                    // satisfy all dependencies by itself
                    getNotInstalledLibraries: (libraries) =>
                        Promise.resolve(libraries)
                } as any,
                config,
                h5pFile
            )
        ).resolves.toBeDefined();
    });

    it('rejects packages with dependencies that are neither in the package nor installed', async () => {
        const config = new H5PConfig(null);
        const { path: tempDirPath } = await dir();
        try {
            await PackageImporter.extractPackage(
                path.resolve('test/data/validator/valid1.h5p'),
                tempDirPath,
                {
                    includeContent: true,
                    includeLibraries: true,
                    includeMetadata: true
                }
            );
            // Make one of the libraries in the package require a version of
            // another library that the package doesn't contain (this is what
            // some packages on the H5P Hub actually do).
            const libraryJsonPath = path.join(
                tempDirPath,
                'H5P.Blanks-1.11',
                'library.json'
            );
            const libraryMetadata = JSON.parse(
                await readFile(libraryJsonPath, 'utf-8')
            );
            libraryMetadata.preloadedDependencies.push({
                machineName: 'H5P.Question',
                majorVersion: 1,
                minorVersion: 5
            });
            await writeFile(
                libraryJsonPath,
                JSON.stringify(libraryMetadata),
                'utf-8'
            );

            const packageValidator = new PackageValidator(config, {
                isPatchedLibrary: () => Promise.resolve(undefined),
                libraryExists: () => Promise.resolve(false),
                getNotInstalledLibraries: (libraries) =>
                    Promise.resolve(libraries)
            } as any);

            await expect(
                packageValidator.validateExtractedPackage(tempDirPath)
            ).rejects.toThrow(
                'package-validation-failed:missing-required-library (library: H5P.Question-1.5)'
            );
        } finally {
            await rm(tempDirPath, { recursive: true, force: true });
        }
    });

    it('rejects packages with an editorDependencies dependency that is neither in the package nor installed', async () => {
        const config = new H5PConfig(null);
        const { path: tempDirPath } = await dir();
        try {
            await PackageImporter.extractPackage(
                path.resolve('test/data/validator/valid1.h5p'),
                tempDirPath,
                {
                    includeContent: true,
                    includeLibraries: true,
                    includeMetadata: true
                }
            );
            const libraryJsonPath = path.join(
                tempDirPath,
                'H5P.Blanks-1.11',
                'library.json'
            );
            const libraryMetadata = JSON.parse(
                await readFile(libraryJsonPath, 'utf-8')
            );
            libraryMetadata.editorDependencies.push({
                machineName: 'H5PEditor.Missing',
                majorVersion: 1,
                minorVersion: 0
            });
            await writeFile(
                libraryJsonPath,
                JSON.stringify(libraryMetadata),
                'utf-8'
            );

            const packageValidator = new PackageValidator(config, {
                isPatchedLibrary: () => Promise.resolve(undefined),
                libraryExists: () => Promise.resolve(false),
                getNotInstalledLibraries: (libraries) =>
                    Promise.resolve(libraries)
            } as any);

            await expect(
                packageValidator.validateExtractedPackage(tempDirPath)
            ).rejects.toThrow(
                'package-validation-failed:missing-required-library (library: H5PEditor.Missing-1.0)'
            );
        } finally {
            await rm(tempDirPath, { recursive: true, force: true });
        }
    });

    it('rejects packages with a dynamicDependencies dependency that is neither in the package nor installed', async () => {
        const config = new H5PConfig(null);
        const { path: tempDirPath } = await dir();
        try {
            await PackageImporter.extractPackage(
                path.resolve('test/data/validator/valid1.h5p'),
                tempDirPath,
                {
                    includeContent: true,
                    includeLibraries: true,
                    includeMetadata: true
                }
            );
            const libraryJsonPath = path.join(
                tempDirPath,
                'H5P.Blanks-1.11',
                'library.json'
            );
            const libraryMetadata = JSON.parse(
                await readFile(libraryJsonPath, 'utf-8')
            );
            libraryMetadata.dynamicDependencies = [
                {
                    machineName: 'H5P.MissingDynamic',
                    majorVersion: 1,
                    minorVersion: 0
                }
            ];
            await writeFile(
                libraryJsonPath,
                JSON.stringify(libraryMetadata),
                'utf-8'
            );

            const packageValidator = new PackageValidator(config, {
                isPatchedLibrary: () => Promise.resolve(undefined),
                libraryExists: () => Promise.resolve(false),
                getNotInstalledLibraries: (libraries) =>
                    Promise.resolve(libraries)
            } as any);

            await expect(
                packageValidator.validateExtractedPackage(tempDirPath)
            ).rejects.toThrow(
                'package-validation-failed:missing-required-library (library: H5P.MissingDynamic-1.0)'
            );
        } finally {
            await rm(tempDirPath, { recursive: true, force: true });
        }
    });

    it('accepts a dependency that is not shipped in the package if it is reported as already installed', async () => {
        const config = new H5PConfig(null);
        const { path: tempDirPath } = await dir();
        try {
            await PackageImporter.extractPackage(
                path.resolve('test/data/validator/valid1.h5p'),
                tempDirPath,
                {
                    includeContent: true,
                    includeLibraries: true,
                    includeMetadata: true
                }
            );
            const libraryJsonPath = path.join(
                tempDirPath,
                'H5P.Blanks-1.11',
                'library.json'
            );
            const libraryMetadata = JSON.parse(
                await readFile(libraryJsonPath, 'utf-8')
            );
            libraryMetadata.preloadedDependencies.push({
                machineName: 'H5P.AlreadyInstalled',
                majorVersion: 1,
                minorVersion: 0
            });
            await writeFile(
                libraryJsonPath,
                JSON.stringify(libraryMetadata),
                'utf-8'
            );

            const packageValidator = new PackageValidator(config, {
                isPatchedLibrary: () => Promise.resolve(undefined),
                libraryExists: () => Promise.resolve(false),
                // Simulate that everything is already installed on the
                // system, so nothing is reported as missing even though
                // H5P.AlreadyInstalled isn't shipped inside the package.
                getNotInstalledLibraries: () => Promise.resolve([])
            } as any);

            await expect(
                packageValidator.validateExtractedPackage(tempDirPath)
            ).resolves.toBeDefined();
        } finally {
            await rm(tempDirPath, { recursive: true, force: true });
        }
    });

    it('does not double-report a library whose library.json cannot be parsed', async () => {
        const config = new H5PConfig(null);
        const { path: tempDirPath } = await dir();
        try {
            await PackageImporter.extractPackage(
                path.resolve('test/data/validator/valid1.h5p'),
                tempDirPath,
                {
                    includeContent: true,
                    includeLibraries: true,
                    includeMetadata: true
                }
            );
            const libraryJsonPath = path.join(
                tempDirPath,
                'H5P.Blanks-1.11',
                'library.json'
            );
            // Corrupt the JSON so it cannot be parsed.
            await writeFile(libraryJsonPath, '{ not valid json', 'utf-8');

            const packageValidator = new PackageValidator(config, {
                isPatchedLibrary: () => Promise.resolve(undefined),
                libraryExists: () => Promise.resolve(false),
                getNotInstalledLibraries: (libraries) =>
                    Promise.resolve(libraries)
            } as any);

            let thrownError: any;
            try {
                await packageValidator.validateExtractedPackage(tempDirPath);
            } catch (error) {
                thrownError = error;
            }

            expect(thrownError).toBeDefined();
            const errorIds = thrownError
                .getErrors()
                .map((e: { errorId: string }) => e.errorId);
            // The unparseable library.json is reported once by
            // librariesMustBeValid...
            expect(errorIds).toContain('invalid-library-json-file');
            // ...and must not be reported again as a missing dependency by
            // libraryDependenciesMustBeSatisfied.
            expect(errorIds).not.toContain('missing-required-library');
        } finally {
            await rm(tempDirPath, { recursive: true, force: true });
        }
    });

    async function validateWithAddedDependency(
        config: IH5PConfig,
        machineName: string
    ): Promise<void> {
        const { path: tempDirPath } = await dir();
        try {
            await PackageImporter.extractPackage(
                path.resolve('test/data/validator/valid1.h5p'),
                tempDirPath,
                {
                    includeContent: true,
                    includeLibraries: true,
                    includeMetadata: true
                }
            );
            const libraryJsonPath = path.join(
                tempDirPath,
                'H5P.Blanks-1.11',
                'library.json'
            );
            const libraryMetadata = JSON.parse(
                await readFile(libraryJsonPath, 'utf-8')
            );
            libraryMetadata.preloadedDependencies.push({
                machineName,
                majorVersion: 1,
                minorVersion: 0
            });
            await writeFile(
                libraryJsonPath,
                JSON.stringify(libraryMetadata),
                'utf-8'
            );
            await new PackageValidator(config, {
                isPatchedLibrary: () => Promise.resolve(undefined),
                libraryExists: () => Promise.resolve(false),
                getNotInstalledLibraries: (libraries) =>
                    Promise.resolve(libraries)
            } as any).validateExtractedPackage(tempDirPath);
        } finally {
            await rm(tempDirPath, { recursive: true, force: true });
        }
    }

    it('reports dependencies with a hyphen in the machine name as missing instead of crashing', async () => {
        await expect(
            validateWithAddedDependency(new H5PConfig(null), 'H5P.Foo-Bar')
        ).rejects.toThrow(
            'package-validation-failed:missing-required-library (library: H5P.Foo-Bar-1.0)'
        );
    });

    it('validates dependencies if validateLibraryDependencies is undefined', async () => {
        const config = new H5PConfig(null);
        config.validateLibraryDependencies = undefined;
        await expect(
            validateWithAddedDependency(config, 'H5P.Missing')
        ).rejects.toThrow(
            'package-validation-failed:missing-required-library (library: H5P.Missing-1.0)'
        );
    });

    it('accepts packages with unsatisfiable dependencies if validateLibraryDependencies is turned off', async () => {
        const config = new H5PConfig(null);
        config.validateLibraryDependencies = false;
        const { path: tempDirPath } = await dir();
        try {
            await PackageImporter.extractPackage(
                path.resolve('test/data/validator/valid1.h5p'),
                tempDirPath,
                {
                    includeContent: true,
                    includeLibraries: true,
                    includeMetadata: true
                }
            );
            const libraryJsonPath = path.join(
                tempDirPath,
                'H5P.Blanks-1.11',
                'library.json'
            );
            const libraryMetadata = JSON.parse(
                await readFile(libraryJsonPath, 'utf-8')
            );
            libraryMetadata.preloadedDependencies.push({
                machineName: 'H5P.Question',
                majorVersion: 1,
                minorVersion: 5
            });
            await writeFile(
                libraryJsonPath,
                JSON.stringify(libraryMetadata),
                'utf-8'
            );

            const packageValidator = new PackageValidator(config, {
                isPatchedLibrary: () => Promise.resolve(undefined),
                libraryExists: () => Promise.resolve(false),
                getNotInstalledLibraries: (libraries) =>
                    Promise.resolve(libraries)
            } as any);

            await expect(
                packageValidator.validateExtractedPackage(tempDirPath)
            ).resolves.toBeDefined();
        } finally {
            await rm(tempDirPath, { recursive: true, force: true });
        }
    });
});
