import ContentUserDataManager from '../src/ContentUserDataManager';
import { LaissezFairePermissionSystem } from '../src/implementation/LaissezFairePermissionSystem';
import MockContentUserDataStorage from './__mocks__/ContentUserDataStorage';
import User from './User';

const state = (
    subContentId: string,
    dataType: string,
    userState: string,
    preload = true
) => ({ subContentId, dataType, userState, preload });

async function integration(...rows: ReturnType<typeof state>[]) {
    const storage = MockContentUserDataStorage();
    storage.setMockData(rows);
    const manager = new ContentUserDataManager(
        storage,
        new LaissezFairePermissionSystem()
    );
    const preloaded = await manager.generateContentUserDataIntegration(
        'example',
        new User()
    );
    // Match the JSON round trip that precedes H5P.getUserData.
    return JSON.parse(JSON.stringify(preloaded));
}

describe('preloaded user data', () => {
    it('does not expose a nested answer as the parent state when the parent is not preloaded', async () => {
        const data = await integration(
            state('2', 'state', '"nested"'),
            state('0', 'state', '"parent"', false)
        );
        expect(data).toEqual([{}, {}, { state: '"nested"' }]);
        data[0].state = '"on demand"';
        expect(data[1]).toEqual({});
    });

    it('groups data types by subcontent without shifting later states', async () => {
        const data = await integration(
            state('1', 'state', '"child"'),
            state('0', 'state', 'RESET'),
            state('0', 'progress', '0')
        );
        expect(data).toEqual([
            { state: 'RESET', progress: '0' },
            { state: '"child"' }
        ]);
    });

    it('leaves non-index and very sparse IDs for on-demand reads', async () => {
        const data = await integration(
            state('00', 'state', '"other"'),
            state('chapter', 'state', '"named"'),
            state('100000', 'state', '"remote"'),
            state('0', 'state', '"root"')
        );
        expect(data).toEqual([{ state: '"root"' }]);
    });
});
