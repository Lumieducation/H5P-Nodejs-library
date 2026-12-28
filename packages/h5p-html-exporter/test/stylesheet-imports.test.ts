import { Readable } from 'stream';
import { describe, expect, it } from 'vitest';

import {
    IContentStorage,
    IH5PConfig,
    ILibraryName,
    ILibraryStorage,
    IPlayerModel
} from '@lumieducation/h5p-server';

import HtmlExporter from '../src/HtmlExporter';
import LibrariesFilesList from '../src/helpers/LibrariesFilesList';

function bundle(baseUrl: string, files: Record<string, string>) {
    const storage = {
        getLibrary: async () => ({ author: 'Test', license: 'MIT' }),
        getFileStream: async (library: ILibraryName, file: string) => {
            expect(library.machineName).toBe('H5P.Test');
            if (!Object.hasOwn(files, file)) {
                throw new Error('Unexpected library read');
            }
            return Readable.from([Buffer.from(files[file])]);
        }
    };
    const exporter = new HtmlExporter(
        storage as unknown as ILibraryStorage,
        {} as IContentStorage,
        { baseUrl, librariesUrl: '/libraries' } as IH5PConfig,
        '',
        ''
    );
    const model = {
        styles: [`${baseUrl}/libraries/H5P.Test-1.0/css/main.css?version=1.0.0`]
    } as IPlayerModel;
    return exporter['getStylesBundle'](model, new LibrariesFilesList());
}

describe('library stylesheet imports', () => {
    it.each(['/h5p', 'https://example.org/h5p'])(
        'inlines relative imports with baseUrl %s',
        async (baseUrl) => {
            const css = await bundle(baseUrl, {
                'css/main.css': '@import "other.css";',
                'css/other.css': '.other { color: blue; }'
            });
            expect(css).toContain('.other');
            expect(css).not.toContain('@import');
        }
    );

    it('resolves nested imports relative to the importing stylesheet', async () => {
        const css = await bundle('http://localhost:8080/h5p', {
            'css/main.css': '@import "theme/colors.css";',
            'css/theme/colors.css': '@import "../base.css";',
            'css/base.css': '.nested { color: blue; }'
        });
        expect(css).toContain('.nested');
    });

    it('inlines assets relative to the imported stylesheet', async () => {
        const css = await bundle('https://example.org/h5p', {
            'css/main.css': '@import "theme/colors.css";',
            'css/theme/colors.css':
                '.themed { background: url(icons/icon.png); }',
            'css/theme/icons/icon.png': 'nested',
            'css/icons/icon.png': 'unrelated'
        });
        expect(css).toContain(Buffer.from('nested').toString('base64'));
        expect(css).not.toContain(Buffer.from('unrelated').toString('base64'));
    });

    it('rejects an imported asset outside the library', async () => {
        await expect(
            bundle('https://example.org/h5p', {
                'css/main.css': '@import "theme/colors.css";',
                'css/theme/colors.css':
                    '.themed { background: url(../../../icons/icon.png); }'
            })
        ).rejects.toThrow('Invalid library stylesheet asset');
    });

    it('leaves external imports alone', async () => {
        const css = await bundle('https://example.org/h5p', {
            'css/main.css':
                '@import "https://example.net/one.css"; @import "//example.net/two.css";'
        });
        expect(css).toContain('https://example.net/one.css');
        expect(css).toContain('//example.net/two.css');
    });

    it.each([
        '../../H5P.Other-1.0/main.css',
        '/absolute.css',
        '/H5P.Test-1.0/other.css',
        'C:/absolute.css'
    ])('rejects absolute or cross-library imports at %s', async (file) => {
        await expect(
            bundle('https://example.org/h5p', {
                'css/main.css': `@import "${file}";`
            })
        ).rejects.toThrow('Invalid library stylesheet import');
    });
});
