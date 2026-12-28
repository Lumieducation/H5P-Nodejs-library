import AsyncLock from 'async-lock';
import path from 'path';
import { getAllFiles } from '../../helpers/getAllFiles';
import { readFile, rm, writeFile } from 'fs/promises';
import { existsSync, mkdirSync } from 'fs';

import {
    ContentId,
    IContentUserData,
    IContentUserDataStorage,
    IFinishedUserData,
    IUser
} from '../../types';
import H5pError from '../../helpers/H5pError';
import Logger from '../../helpers/Logger';
import { checkFilename, sanitizeFilename } from './filenameUtils';

const log = new Logger('FileContentUserDataStorage');

/**
 * Saves user data in JSON files on the disk. It creates one file per content
 * object. There's a separate file for user states and one for the finished data.
 * Each file contains a list of all states or finished data objects.
 * Mutations of the same file are serialized within this instance only.
 */
export default class FileContentUserDataStorage implements IContentUserDataStorage {
    constructor(protected directory: string) {
        if (!existsSync(directory)) {
            log.debug('Creating directory', directory);
            mkdirSync(directory, { recursive: true });
        }
    }

    private readonly fileLock = new AsyncLock();

    public async getContentUserData(
        contentId: ContentId,
        dataType: string,
        subContentId: string,
        userId: string,
        contextId?: string
    ): Promise<IContentUserData> {
        const file = this.getSafeUserDataFilePath(contentId);
        let dataList: IContentUserData[];
        try {
            dataList = JSON.parse(await readFile(file, 'utf-8'));
        } catch (error) {
            log.error(
                'getContentUserData',
                'Error reading file',
                file,
                'Error:',
                error
            );
            return null;
        }
        try {
            return (
                dataList.find(
                    (data) =>
                        data.dataType === dataType &&
                        data.subContentId === subContentId &&
                        data.userId === userId &&
                        data.contextId === contextId
                ) || null
            );
        } catch (error) {
            log.error(
                'getContentUserData',
                'Corrupt file',
                file,
                'Error:',
                error
            );
            return null;
        }
    }

    public async getContentUserDataByUser(
        user: IUser
    ): Promise<IContentUserData[]> {
        const files = await getAllFiles(this.directory);
        const result: IContentUserData[] = [];
        for (const file of files) {
            if (!file.endsWith('-userdata.json')) {
                continue;
            }
            let data: IContentUserData[];
            try {
                data = JSON.parse(await readFile(file, 'utf-8'));
            } catch (error) {
                log.error(
                    'getContentUserDataByUser',
                    'Error reading file',
                    file,
                    'Error:',
                    error,
                    'Data in the corrupt file is not part of the list'
                );
            }
            try {
                for (const entry of data) {
                    if (entry.userId === user.id) {
                        result.push(entry);
                    }
                }
            } catch (error) {
                log.error(
                    'getContentUserDataByUser',
                    'Error going through data in file',
                    file,
                    'Error:',
                    error
                );
            }
        }
        return result;
    }

    /**
     * Save a state without overwriting concurrent updates to the same file.
     * @throws H5pError if the existing file cannot be read as a JSON list.
     */
    public async createOrUpdateContentUserData(
        userData: IContentUserData
    ): Promise<void> {
        const filename = this.getSafeUserDataFilePath(userData.contentId);
        await this.withFileLock(filename, async () => {
            const oldData =
                await this.readForUpdate<IContentUserData>(filename);
            const newUserData = oldData.filter(
                (data) =>
                    data.contentId !== userData.contentId ||
                    data.dataType !== userData.dataType ||
                    data.subContentId !== userData.subContentId ||
                    data.userId !== userData.userId ||
                    data.contextId !== userData.contextId
            );

            newUserData.push(userData);
            try {
                await writeFile(filename, JSON.stringify(newUserData));
            } catch (error) {
                log.error(
                    'createOrUpdateContentUserData',
                    'Error while writing user data to file for contentId',
                    userData.contentId,
                    'Error:',
                    error
                );
            }
        });
    }

