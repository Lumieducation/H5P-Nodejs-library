import { Logger } from '@lumieducation/h5p-server';
import MongoContentUserDataStorage from '../src/MongoContentUserDataStorage';

describe('Mongo user state diagnostics', () => {
    afterEach(() => vi.restoreAllMocks());

    it('passes identifiers to the lookup without logging them', async () => {
        const query = {
            contentId: 'synthetic-content',
            dataType: 'state',
            subContentId: '0',
            userId: 'synthetic-learner',
            contextId: 'synthetic-attempt'
        };
        const row = {
            ...query,
            userState: 'synthetic-answer',
            invalidate: false,
            preload: true
        };
        const findOne = vi
            .fn()
            .mockResolvedValueOnce(row)
            .mockResolvedValueOnce(null);
        const storage = new MongoContentUserDataStorage(
            { findOne } as unknown as ConstructorParameters<
                typeof MongoContentUserDataStorage
            >[0],
            null
        );
        const debug = vi
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => {});
        const read = () =>
            storage.getContentUserData(
                query.contentId,
                query.dataType,
                query.subContentId,
                query.userId,
                query.contextId
            );

        await expect(read()).resolves.toEqual(row);
        await expect(read()).resolves.toBeNull();
        expect(findOne.mock.calls).toEqual([[query], [query]]);
        expect(debug).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(debug.mock.calls)).not.toContain('synthetic-');
    });
});
