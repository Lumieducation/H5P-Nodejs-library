import H5PConfig from '../src/implementation/H5PConfig';
import InMemoryStorage from '../src/implementation/InMemoryStorage';

describe('loading configuration data from storage', () => {
    it("doesn't overwrite defaults if storage is empty", async () => {
        const storage = new InMemoryStorage();
        const config = new H5PConfig(storage);

        await config.load();
        expect(config.siteType).toBe('local');
    });

    it('loads previously stored settings', async () => {
        const storage = new InMemoryStorage();
        await storage.save('siteType', 'test');

        const config = new H5PConfig(storage);

        await config.load();
        expect(config.siteType).toBe('test');
    });

    it('persists the routing mode alongside the proxy', async () => {
        const storage = new InMemoryStorage();
        const proxy = { host: 'proxy.example.org', port: 8080 };
        const config = new H5PConfig(storage, {
            proxyMode: 'perRequest',
            proxy
        });
        await config.load();
        await config.save();

        const restored = await new H5PConfig(storage).load();
        expect(restored.proxyMode).toBe('perRequest');
        expect(restored.proxy).toEqual(proxy);

        restored.proxyMode = 'legacy';
        await restored.save();
        await config.load();
        expect(config.proxyMode).toBe('legacy');
    });

    it('keeps proxy defaults inactive unless per-request routing is enabled', async () => {
        const storage = new InMemoryStorage();
        const proxy = { host: 'proxy.example.org', port: 8080 };
        const config = new H5PConfig(storage, { proxy });
        await config.load();
        expect(config.proxy).toBeUndefined();

        await storage.save('proxyMode', 'perRequest');
        await config.load();
        expect(config.proxy).toEqual(proxy);

        const stored = { ...proxy, port: 8888 };
        await storage.save('proxy', stored);
        await config.load();
        expect(config.proxy).toEqual(stored);
    });

    it('saves changed settings', async () => {
        const storage = new InMemoryStorage();
        const config = new H5PConfig(storage);

        config.siteType = 'network';
        await config.save();
        expect(await storage.load('siteType')).toBe('network');

        const config2 = new H5PConfig(storage);
        await config2.load();
        expect(config2.siteType).toBe('network');
    });
});
