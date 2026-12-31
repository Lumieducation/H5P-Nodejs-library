import axios, { AxiosInstance } from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { IH5PConfig } from '../types';

interface IProxyError {
    code?: string;
    input?: string;
    cause?: IProxyError;
}

// Axios selects the proxy at request time. A failed redirect can wrap Node's
// URL error in both a redirect error and an Axios error.
const rejectProxyError = (error: IProxyError): never => {
    const invalid = [error, error?.cause, error?.cause?.cause].find(
        (failure) => failure?.code === 'ERR_INVALID_URL'
    );
    if (invalid?.input) {
        const settings = [
            'http_proxy',
            'HTTP_PROXY',
            'https_proxy',
            'HTTPS_PROXY',
            'all_proxy',
            'ALL_PROXY'
        ].filter((name) => {
            const value = process.env[name];
            // Axios supplies the destination scheme if the proxy has none.
            return (
                value &&
                (invalid.input === value ||
                    invalid.input === `http://${value}` ||
                    invalid.input === `https://${value}`)
            );
        });
        if (settings.length) {
            // The same URL may appear in multiple settings. Do not propagate
            // the original error because its input can include credentials.
            throw new TypeError(`Invalid ${settings.join(' or ')}`);
        }
    }
    throw error;
};

/**
 * Creates the Hub client using the configured forward proxy or environment.
 * @throws TypeError if the proxy port is missing or the legacy agent cannot
 * parse HTTPS_PROXY.
 * @param config the H5P config object
 * @returns the AxiosInstance
 */
const getClient = (config: IH5PConfig): AxiosInstance => {
    const { proxy } = config;
    if (proxy && proxy.port == null) {
        throw new TypeError('Missing proxy.port');
    }

    if (config.proxyMode === 'perRequest') {
        // Leave environment selection to the adapter on each request and
        // redirect. A configured proxy applies to every destination.
        const client = axios.create({
            proxy: proxy
                ? {
                      host: proxy.host,
                      port: proxy.port,
                      protocol: proxy.protocol ?? 'http'
                  }
                : undefined
        });
        if (!proxy) {
            client.interceptors.response.use(undefined, rejectProxyError);
        }
        return client;
    }

    let proxyAgent;
    if (proxy) {
        proxyAgent = new HttpsProxyAgent(
            `${proxy.protocol === 'https' ? 'https://' : 'http://'}${
                proxy.host
            }:${proxy.port.toString()}`
        );
    } else if (process.env.HTTPS_PROXY) {
        try {
            proxyAgent = new HttpsProxyAgent(process.env.HTTPS_PROXY);
        } catch {
            // URL parsing errors can include proxy credentials.
            throw new TypeError('Invalid HTTPS_PROXY');
        }
    }

    return axios.create({
        proxy: proxyAgent ? false : undefined,
        httpsAgent: proxyAgent
    });
};

export default getClient;
