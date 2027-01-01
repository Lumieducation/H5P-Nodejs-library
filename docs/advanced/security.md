---
title: Security
group: Documents
category: Advice
---

# Security

## Restricting library installation

The concept of H5P that H5P packages don't just include the author's content,
but all the required libraries that are needed to display the content creates
some inherent risks. As the libraries in a H5P package include JavaScript, CSS
and SVG files, which are run in the user's browser, H5P basically deliberately
allows Cross-Site-Scripting to some users.

You must make sure that only trustworthy administrators can install and update
H5P content types and libraries by setting up a restrictive [permission system](authorization.md)!

The permission `GeneralPermission.UpdateAndInstallLibraries` decides who can
install and update libraries and who can use the routes of
`libraryAdministrationExpressRouter` (listing, installing, restricting and
deleting libraries). The router passes `req.user` to your permission system, so
you must inject the user into the request before the router is called.

If you don't use the Express router, you have to check the permission yourself
before you call {@link @lumieducation/h5p-server!LibraryAdministration |
LibraryAdministration}. You must also always pass the user to {@link
@lumieducation/h5p-server!H5PEditor.uploadPackage | H5PEditor.uploadPackage}, as
the permission is not checked if you only install libraries without specifying a
user.

In addition, you must make sure that all H5P packages that are uploaded by
administrators only contain safe and trustworthy H5P libraries! Never upload H5P
packages that you got from third-party sites (without thoroughly checking their
contents). It's best to get them directly from the H5P Hub - or if your needed
content types aren't available there directly from the developer.

(Note that it can also mess up your H5P libraries, if user's upload forks of H5P
content types that use the same library names as the original content type. In
this case you can't update the original content type any more, as there are
already "newer" libraries (the fork) in your installation. This error is
difficult to track down. Most users don't know that H5P packages contain the
libraries and that they might inadvertently "infect" an installation by
uploading content packages. As an application developer and site administrator
you must make sure that this doesn't happen!)

A package can name a library directory after its machine name alone
(`H5P.Example`) or include its major and minor version (`H5P.Example-1.0`).
Use one form per library version. In a directory without a version, use the
exact relative paths from `preloadedJs` and `preloadedCss` in `library.json`,
including letter case. The installer still uses the version from `library.json`.

By default, a package in which a library declares a dependency on another
library that is neither shipped inside the package nor already installed is
refused at import time, rather than being installed and failing later in the
browser. (The separate check that the libraries listed in the content's own
`h5p.json` are available is always active.) See {@link
@lumieducation/h5p-server!IH5PConfig.validateLibraryDependencies |
IH5PConfig.validateLibraryDependencies} and [ADR
0001](../development/decisions/0001-library-dependency-validation.md) for the
reasoning. You can turn the dependency check off, but only if you have another way of ensuring dependencies
are satisfied, e.g. because packages are only imported to be viewed or
exported rather than edited.

## File sanitization

### What do file sanitizers do?

File sanitizers remove unsafe content from files that users upload into a H5P
system. A file sanitizer takes a temporary file in the file system of the app
server and changes its contents so that it's safe. For example, it can remove
inline JavaScript code from SVG files. It is normal behavior for a sanitizer to
alter an uploaded file, because it might, for instance, parse the file contents
into a tree, transform that tree and then re-serialize the data structure. In
comparison, malware scanners (see next section), only check for malicious
contents and don't alter files.

File sanitizers are used for these user uploads:

- uploaded individual (media) files inside the H5P editor (e.g. images) (calls
  to {@link @lumieducation/h5p-server!H5PEditor.saveContentFile})
- the contents (= media files in `content` directory) of uploaded H5P packages
  (calls to {@link
  @lumieducation/h5p-server!ContentStorer.copyFromDirectoryToTemporary} or
  {@link @lumieducation/h5p-server!H5PEditor.uploadPackage})
- the contents (= media files in `content` directory) of H5P packages directly
  stored with {@link @lumieducation/h5p-server!ContentStorer.copyFromDirectoryToStorage}
  (deprecated method!)

Library files are not sanitized, as library files always contain JavaScript.
This means there's no need to filter them, as libraries are a potential security
risk by design. You must make sure to restrict library installation and only use
libraries from trusted sources to counter this risk!

### How to use file sanitizers

You can add file sanitizers to your H5P Editor setup, by initializing the H5P
Editor like this:

```ts
const h5pEditor = new H5PEditor(
    // ... regular configuration ...
    // Add the sanitizers to the options parameter
    {
        fileSanitizers: [sanitizer1, sanitizer2]
    }
);
```

The sanitizers must implement the interface {@link
@lumieducation/h5p-server!IFileSanitizer}:

```ts
interface IFileSanitizer {
    /** The name of the scanner, e.g. SVG Sanitizer. Used in debug output */
    readonly name: string;

    /** Sanitizes the file at the given path. The original file is expected
     * to be replaced by the sanitized file, so there is no new path to the
     * sanitized file. */
    sanitize(file: string): Promise<FileSanitizerResult>;

    /**
     * Optional: sanitizes an in-memory buffer without requiring it to be
     * written to disk first. Implementations are expected to replace
     * `file.data` with the sanitized buffer. Implementations that don't
     * support buffer sanitization can omit this method; callers fall back
     * to writing the buffer to a temporary file and calling `sanitize`
     * instead.
     */
    sanitizeBuffer?(file: H5PFileBuffer): Promise<FileSanitizerResult>;
}

enum FileSanitizerResult {
    Sanitized,
    NotSanitized,
    Ignored
}
```

Note: Sanitization works transparently for uploaded content files that you
pass to {@link @lumieducation/h5p-server!H5PEditor.saveContentFile} using the
{@link @lumieducation/h5p-server!H5PFile} shape, regardless of whether they
are backed by temporary files on disk (`tempFilePath`) or in-memory buffers
(`data`). If a sanitizer doesn't implement `sanitizeBuffer`, buffer-based
uploads are automatically written to a temporary file before being passed to
`sanitize`, so all sanitizers support both upload modes without extra work.

### Existing file sanitizers

There's an SVG sanitizer that removes unsafe parts of SVGs in {@link
"@lumieducation/h5p-svg-sanitizer"}.

