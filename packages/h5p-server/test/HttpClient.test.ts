import { once } from 'node:events';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';

import getClient from '../src/helpers/HttpClient';
import H5PConfig from '../src/implementation/H5PConfig';

describe('Hub proxy routing', () => {
    const host = '127.0.0.1';
    const servers: Server[] = [];
    let hub: string;
    let proxy: { host: string; port: number };
    let connections: string[];

    async function listen(name: string) {
        const server = createServer((_req, res) => res.end(name));
        servers.push(server);
        server.on('connect', (_req, socket) => {
            connections.push(name);
            socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        });
        server.listen(0, host);
        await once(server, 'listening');
        return { host, port: (server.address() as AddressInfo).port };
    }

    beforeEach(async () => {
        for (const key of [
            'HTTP_PROXY',
            'HTTPS_PROXY',
            'ALL_PROXY',
            'NO_PROXY'
        ]) {
            vi.stubEnv(key, undefined);
            vi.stubEnv(key.toLowerCase(), undefined);
        }
        connections = [];
        const origin = await listen('hub');
        hub = `http://${host}:${origin.port}`;
        proxy = await listen('proxy');
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await Promise.all(
            servers.splice(0).map((server) => {
                server.close();
                server.closeAllConnections();
                return once(server, 'close');
            })
        );
    });

    it('preserves direct HTTP with the legacy HTTPS agent', async () => {
        const config = new H5PConfig();
        config.proxy = proxy;
        expect((await getClient(config).get(hub)).data).toBe('hub');
    });

    it('uses an explicit proxy for both schemes even with NO_PROXY', async () => {
        vi.stubEnv('NO_PROXY', '*');
        const config = new H5PConfig(undefined, {
            proxyMode: 'perRequest',
            proxy
        });
        const client = getClient(config);
        expect((await client.get(hub)).data).toBe('proxy');
        await expect(
            client.get(hub.replace('http:', 'https:'))
        ).rejects.toThrow();
        expect(connections).toEqual(['proxy']);
    });

    it('selects HTTP_PROXY even when HTTPS_PROXY is set', async () => {
        vi.stubEnv('HTTP_PROXY', `http://${host}:${proxy.port}`);
        vi.stubEnv('HTTPS_PROXY', hub);
        const config = new H5PConfig();
        config.proxyMode = 'perRequest';
        const client = getClient(config);
        expect((await client.get(hub)).data).toBe('proxy');
        await expect(
            client.get(hub.replace('http:', 'https:'))
        ).rejects.toThrow();
        expect(connections).toEqual(['hub']);
    });

    it('checks NO_PROXY again when an HTTP request redirects', async () => {
        const origin = servers[0];
        const redirect = await listen('redirect');
        const start = `http://${host}:${redirect.port}`;
        servers[1].removeAllListeners('request');
        servers[1].on('request', (_req, res) => {
            res.writeHead(302, { Location: hub }).end();
        });
        const reached = vi.fn();
        origin.on('request', reached);
        vi.stubEnv('NO_PROXY', new URL(hub).host);
        vi.stubEnv('HTTP_PROXY', `http://${host}:${proxy.port}`);
        vi.stubEnv('HTTPS_PROXY', hub);
        const config = new H5PConfig(undefined, { proxyMode: 'perRequest' });
        expect((await getClient(config).get(start)).data).toBe('hub');
        expect(reached).toHaveBeenCalledTimes(1);
    });

    it('honors NO_PROXY on HTTPS without sending a CONNECT to the proxy', async () => {
        const target = servers[0];
        const direct = vi.fn();
        // Stop the TLS handshake locally. Only the first hop matters here.
        target.on('connection', (socket) => {
            direct();
            socket.destroy();
        });
        vi.stubEnv('HTTPS_PROXY', `http://${host}:${proxy.port}`);
        vi.stubEnv('NO_PROXY', host);
        const config = new H5PConfig(undefined, { proxyMode: 'perRequest' });
        await expect(
            getClient(config).get(hub.replace('http:', 'https:'))
        ).rejects.toThrow();
        expect(direct).toHaveBeenCalledTimes(1);
        expect(connections).toEqual([]);
    });

    it.each(['legacy', 'perRequest'] as const)(
        'identifies a missing proxy port in %s mode',
        (mode) => {
            const config = new H5PConfig();
            config.proxyMode = mode;
            config.proxy = { host, port: undefined };
            expect(() => getClient(config)).toThrow('proxy.port');
        }
    );

    it('identifies an invalid HTTPS_PROXY without including its value', () => {
        vi.stubEnv('HTTPS_PROXY', 'invalid proxy');
        expect(() => getClient(new H5PConfig())).toThrow(
            /^Invalid HTTPS_PROXY$/
        );
    });

    it.each(['HTTP_PROXY', 'http_proxy', 'ALL_PROXY'])(
        'identifies an invalid %s only when selected',
        async (key) => {
            const client = getClient(
                new H5PConfig(undefined, { proxyMode: 'perRequest' })
            );
            vi.stubEnv(key, 'http://invalid proxy');
            vi.stubEnv('NO_PROXY', host);
            expect((await client.get(hub)).data).toBe('hub');

            vi.stubEnv('NO_PROXY', undefined);
            await expect(client.get(hub)).rejects.toEqual(
                new TypeError(`Invalid ${key}`)
            );
        }
    );

    it('does not include the invalid proxy URL in redirect errors', async () => {
        servers[0].removeAllListeners('request');
        servers[0].on('request', (_req, res) => {
            res.writeHead(302, {
                Location: hub.replace('http:', 'https:')
            }).end();
        });
        vi.stubEnv('HTTPS_PROXY', 'invalid proxy');
        const client = getClient(
            new H5PConfig(undefined, { proxyMode: 'perRequest' })
        );
        await expect(client.get(hub)).rejects.toEqual(
            new TypeError('Invalid HTTPS_PROXY')
        );
    });

    it('names all matching settings without retaining the URL error', async () => {
        vi.stubEnv('HTTP_PROXY', 'http://invalid proxy');
        vi.stubEnv('HTTPS_PROXY', 'http://invalid proxy');
        const client = getClient(
            new H5PConfig(undefined, { proxyMode: 'perRequest' })
        );
        const request = client.get(hub);
        await expect(request).rejects.toEqual(
            new TypeError('Invalid HTTP_PROXY or HTTPS_PROXY')
        );
        await expect(request).rejects.not.toHaveProperty('input');
        await expect(request).rejects.not.toHaveProperty('cause');
    });

    it('does not relabel an invalid destination as a proxy error', async () => {
        vi.stubEnv('HTTP_PROXY', 'http://invalid proxy');
        const client = getClient(
            new H5PConfig(undefined, { proxyMode: 'perRequest' })
        );
        await expect(client.get('invalid destination')).rejects.toMatchObject({
            code: 'ERR_INVALID_URL'
        });
    });
});
