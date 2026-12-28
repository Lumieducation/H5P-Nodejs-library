# @lumieducation/h5p-html-exporter

The H5P HTML exporter is a component meant to be used in a server running
[@lumieducation/h5p-server](https://www.npmjs.com/package/@lumieducation/h5p-server).
It creates self-contained and minified HTML bundles that can be used to
distribute H5P content without a H5P compatible online system.

## Stylesheet resources

The exporter resolves relative asset URLs from the stylesheet that uses them.
If a URL points outside the library, the exporter leaves it unchanged and logs a
warning without reading the file. The exported page may need that resource at
the original URL. A relative `@import` that leaves the library still stops the
export.

## Resource warnings

If an unexpected read error prevents embedding a resource, the exporter logs
its one-based position in the content scanner results or among the local
resources attempted for that stylesheet. Content warnings refer to the main
library. Stylesheet warnings refer to the library that owns the stylesheet.
Conventional `H5P` and `H5PEditor` library names include their major and minor
version. Other names are omitted. Missing resources remain silent.

## Support

This work obtained financial support for development from the German
BMBF-sponsored research project "CARO - Care Reflection Online" (FKN:
01PD15012).

Read more about them at the following websites:

* CARO - [https://blogs.uni-bremen.de/caroprojekt/](https://blogs.uni-bremen.de/caroprojekt/)
* University of Bremen - [https://www.uni-bremen.de/en.html](https://www.uni-bremen.de/en.html)
* BMBF - [https://www.bmbf.de/en/index.html](https://www.bmbf.de/en/index.html)