When SVG uploads are enabled, an `.svg` file may begin with a UTF-8 byte-order
mark, with or without an XML declaration. The server checks the SVG root element
without removing the mark from the upload. You still need a sanitizer to remove
unsafe content.

The examples in `packages/h5p-examples` and `packages/h5p-rest-example-server`
already use this sanitizer.

You can write you own implementations of the interface to sanitize other file
types.

### Using multiple sanitizers

It is possible to use more than one sanitizer. The sanitizers are called in
sequence, meaning that the sanitizers are called one after the other. The most
typical use case for this is to have sanitizers for different file types.

### Other uses of the interface

It is possible to use the sanitizer for other use cases, like reducing the
resolution of images to reduce their file size.

## Malware scanning

### What does malware scanning do?

Malware scanners check uploaded user files for malicious contents ("viruses",
scams etc.). They return a scan result and the H5P core library immediately
removes uploaded files from temporary storage and returns an error to the user
if the scan was not positive.

Malware scanners are used for these user uploads:

- uploaded individual (media) files inside the H5P editor (e.g. images) (calls
  to {@link @lumieducation/h5p-server!H5PEditor.saveContentFile})
- the contents (= media files in `content` directory) of uploaded H5P packages
  (calls to {@link
  @lumieducation/h5p-server!ContentStorer.copyFromDirectoryToTemporary} or
  {@link @lumieducation/h5p-server!H5PEditor.uploadPackage})
- the contents (= media files in `content` directory) of H5P packages directly
  stored with {@link
  @lumieducation/h5p-server!ContentStorer.copyFromDirectoryToStorage}
  (deprecated method!)

Library files are not scanned, as library files always contain JavaScript. This
means there's no need to filter them, as libraries are a potential security risk
by design. You must make sure to restrict library installation and only use
libraries from trusted sources to counter this risk!

### How to use malware scanners

You can add malware scanners to your H5P Editor setup, by initializing the H5P
Editor like this:

