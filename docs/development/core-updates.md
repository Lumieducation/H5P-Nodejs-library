---
title: H5P core updates
group: Documents
category: Contributing
---
# Updating the H5P Core

## Introduction

This library uses components of the "regular" H5P libraries to display the
editor and the player. For this purpose, the JavaScript and CSS files that make
up the JavasScript client (which is run in the browser) are copied over from
Joubel's PHP implementation upon `npm install`.

As newer content type versions typically as require a new core version, we need
to regularly update the references to the core files.

## Steps

Coding agents can use the skill `update-core` (see `.agents/skills`), which follows
these steps and also describes how to compare the old and new upstream code.

1. Change the commits of the core and the editor in `scripts/install.sh` and in the
   `prepare` script of `packages/h5p-rest-example-server/package.json`. Both must be the
   same.
2. Download the new files. `npm run download:h5p` does nothing if the old ones are still
   there, so delete `packages/h5p-examples/h5p/core` and
   `packages/h5p-examples/h5p/editor` first. For the REST example, run
   `npm run prepare --workspace=packages/h5p-rest-example-server`, which replaces
   the files itself.
3. Change the default values of these properties in {@link
   @lumieducation/h5p-server!H5PConfig}:
   * `coreApiVersion` (the version in `H5PCore::$coreApi` in the core's
     `h5p.classes.php`, e.g. 1.28)
   * `h5pVersion` (the version of the PHP libraries themselves, including the patch
     version, e.g. 1.28.0)
4. Compare `$styles` and `$scripts` in the core's `h5p.classes.php` and the editor's
   `h5peditor.class.php` with the previous version. Carry over the changes to
   `playerAssetList.json` and `editorAssetList.json` in `packages/h5p-server/src`.
5. Run `npx ts-node packages/h5p-server/scripts/generate-supported-language-list.ts`
   to update the list of languages the editor supports.
6. Check whether the PHP code has changes that must be ported to this library, e.g. in
   the validation, the AJAX endpoints or the settings passed to the browser.
7. Update the download links in `docs/usage/integrating.md` and the versions in
   `packages/h5p-e2e/SELECTORS.md`.
8. Run all tests (including `test:integration`, `test:html-exporter` and `test:e2e`) to
   check if everything still works as expected. Snapshots contain the version and the
   asset lists and must be updated.
