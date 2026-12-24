/*
 * This script generates a list of languages supported by the H5P editor core.
 * It is required by H5PEditor. You must call this script after you've updated
 * the h5p editor core from the PHP implementation (only for developers of
 * h5p-server!).
 *
 * Run it from the repository root:
 * npx ts-node packages/h5p-server/scripts/generate-supported-language-list.ts
 */

/// <reference types="node" />

import { readdirSync, writeFileSync } from 'fs';
import * as path from 'path';

const languages = readdirSync(
    path.resolve('packages/h5p-examples/h5p/editor/language')
);
writeFileSync(
    path.resolve('packages/h5p-server/assets/editorLanguages.json'),
    JSON.stringify(languages.map((l) => l.replace('.js', '')))
);
