---
title: Forward proxy support
group: Documents
category: Features
---

# Forward proxy support

{@link "@lumieducation/h5p-server"} has to make outgoing HTTPS requests to
contact the H5P Hub. If your network requires the use of a forward proxy to
reach the Internet, you must configure the used classes to use it for the HTTPS
requests.

## Default HTTPS routing

There are two ways of enabling the proxy:

1. Set the `proxy` property in {@link @lumieducation/h5p-server!IH5PConfig} like
   this:

    ```json
    {
        "proxy": {
            "host": "10.1.2.3",
            "port": 8080,
            "protocol": "https"
        }
    }
    ```

2. Set the HTTPS_PROXY environment variable like this:

    `HTTPS_PROXY=http://10.1.2.3:8080`
    or
    `HTTPS_PROXY=https://10.1.2.3:8080`

    (depending on whether your proxy can be accessed with https).

With either setting, the default HTTPS agent handles HTTPS requests only.
HTTP requests go directly to the destination and the agent ignores `NO_PROXY`.
Without either setting, Axios handles environment proxies as usual.

## Per-request routing

If you also use an HTTP mirror or need environment exclusions, set
`proxyMode` to `'perRequest'` when creating the configuration. For example,

```ts
const config = new H5PConfig(undefined, { proxyMode: 'perRequest' });
```

With no explicit `proxy`, Axios selects `HTTP_PROXY` or `HTTPS_PROXY` for
the destination protocol and honors `NO_PROXY`, including on redirects.
For example, setting `NO_PROXY=mirror.example.org` sends requests to that
host directly. Use full proxy URLs including their scheme.

An explicit `config.proxy` takes precedence over environment settings,
including `NO_PROXY`, and applies to both HTTP and HTTPS destinations.
Supply the proxy host and numeric port. The optional protocol defaults to
`http` and describes the connection to the proxy. Configure `proxyMode`
in the application before creating Hub clients. It is a runtime option and
is not saved to the settings store.
