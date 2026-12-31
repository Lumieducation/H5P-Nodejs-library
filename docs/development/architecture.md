---
title: Code architecture
group: Documents
category: Contributing
---

# Code architecture

This page shows how the packages in this repository depend on each other and how
`h5p-server` is structured internally. For an overview of how the library, your
server, your client and the H5P core interact at runtime, see
[Architecture](../usage/architecture.md).

## Packages

`h5p-server` contains the H5P logic and defines the interfaces that the plugin
packages implement. The colors match those in the runtime overview:

- **Yellow:** packages in this repository
- **Blue, thick border:** code that you write
- **Grey, dashed border:** external software, which you download or run but don't
  write

Solid arrows mean "uses or calls". Dashed arrows mean "implements the interface".
The plugins depend on `h5p-server`, never the reverse.

![Layered diagram of the packages, from the browser through your Node.js application and h5p-server to the plugins and external software](package-architecture.svg)

- Only `h5p-server` is always needed. You can use `h5p-webcomponents` without
  `h5p-react`, write your own HTTP endpoints instead of using `h5p-express`, and
  write your own implementation of every interface.
- The web components don't send load and save requests themselves. They run
  callbacks that your client provides.
- `h5p-webcomponents` and `h5p-react` only import types from `h5p-server`. No
  server code ends up in the browser.
- `h5p-server` also contacts the H5P Hub to list and download content types. This
  is not shown.
- The plugins don't depend on each other. `h5p-mongos3` implements
  `IContentStorage`, `ILibraryStorage`, `ITemporaryFileStorage` and
  `IContentUserDataStorage`.
- The private packages `h5p-examples`, `h5p-rest-example-server`,
  `h5p-rest-example-client` and `h5p-e2e` are not shown.

## Inside h5p-server

`h5p-server` has four layers. Calls go downwards or stay within a layer, but the
layering is not strict:

- Entry points also call managers directly, without a workflow in between.
  `H5PPlayer` and `LibraryAdministration` don't use workflows at all.
- `LibraryAdministration`, `H5PPlayer`, `PackageExporter` and the internal
  `DependencyGetter` also call storage interfaces directly, past the managers'
  methods.
- `h5p-express` calls `ContentUserDataManager` and `ContentTypeCache` directly,
  without an entry point.

The colors have a different meaning here than above, as everything shown is part
of `h5p-server`:

- **Dark yellow, thick border:** entry points
- **Light yellow:** internal services
- **White, rounded:** interfaces. You pass in the implementations.

```mermaid
%%{init: {"theme": "neutral"}}%%
flowchart TB
    subgraph entry["1. Entry points"]
        direction TB
        ajax["<b>H5PAjaxEndpoint</b><br/>answers editor AJAX calls"]
        editor["<b>H5PEditor</b><br/>edit, save, upload"]
        player["<b>H5PPlayer</b><br/>render content"]
        admin["<b>LibraryAdministration</b><br/>manage libraries"]
    end

    subgraph workflows["2. Workflows and their checks"]
        direction TB
        typerepo["<b>ContentTypeInformationRepository</b><br/>lists and installs content types"]
        importer["<b>PackageImporter</b><br/>reads .h5p files"]
        storer["<b>ContentStorer</b><br/>saves content and its files"]
        exporter["<b>PackageExporter</b><br/>writes .h5p files"]
        validator["<b>PackageValidator</b><br/>checks .h5p files"]
        enforcer["<b>SemanticsEnforcer</b><br/>checks parameters"]
        scanner["<b>ContentFileScanner</b><br/>finds files in parameters"]
        typerepo ~~~ validator
        importer --> validator
        storer --> enforcer
        storer --> scanner
        exporter --> scanner
    end

    subgraph managers["3. Managers"]
        contentmanager["<b>ContentManager</b><br/>content"]
        userdata["<b>ContentUserDataManager</b><br/>user state"]
        librarymanager["<b>LibraryManager</b><br/>libraries"]
        tempmanager["<b>TemporaryFileManager</b><br/>unsaved uploads"]
        hub["<b>ContentTypeCache<br/>ContentHub</b><br/>H5P Hub data"]
    end

    subgraph interfaces["4. Interfaces"]
        contentstorage(["IContentStorage"])
        userdatastorage(["IContentUserDataStorage"])
        librarystorage(["ILibraryStorage"])
        lock(["ILockProvider"])
        tempstorage(["ITemporaryFileStorage"])
        kv(["IKeyValueStorage"])
    end

    entry --> workflows
    workflows --> managers
    entry -->|"directly"| managers

    contentmanager ==> contentstorage
    userdata ==> userdatastorage
    librarymanager ==> librarystorage
    librarymanager --> lock
    tempmanager ==> tempstorage
    hub --> kv

    classDef entry fill:#fcd34d,stroke:#b45309,stroke-width:3px,color:#111827
    classDef internal fill:#fef3c7,stroke:#b45309,color:#111827
    classDef injected fill:#ffffff,stroke:#1d4ed8,stroke-width:2px,color:#111827
    class ajax,editor,player,admin entry
    class typerepo,importer,storer,exporter,validator,enforcer,scanner,contentmanager,userdata,librarymanager,tempmanager,hub internal
    class contentstorage,userdatastorage,librarystorage,lock,tempstorage,kv injected
```

