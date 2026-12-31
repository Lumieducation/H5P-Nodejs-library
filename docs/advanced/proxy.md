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

    Use `"https"` only if the connection to the proxy itself uses TLS.
    For an HTTP proxy, omit `protocol` or set it to `"http"`, even when the
    destination uses HTTPS.

    In the default mode, set `config.proxy` directly or load it from storage.
    For backwards compatibility, passing `proxy` in the constructor defaults
    alone has no effect in this mode.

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
`proxyMode` to `'perRequest'` before creating Hub clients. For example,

```ts
const config = new H5PConfig(undefined, { proxyMode: 'perRequest' });
```

You can also set `"proxyMode": "perRequest"` in the settings store.
`H5PConfig.load()` and `H5PConfig.save()` read and write both `proxyMode` and
`proxy`. In this mode a stored proxy takes precedence over a proxy supplied
in the constructor defaults. Set `proxyMode` to `'legacy'` to switch back.

With no explicit `proxy`, Axios selects `HTTP_PROXY` or `HTTPS_PROXY` for
the destination protocol and honors `NO_PROXY`, including on redirects.
For example, setting `NO_PROXY=mirror.example.org` sends requests to that
host directly. Use full proxy URLs including their scheme. If Axios cannot
parse a selected proxy URL, the request error names the environment variable
without displaying its value.

An explicit `config.proxy` takes precedence over environment settings,
including `NO_PROXY`, and applies to both HTTP and HTTPS destinations.
Supply the proxy host and numeric port. The optional protocol defaults to
`http` and describes the connection to the proxy.
