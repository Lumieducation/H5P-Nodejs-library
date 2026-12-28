import axios, { AxiosInstance } from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { IH5PConfig } from '../types';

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
        return axios.create({
            proxy: proxy
                ? {
                      host: proxy.host,
                      port: proxy.port,
                      protocol: proxy.protocol ?? 'http'
                  }
                : undefined
        });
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