```ts
const h5pEditor = new H5PEditor(
    // ... regular configuration ...
    // Add the sanitizers to the options parameter
    {
        malwareScanners: [scanner1, scanner2]
    }
);
```

The sanitizers must implement the interface {@link
@lumieducation/h5p-server!IFileMalwareScanner}:

```ts
interface IFileMalwareScanner {
    /** The name of the scanner, e.g. ClamAV */
    readonly name: string;

    /** Scans a file at the given path for malware and returns whether it
     * contains malware. */
    scan(
        file: string
    ): Promise<{ result: MalwareScanResult; viruses?: string }>;

    /**
     * Optional: scans an in-memory buffer for malware without requiring it
     * to be written to disk first. Implementations that don't support
     * buffer scanning can omit this method; callers fall back to writing
     * the buffer to a temporary file and calling `scan` instead.
     */
    scanBuffer?(
        file: H5PFileBuffer
    ): Promise<{ result: MalwareScanResult; viruses?: string }>;
}

enum MalwareScanResult {
    MalwareFound,
    Clean,
    NotScanned
}
```

Note: Malware scanning works transparently for uploaded content files that
you pass to {@link @lumieducation/h5p-server!H5PEditor.saveContentFile},
regardless of whether they are backed by temporary files on disk
(`tempFilePath`) or in-memory buffers (`data`). If a scanner doesn't
implement `scanBuffer`, buffer-based uploads are automatically written to a
temporary file before being passed to `scan`, so all scanners support both
upload modes without extra work.

### Existing malware scanners

There's a example scanner using ClamAV in {@link
"@lumieducation/h5p-clamav-scanner"}.

The examples in `packages/h5p-examples` and `packages/h5p-rest-example-server`
can be configured to use it (see the package's docs for how to use it).

You can write you own implementations of the interface to use any other malware
scanner.

### Testing whether the malware scanners if correctly set up

There are test files in this repo that you can use to check whether your virus
scanner is set up correctly. These test files utilize [EICAR test
files](https://www.eicar.org/download-anti-malware-testfile/), which contain a
totally harmless special character sequency detected by virus scanner.

- [`test/data/validator/h5p-with-virus.h5p`](https://github.com/Lumieducation/H5P-Nodejs-library/blob/master/test/data/validator/h5p-with-virus.h5p):
  contains an [EICAR test
  file](https://www.eicar.org/download-anti-malware-testfile/) (as an image);
  upload this H5P package through the package upload functionality; you should see
  an error message explaining that the malware scanner has found something
- [`packages/h5p-clamav-scanner/test/eicar.png`](https://github.com/Lumieducation/H5P-Nodejs-library/blob/master/packages/h5p-clamav-scanner/test/eicar.png):
  is an [EICAR test
  file](https://www.eicar.org/download-anti-malware-testfile/); upload this
  image as a media file anywhere in the H5P editor; you should see an error
  message explaining that the malware scanner has found something

## CSRF

The H5P core library performs XHR calls with a session based on cookies, which
are vulnerable to cross site request forgery attacks, if you don't use CSRF
protection.

### CSRF tokens

You can add CSRF tokens to the URLs of XHR calls by enabling it in the {@link
@lumieducation/h5p-server!UrlGenerator}'s constructor:

```ts
const urlGenerator = new UrlGenerator(
    h5pConfig,
    {
        protectAjax: true,
        protectContentUserData: true,
        protectSetFinished: true,
        queryParamGenerator: (user: IUser) => ({
            name: 'query_parameter_name',
            value: 'a_generated_csrf_token'
        })
    }
);
```

All URLs of vulnerable endpoints will then contain the token, e.g.
`https://example.org/h5p/some_api_call?query_parameter_name=a_generated_csrf_token`.
While using tokens in URLs is not ideal, as the tokens will be leaked in logs,
proxies (if you don't use TLS) and potentially Referrer Headers, there is no
alternative as the H5P core doesn't support using headers.

You can must then use a CSRF protection middleware to check for the token and reject
calls that don't contain it. The REST example contains a demonstration how to
wire everything up when using CSRF tokens.

### More modern CSRF protection

You should consider using Cookie settings like `SameSite=Strict` and/or restrict
API access to trusted origins with CORS.
