import { Readable } from 'stream';
import { describe, expect, it, vi } from 'vitest';

import {
    IContentStorage,
    IH5PConfig,
    ILibraryName,
    ILibraryStorage,
    IPlayerModel,
    Logger
} from '@lumieducation/h5p-server';

import HtmlExporter from '../src/HtmlExporter';
import LibrariesFilesList from '../src/helpers/LibrariesFilesList';

function fixture(files: Record<string, string>) {
    const reads: string[] = [];
    const storage = {
        getLibrary: async () => ({ author: 'Test', license: 'MIT' }),
        getFileStream: async (library: ILibraryName, file: string) => {
            reads.push(`${library.machineName}/${file}`);
            if (!Object.hasOwn(files, file)) {
                throw new Error('Unexpected library read');
            }
            return Readable.from([Buffer.from(files[file])]);
        }
    };
    const exporter = new HtmlExporter(
        storage as unknown as ILibraryStorage,
        {} as IContentStorage,
        { baseUrl: '/h5p', librariesUrl: '/libraries' } as IH5PConfig,
        '',
        ''
    );
    const model = {
        styles: ['/h5p/libraries/H5P.Test-1.0/style.css?version=1.0.0']
    } as IPlayerModel;
    return {
        reads,
        bundle: () =>
            exporter['getStylesBundle'](model, new LibrariesFilesList())
    };
}

describe('nested CSS in path-based library exports', () => {
    it('resolves each import from the directory of its own stylesheet', async () => {
        const { bundle, reads } = fixture({
            'style.css': '@import "sub/a.css";',
            'sub/a.css': '@import url("b.css");',
            'sub/b.css': '@import "../shared/base.css";',
            'shared/base.css': '.expected { color: blue; }',
            'b.css': '.wrong { color: red; }'
        });
        const css = await bundle();
        expect(css).toContain('.expected');
        expect(css).not.toContain('@import');
        expect(reads).toEqual([
            'H5P.Test/style.css',
            'H5P.Test/sub/a.css',
            'H5P.Test/sub/b.css',
            'H5P.Test/shared/base.css'
        ]);
    });

    it('embeds an imported asset even when the outer directory has a namesake', async () => {
        const { bundle, reads } = fixture({
            'style.css': '@import "sub/a.css";',
            'sub/a.css': '.icon { background: url(icon.png); }',
            'sub/icon.png': 'nested',
            'icon.png': 'unrelated'
        });
        const css = await bundle();
        expect(css).toContain(
            `data:image/png;base64,${Buffer.from('nested').toString('base64')}`
        );
        expect(reads).not.toContain('H5P.Test/icon.png');
    });

    it.each([
        'https://example.org/icon.png',
        '//example.org/icon.png',
        '/shared/icon.png',
        '#mask',
        'data:image/png;base64,YQ=='
    ])('keeps non-relative URL %s out of library storage', async (url) => {
        const { bundle, reads } = fixture({
            'style.css': '@import "sub/a.css";',
            'sub/a.css': `@import "https://example.org/fonts.css"; .icon { background: url(${url}); }`
        });
        const css = await bundle();
        expect(css).toContain('https://example.org/fonts.css');
        expect(css).toContain(url);
        expect(reads).toEqual(['H5P.Test/style.css', 'H5P.Test/sub/a.css']);
    });

    it('skips outside URLs in the entry stylesheet too', async () => {
        const { bundle, reads } = fixture({
            'style.css': '.icon { background: url(../other/icon.png?v=1); }'
        });
        expect(await bundle()).toContain('../other/icon.png?v=1');
        expect(reads).toEqual(['H5P.Test/style.css']);
    });

    it('rejects an import outside the library', async () => {
        const { bundle, reads } = fixture({
            'style.css': '@import "sub/a.css";',
            'sub/a.css': '@import "../../H5P.Other-1.0/x.css";'
        });
        await expect(bundle()).rejects.toThrow(
            'Invalid library stylesheet import'
        );
        expect(reads).toEqual(['H5P.Test/style.css', 'H5P.Test/sub/a.css']);
    });

    it.each([
        ['other.css', '../H5P.Other-1.0/icon.png?v=2#mask'],
        ['sub/a.css', '../../icon.png'],
        ['sub/a.css', '../..']
    ])(
        'leaves an out-of-library URL in %s intact without reading it (%s)',
        async (file, url) => {
            const { bundle, reads } = fixture({
                'style.css': `@import "${file}"; .local { background: url(ok.png); }`,
                [file]: `.icon { background: url("${url}"); }`,
                'ok.png': 'local'
            });
            const warn = vi
                .spyOn(Logger.prototype, 'warn')
                .mockImplementation(() => {});
            try {
                const css = await bundle();
                expect(css).toContain(url);
                expect(css).toContain(Buffer.from('local').toString('base64'));
                expect(reads).toEqual([
                    'H5P.Test/style.css',
                    `H5P.Test/${file}`,
                    'H5P.Test/ok.png'
                ]);
                expect(warn.mock.calls).toEqual([
                    [
                        'Skipped a stylesheet resource outside H5P.Test-1.0 during HTML export.'
                    ]
                ]);
            } finally {
                warn.mockRestore();
            }
        }
    );
});
