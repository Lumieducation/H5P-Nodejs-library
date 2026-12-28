import { Readable } from 'stream';

import {
    H5PConfig,
    IContentStorage,
    ILibraryStorage
} from '@lumieducation/h5p-server';

import HtmlExporter from '../src/HtmlExporter';
import User from './User';

function createExporter() {
    const library = {
        machineName: 'H5P.Example',
        majorVersion: 1,
        minorVersion: 0
    };
    const exporter = new HtmlExporter(
        {
            getLibrary: async () => library,
            getFileAsJson: async () => [{ name: 'image', type: 'image' }],
            listFiles: async () => []
        } as unknown as ILibraryStorage,
        {
            contentExists: async () => true,
            getMetadata: async () => ({
                title: 'Example',
                mainLibrary: library.machineName,
                preloadedDependencies: [library],
                embedTypes: ['div']
            }),
            getParameters: async () => ({ image: { path: 'local.png' } }),
            getFileStream: async () => Readable.from([Buffer.from('ok')])
        } as unknown as IContentStorage,
        new H5PConfig(),
        '',
        '',
        (integration) =>
            JSON.parse(integration.contents['cid-1'].jsonContent).image.path
    );
    // Exercise the player and content resource handling without core assets.
    exporter['getScriptBundle'] = async () => '';
    exporter['getStylesBundle'] = async () => '';
    return exporter;
}

it('keeps inline resources embedded during an external export', async () => {
    const exporter = createExporter();
    const user = new User();
    const [single, external] = await Promise.all([
        exporter.createSingleBundle('1', user),
        exporter.createBundleWithExternalContentResources('1', user, 'assets')
    ]);
    expect(single).toBe('data:image/png;base64,b2s=');
    expect(external).toEqual({
        html: 'assets/local.png',
        contentFiles: ['local.png']
    });
});

it('keeps concurrent external resource prefixes separate', async () => {
    const exporter = createExporter();
    const user = new User();
    const results = await Promise.all(
        ['first', 'second'].map((prefix) =>
            exporter.createBundleWithExternalContentResources('1', user, prefix)
        )
    );
    expect(results).toEqual([
        { html: 'first/local.png', contentFiles: ['local.png'] },
        { html: 'second/local.png', contentFiles: ['local.png'] }
    ]);
});
