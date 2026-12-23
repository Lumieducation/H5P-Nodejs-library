import * as express from 'express';

import {
    GeneralPermission,
    H5PEditor,
    H5pError,
    H5PFile,
    IInstalledLibrary,
    ILibraryAdministrationOverviewItem,
    LibraryAdministration
} from '@lumieducation/h5p-server';

import { IRequestWithUser } from '../expressTypes';

export default class LibraryAdministrationExpressController {
    constructor(
        protected h5pEditor: H5PEditor,
        protected libraryAdministration: LibraryAdministration
    ) {}

    /**
     * Deletes a library.
     *
     * Used HTTP status codes:
     * - 204 if successful
     * - 400 if library name is not a valid ubername
     * - 403 if the user is not allowed to manage libraries
     * - 404 if library does not exist
     * - 423 if the library can't be deleted because it is used by content
     */
    public deleteLibrary = async (
        req: express.Request<{ ubername: string }>,
        res: express.Response
    ): Promise<void> => {
        await this.checkPermission(req);
        await this.libraryAdministration.deleteLibrary(req.params.ubername);
        res.status(204).send();
    };

    /**
     * Returns a list of all installed libraries.
     *
     * Used HTTP status codes:
     * - 200 if successful
     * - 403 if the user is not allowed to manage libraries
     * - 500 if there was an error inside the library
     */
    public getLibraries = async (
        req: express.Request,
        res: express.Response<ILibraryAdministrationOverviewItem[]>
    ): Promise<void> => {
        await this.checkPermission(req);
        const libraries = await this.libraryAdministration.getLibraries();
        res.status(200).json(libraries);
    };

    /**
     * Returns detailed information about a library.
     *
     * Used HTTP status codes:
     * - 200 if successful
     * - 400 if library name is not a valid ubername
     * - 403 if the user is not allowed to manage libraries
     * - 404 if the library was not found
     * - 500 if there was an internal error
     */
    public getLibrary = async (
        req: express.Request<{ ubername: string }>,
        res: express.Response<
            IInstalledLibrary & {
                dependentsCount: number;
                instancesAsDependencyCount: number;
                instancesCount: number;
                isAddon: boolean;
            }
        >
    ): Promise<void> => {
        await this.checkPermission(req);
        const libraryDetails = await this.libraryAdministration.getLibrary(
            req.params.ubername
        );
        res.status(200).json(libraryDetails);
    };

    /**
     * Changes the status of a library. Can currently only be used to set
     * libraries to restricted or back.
     *
     * Used HTTP status codes:
     * - 204 if successful
     * - 400 if library name is not a valid ubername
     * - 403 if the user is not allowed to manage libraries
     * - 404 if the library was not found
     * - 500 if there was an internal error
     */
    public patchLibrary = async (
        req: express.Request<
            { ubername: string },
            any,
            { restricted: boolean }
        >,
        res: express.Response
    ): Promise<void> => {
        await this.checkPermission(req);
        await this.libraryAdministration.restrictLibrary(
            req.params.ubername,
            req.body.restricted
        );
        res.status(204).send();
    };

    /**
     * Uploads H5P packages and installs the libraries inside it. Ignores
     * content in the package.
     *
     * Used HTTP status codes:
     * - 200 if successful
     * - 400 if there was a validation error in the package
     * - 403 if the user is not allowed to manage libraries
     * - 500 if there was an internal error
     */
    public postLibraries = async (
        req: express.Request & {
            files: {
                file: H5PFile;
            };
        },
        res: express.Response<{ installed: number; updated: number }>
    ): Promise<void> => {
        await this.checkPermission(req);
        if (!req.files?.file?.data && !req.files?.file?.tempFilePath) {
            throw new H5pError('malformed-request', {}, 400);
        }

        const { installedLibraries } = await this.h5pEditor.uploadPackage(
            req.files.file.tempFilePath || req.files.file.data,
            undefined,
            {
                onlyInstallLibraries: true
            }
        );

        res.status(200).json({
            installed: installedLibraries.filter((l) => l.type === 'new')
                .length,
            updated: installedLibraries.filter((l) => l.type === 'patch').length
        });
    };

    /**
     * Throws an error if the user who sent the request may not manage
     * libraries. The permission system also has to decide if there is no user.
     */
    private checkPermission = async (req: express.Request): Promise<void> => {
        if (
            !(await this.h5pEditor.permissionSystem.checkForGeneralAction(
                (req as IRequestWithUser).user,
                GeneralPermission.UpdateAndInstallLibraries
            ))
        ) {
            throw new H5pError(
                'library-administration-missing-permission',
                {},
                403
            );
        }
    };
}