- **Thick arrows** show the 1:1 pairs: each of the four storage interfaces has
  one manager that is responsible for it.
- `LibraryManager` additionally uses `ILockProvider` while it installs
  libraries. `ContentTypeCache` and `ContentHub` share one `IKeyValueStorage`.
- Some calls within a layer are not drawn: `H5PAjaxEndpoint` uses `H5PEditor`,
  `ContentTypeInformationRepository` uses `PackageImporter`, and
  `PackageImporter` uses `ContentStorer`.
- `ContentManager` also uses `ContentUserDataManager`, for example to delete the
  user state together with the content.
- `IPermissionSystem`, `IFileSanitizer` and `IFileMalwareScanner` are not in the
  diagram, because they don't belong to a single manager.

What happens in common operations ("→" means "calls"):

- **Play content:** `H5PPlayer` calls
    1. `ContentManager` for the parameters and metadata,
    2. `ILibraryStorage` directly for the libraries,
    3. `ContentUserDataManager` for the saved user state.
- **Upload an .h5p file in the editor:** `H5PAjaxEndpoint` → `H5PEditor` →
  `PackageImporter`, which calls
    1. `PackageValidator` to check the package,
    2. `LibraryManager` to install libraries, if the user may do so,
    3. `ContentStorer` → `TemporaryFileManager` to store the files temporarily. The
       content only becomes permanent when the user saves it.
- **Save in the editor:** `H5PEditor` → `ContentStorer`, which calls
    1. `SemanticsEnforcer` to check the parameters,
    2. `ContentFileScanner` to find the files used in them,
    3. `ContentManager` to save the content,
    4. `TemporaryFileManager` to get the uploaded files, which `ContentManager` then
       stores permanently.
- **Export an .h5p file:** `H5PEditor` → `PackageExporter`, which reads the
  content from `IContentStorage` directly, uses `ContentFileScanner` to shorten
  long filenames and gets the library files from `LibraryManager`.
- **Install a content type from the Hub:** `H5PEditor` →
  `ContentTypeInformationRepository`, which downloads the package and calls
  `PackageImporter`. This calls `PackageValidator` and then `LibraryManager`.
- **Save user state:** `h5p-express` → `ContentUserDataManager` →
  `IContentUserDataStorage`.

Good to know:

- When package validation fails, inspect the errors returned by
  `AggregateH5pError.getErrors()`. A child with error ID `unable-to-parse-package`
  has the client error ID `invalid-manifest-json` for a syntax error in
  `h5p.json` or `invalid-content-json` for one in `content/content.json`.
  A read failure can have the same error ID without either client code.
  Check the client code before advising the author to correct the JSON.
- `H5PEditor` and `H5PPlayer` each create the services they use in their
  constructor. `H5PPlayer` doesn't need an `H5PEditor`.
- `IPermissionSystem` is checked in several layers: in `H5PEditor`, the package
  and content type workflows and the content, user data and temporary file
  managers. If you don't pass one in, `LaissezFairePermissionSystem` allows
  everything.
- `LibraryAdministration` doesn't check permissions, so the caller must. The
  router in `h5p-express` does this. `h5p-html-exporter` doesn't check them
  either.
- `H5PEditor` runs the sanitizers and malware scanners when a single file is
  uploaded. `ContentStorer` runs them on the files of an uploaded package.
- `IH5PConfig`, `IUrlGenerator` and the translation function are also injected.

These implementations ship with `h5p-server`:

| Interface                               | Implementation in `h5p-server`                            |
| --------------------------------------- | --------------------------------------------------------- |
| `IContentStorage`                       | `FileContentStorage`                                      |
| `ILibraryStorage`                       | `FileLibraryStorage`, `CachedLibraryStorage` (a wrapper)  |
| `ITemporaryFileStorage`                 | `DirectoryTemporaryFileStorage`                           |
| `IContentUserDataStorage`               | `FileContentUserDataStorage`                              |
| `IKeyValueStorage`                      | `InMemoryStorage`, `JsonStorage`, `CachedKeyValueStorage` |
| `ILockProvider`                         | `SimpleLockProvider` (default, single process only)       |
| `IPermissionSystem`                     | `LaissezFairePermissionSystem` (default)                  |
| `IFileSanitizer`, `IFileMalwareScanner` | none                                                      |