    /**
     * Remove invalidated states while preserving concurrent updates.
     * @throws H5pError if the existing file cannot be read as a JSON list.
     */
    public async deleteInvalidatedContentUserData(
        contentId: string
    ): Promise<void> {
        const filename = this.getSafeUserDataFilePath(contentId);
        await this.withFileLock(filename, async () => {
            const oldData =
                await this.readForUpdate<IContentUserData>(filename);
            const newUserData = oldData.filter(
                (data) => data.contentId !== contentId || !data.invalidate
            );

            try {
                await writeFile(filename, JSON.stringify(newUserData));
            } catch (error) {
                log.error(
                    'deleteInvalidatedContentUserData',
                    'Error while writing user data to file for contentId',
                    contentId,
                    'Error:',
                    error
                );
            }
        });
    }

    /**
     * Remove this user's records from each file in the directory.
     * @throws H5pError after the scan if any file could not be read.
     */
    public async deleteAllContentUserDataByUser(user: IUser): Promise<void> {
        await this.deleteByUser(user.id, '-userdata.json');
    }

    public async deleteAllContentUserDataByContentId(
        contentId: ContentId
    ): Promise<void> {
        const file = this.getSafeUserDataFilePath(contentId);
        await this.withFileLock(file, async () => {
            try {
                await rm(file, { recursive: true, force: true });
            } catch (error) {
                log.error(
                    'deleteAllContentUserDataByContentId',
                    'Could not delete file',
                    file,
                    'Error:',
                    error
                );
            }
        });
    }

    public async getContentUserDataByContentIdAndUser(
        contentId: ContentId,
        userId: string,
        contextId?: string
    ): Promise<IContentUserData[]> {
        const file = this.getSafeUserDataFilePath(contentId);
        let dataList: IContentUserData[];
        try {
            dataList = JSON.parse(await readFile(file, 'utf-8'));
        } catch (error) {
            log.error(
                'getContentUserDataByContentIdAndUser',
                'Error reading file',
                file,
                'Error:',
                error
            );
            return [];
        }

        try {
            return dataList.filter(
                (data) => data.userId === userId && data.contextId == contextId
            );
        } catch (error) {
            log.error(
                'getContentUserDataByContentIdAndUser',
                'Corrupt file',
                file
            );
            return [];
        }
    }

    /**
     * Save completion data without overwriting other users' scores.
     * @throws H5pError if the existing file cannot be read as a JSON list.
     */
    public async createOrUpdateFinishedData(
        finishedData: IFinishedUserData
    ): Promise<void> {
        const filename = this.getSafeFinishedFilePath(finishedData.contentId);
        await this.withFileLock(filename, async () => {
            const oldData =
                await this.readForUpdate<IFinishedUserData>(filename);
            const newData = oldData.filter(
                (data) => data.userId !== finishedData.userId
            );

            newData.push(finishedData);

            try {
                await writeFile(filename, JSON.stringify(newData));
            } catch (error) {
                log.error(
                    'createOrUpdateFinishedData',
                    'Error while writing finished data to file for contentId',
                    finishedData.contentId,
                    'Error:',
                    error
                );
            }
        });
    }

    public async getFinishedDataByContentId(
        contentId: string
    ): Promise<IFinishedUserData[]> {
        const file = this.getSafeFinishedFilePath(contentId);
        let finishedList: IFinishedUserData[];
        try {
            finishedList = JSON.parse(await readFile(file, 'utf-8'));
        } catch (error) {
            log.error(
                'getFinishedDataByContentId',
                'Error reading file',
                file,
                'Error:',
                error
            );
            return undefined;
        }

        if (Array.isArray(finishedList)) {
            return finishedList;
        } else {
            log.error('getFinishedDataByContentId', 'Corrupt file', file);
            return [];
        }
    }

