import ContentUserDataManager from '../src/ContentUserDataManager';
import Logger from '../src/helpers/Logger';
import { LaissezFairePermissionSystem } from '../src/implementation/LaissezFairePermissionSystem';
import MockContentUserDataStorage from './__mocks__/ContentUserDataStorage';
import User from './User';

describe('user state diagnostics', () => {
    afterEach(() => vi.restoreAllMocks());

    it('keeps operation labels without identifying the learner, attempt or content', async () => {
        const storage = MockContentUserDataStorage();
        const manager = new ContentUserDataManager(
            storage,
            new LaissezFairePermissionSystem()
        );
        const user = { ...new User(), id: 'synthetic-actor' };
        const owner = 'synthetic-learner';
        const content = 'synthetic-content';
        const context = 'synthetic-attempt';
        const dataType = 'synthetic-data';
        const sub = 'synthetic-sub';
        const debug = vi
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => {});
        const error = vi
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => {});

        await manager.getContentUserData(
            content,
            dataType,
            sub,
            user,
            context,
            owner
        );
        await manager.generateContentUserDataIntegration(
            content,
            user,
            context,
            owner
        );
        await manager.createOrUpdateContentUserData(
            content,
            dataType,
            sub,
            'synthetic-answer',
            true,
            true,
            user,
            context,
            owner
        );
        await manager.setFinished(content, 0, 1, 0, 1, 1, user);
        await manager.deleteInvalidatedContentUserDataByContentId(content);
        await manager.deleteAllContentUserDataByContentId(content, user);
        await manager.deleteAllContentUserDataByUser(owner, user);
        await expect(
            manager.createOrUpdateContentUserData(
                content,
                dataType,
                sub,
                '',
                1 as unknown as boolean,
                true,
                user
            )
        ).rejects.toThrow('invalid arguments');

        expect(storage.getContentUserData).toHaveBeenCalledWith(
            content,
            dataType,
            sub,
            owner,
            context
        );
        expect(storage.createOrUpdateFinishedData).toHaveBeenCalledWith(
            expect.objectContaining({ contentId: content, userId: user.id })
        );
        expect(new Set(debug.mock.calls.map(([message]) => message)).size).toBe(
            7
        );
        expect(error).toHaveBeenCalledOnce();
        expect(
            JSON.stringify([debug.mock.calls, error.mock.calls])
        ).not.toContain('synthetic-');
    });
});
