import * as express from 'express';
import {
    AjaxSuccessResponse,
    ContentUserDataManager,
    H5pError,
    IH5PConfig,
    IPostContentUserData
} from '@lumieducation/h5p-server';

import { IRequestWithUser } from '../expressTypes';

interface IPostContentUserDataRequest
    extends IPostContentUserData, IRequestWithUser {}

// Form parsers return strings. Only convert complete decimal values, never
// coerce an empty field, an array of repeated fields or a boolean to a score.
function completionNumber(value: unknown): number | undefined {
    if (value === undefined) return undefined;
    const parsed =
        typeof value === 'string' &&
        /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)
            ? Number(value)
            : value;
    if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
        throw new H5pError('malformed-request', {}, 400);
    }
    return parsed;
}

export default class FinishedDataController {
    constructor(
        protected contentUserDataManager: ContentUserDataManager,
        protected config: IH5PConfig,
        private readonly parseFinishedDataNumbers = false
    ) {}

    /**
     * Saves the setFinished state for a given user
     */
    public postSetFinished = async (
        req: IPostContentUserDataRequest,
        res: express.Response
    ): Promise<void> => {
        if (!this.config.setFinishedEnabled) {
            res.status(403).end();
            return;
        }

        const { user, body } = req;
        if (typeof body?.contentId !== 'string' || !body.contentId.trim()) {
            throw new H5pError('malformed-request', {}, 400);
        }

        const { contentId, score, maxScore, opened, finished, time } = body;

        const readNumber = this.parseFinishedDataNumbers
            ? completionNumber
            : (value: number) => value;
        await this.contentUserDataManager.setFinished(
            contentId,
            readNumber(score),
            readNumber(maxScore),
            readNumber(opened),
            readNumber(finished),
            readNumber(time),
            user
        );

        res.status(200).json(new AjaxSuccessResponse(undefined));
    };
}
