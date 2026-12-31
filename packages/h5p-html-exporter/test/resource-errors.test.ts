import { Readable } from 'stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    H5pError,
    IContentStorage,
    IH5PConfig,
    ILibraryStorage,
    IPlayerModel,
    Logger
} from '@lumieducation/h5p-server';

import HtmlExporter from '../src/HtmlExporter';
import LibrariesFilesList from '../src/helpers/LibrariesFilesList';

function fixture(machineName = 'H5PEditor.Example', majorVersion = 1) {
    const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
    const getFileStream = vi.fn();
    const exporter = new HtmlExporter(
        { getFileStream } as unknown as ILibraryStorage,
        { getFileStream } as unknown as IContentStorage,
        {} as IH5PConfig,
        '',
        ''
    );
    vi.spyOn(exporter['contentFileScanner'], 'scanForFiles').mockImplementation(
        async (params) => [
            {
                filePath: params.path,
                context: { params, jsonPath: '$' },
                temporary: false
            }
        ]
    );
    const content = {
        library: 'H5P.Example 1.0',
        jsonContent: JSON.stringify({ path: 'local.png' })
    };
    const model = {
        contentId: '1',
        integration: { contents: { 'cid-1': content } }
    } as unknown as IPlayerModel;
    const embed = exporter['urlInternalizer'](
        'style.css',
        { machineName, majorVersion, minorVersion: 0 },
        false,
        false,
        new LibrariesFilesList()
    );

    return {
        getFileStream,
        warn,
        async contentPath() {
            await exporter['internalizeContentResources'](model);
            return JSON.parse(content.jsonContent).path;
        },
        cssUrl: () => embed({ url: 'font.woff', relativePath: 'font.woff' })
    };
}

describe('HTML export resource failures', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('still embeds readable resources without warning', async () => {
        const { getFileStream, contentPath, cssUrl, warn } = fixture();
        getFileStream.mockImplementation(async () =>
            Readable.from([Buffer.from('ok')])
        );
        expect(await contentPath()).toBe('data:image/png;base64,b2s=');
        expect(await cssUrl()).toBe('data:font/woff;base64,b2s=');
        expect(warn).not.toHaveBeenCalled();
    });

    it('leaves missing references alone without warning', async () => {
        const { getFileStream, contentPath, cssUrl, warn } = fixture();
        getFileStream
            .mockRejectedValueOnce(
                new H5pError('content-file-missing', {}, 404)
            )
            .mockRejectedValueOnce(
                new H5pError('library-file-missing', {}, 404)
            )
            .mockRejectedValueOnce({ code: 'ENOENT' })
            .mockRejectedValueOnce({ name: 'NoSuchKey' });
        expect(await contentPath()).toBe('local.png');
        expect(await cssUrl()).toBe('font.woff');
        expect(await contentPath()).toBe('local.png');
        expect(await cssUrl()).toBe('font.woff');
        expect(warn).not.toHaveBeenCalled();
    });

    it('warns without exposing storage or stream error details', async () => {
        const { getFileStream, contentPath, cssUrl, warn } = fixture();
        getFileStream.mockRejectedValueOnce(
            new Error('private storage detail')
        );
        expect(await contentPath()).toBe('local.png');
        getFileStream.mockResolvedValueOnce(
            new Readable({
                read() {
                    this.destroy(new Error('private stream detail'));
                }
            })
        );
        expect(await cssUrl()).toBe('font.woff');
        expect(warn.mock.calls).toEqual([
            [
                'Could not embed content resource #1 for H5P.Example-1.0 in the HTML export.'
            ],
            [
                'Could not embed stylesheet resource #1 for H5PEditor.Example-1.0 in the HTML export.'
            ]
        ]);
    });

    it('uses the position of the resource, independent of completion order', async () => {
        const { getFileStream, cssUrl, warn } = fixture();
        getFileStream
            .mockResolvedValueOnce(Readable.from([Buffer.from('ok')]))
            .mockRejectedValueOnce(new Error('sensitive diagnostic'));
        await Promise.all([cssUrl(), cssUrl()]);
        expect(warn.mock.calls).toEqual([
            [
                'Could not embed stylesheet resource #2 for H5PEditor.Example-1.0 in the HTML export.'
            ]
        ]);
    });

    it.each(['FontAwesome', 'jQuery.ui', 'TimelineJS'])(
        'identifies the shared library %s in a stylesheet warning',
        async (machineName) => {
            const { getFileStream, cssUrl, warn } = fixture(machineName);
            getFileStream.mockRejectedValue(new Error('sensitive diagnostic'));
            expect(await cssUrl()).toBe('font.woff');
            expect(warn.mock.calls).toEqual([
                [
                    `Could not embed stylesheet resource #1 for ${machineName}-1.0 in the HTML export.`
                ]
            ]);
        }
    );

    it.each([
        { machineName: 'FontAwesome\nentry', majorVersion: 1 },
        { machineName: 'jQuery.ui', majorVersion: -1 },
        { machineName: 'H5P.Bad\nentry', majorVersion: 1 },
        { machineName: 'private.png', majorVersion: 1 },
        { machineName: 'H5P.Example', majorVersion: 100000 }
    ])(
        'omits unrecognized library context without interrupting export (case %#)',
        async ({ machineName, majorVersion }) => {
            const { getFileStream, cssUrl, warn } = fixture(
                machineName,
                majorVersion
            );
            getFileStream.mockRejectedValue(new Error('sensitive diagnostic'));
            expect(await cssUrl()).toBe('font.woff');
            expect(warn.mock.calls).toEqual([
                ['Could not embed stylesheet resource #1 in the HTML export.']
            ]);
        }
    );
});