    public async getFinishedDataByUser(
        user: IUser
    ): Promise<IFinishedUserData[]> {
        const files = await getAllFiles(this.directory);
        const result: IFinishedUserData[] = [];
        for (const file of files) {
            if (!file.endsWith('-finished.json')) {
                continue;
            }
            let data: IFinishedUserData[];
            try {
                data = JSON.parse(await readFile(file, 'utf-8'));
            } catch (error) {
                log.error(
                    'getFinishedDataByUser',
                    'Error reading file',
                    file,
                    'Error:',
                    error,
                    'Data in the corrupt file is not part of the list'
                );
            }
            try {
                for (const entry of data) {
                    if (entry.userId === user.id) {
                        result.push(entry);
                    }
                }
            } catch (error) {
                log.error(
                    'getFinishedDataByUser',
                    'Error going through data in file',
                    file,
                    'Error:',
                    error
                );
            }
        }
        return result;
    }

    public async deleteFinishedDataByContentId(
        contentId: string
    ): Promise<void> {
        const file = this.getSafeFinishedFilePath(contentId);
        await this.withFileLock(file, async () => {
            try {
                await rm(file, { recursive: true, force: true });
            } catch (error) {
                log.error(
                    'deleteFinishedDataByContentId',
                    'Could not delete file',
                    file,
                    'Error:',
                    error
                );
            }
        });
    }

    /**
     * Remove this user's records from each file in the directory.
     * @throws H5pError after the scan if any file could not be read.
     */
    public async deleteFinishedDataByUser(user: IUser): Promise<void> {
        await this.deleteByUser(user.id, '-finished.json');
    }

    private async withFileLock(
        file: string,
        update: () => Promise<void>
    ): Promise<void> {
        try {
            await this.fileLock.acquire(path.resolve(file), update);
        } catch (error) {
            if (error instanceof H5pError) {
                throw error;
            }
            // The queue includes its key (the file path) in overflow errors.
            throw new H5pError(
                'storage-file-implementations:error-updating-user-data'
            );
        }
    }

    private async readForUpdate<T>(file: string): Promise<T[]> {
        try {
            const data: unknown = JSON.parse(await readFile(file, 'utf8'));
            if (Array.isArray(data)) {
                return data;
            }
        } catch (error) {
            if (error?.code === 'ENOENT') {
                return [];
            }
        }
        // Neither the path nor JSON parser input belongs in the response.
        throw new H5pError(
            'storage-file-implementations:error-reading-user-data'
        );
    }

    private async deleteByUser(userId: string, suffix: string): Promise<void> {
        const files = await getAllFiles(this.directory);
        let failure: unknown;
        for (const file of files) {
            if (!file.endsWith(suffix)) {
                continue;
            }
            try {
                // Scan one file at a time to bound file descriptors.
                // eslint-disable-next-line no-await-in-loop
                await this.withFileLock(file, async () => {
                    const records = await this.readForUpdate<
                        IContentUserData | IFinishedUserData
                    >(file);
                    const remaining = records.filter(
                        (data) => data.userId !== userId
                    );
                    if (remaining.length !== records.length) {
                        try {
                            await writeFile(file, JSON.stringify(remaining));
                        } catch (error) {
                            log.error('Failed to write user data', error?.code);
                        }
                    }
                });
            } catch (error) {
                // Continue erasing the other files before reporting failure.
                failure = error;
            }
        }
        if (failure) {
            throw failure;
        }
    }

    private getSafeUserDataFilePath(contentId: string): string {
        checkFilename(contentId);
        return path.join(
            this.directory,
            sanitizeFilename(
                `${contentId}-userdata.json`,
                80,
                /[^A-Za-z0-9\-._]/g
            )
        );
    }

    private getSafeFinishedFilePath(contentId: string): string {
        checkFilename(contentId);
        return path.join(
            this.directory,
            sanitizeFilename(
                `${contentId}-finished.json`,
                80,
                /[^A-Za-z0-9\-._]/g
            )
        );
    }
}
