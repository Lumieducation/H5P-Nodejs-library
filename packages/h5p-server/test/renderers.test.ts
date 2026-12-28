import { runInNewContext } from 'vm';

import H5PEditor from '../src/H5PEditor';
import H5PPlayer from '../src/H5PPlayer';
import escapeHtml from '../src/helpers/escapeHtml';
import serializeForInlineScript from '../src/helpers/serializeForInlineScript';
import H5PConfig from '../src/implementation/H5PConfig';
import defaultEditorRenderer from '../src/renderers/default';
import { IEditorModel } from '../src/types';

import User from './User';

const payload = '</script><script>window.xss = true;</script><!--<script>';

/**
 * Executes the script element that sets H5PIntegration. Like the HTML parser,
 * it regards the first `</script` as the end of the element.
 */
function evaluateIntegration(html: string): any {
    const script = html
        .split(/<script>/i)
        .find((part) => part.includes('window.H5PIntegration ='))
        .split(/<\/script/i)[0];
    const window: any = {};
    runInNewContext(script, { window, parent: {} });
    return window.H5PIntegration;
}

describe('serializeForInlineScript', () => {
    it('removes all < characters but keeps the value', () => {
        const value = { [payload]: [payload, '\\</SCRIPT >', '\\u003c'] };
        const serialized = serializeForInlineScript(value);
        expect(serialized).not.toContain('<');
        expect(JSON.parse(serialized)).toEqual(value);
    });
});

describe('escapeHtml', () => {
    it('escapes all characters with a special meaning', () => {
        expect(escapeHtml(`<a b="c" d='e'>&amp;`)).toEqual(
            '&lt;a b=&quot;c&quot; d=&#39;e&#39;&gt;&amp;amp;'
        );
        expect(escapeHtml(undefined)).toEqual('');
    });
});

describe('default renderers', () => {
    it.each([
        { showDownloadButton: false, link: false, button: false },
        { showDownloadButton: true, link: true, button: true },
        { showDownloadButton: undefined, link: true, button: false }
    ])(
        'player: renders the download link for showDownloadButton=$showDownloadButton',
        async ({ showDownloadButton, link, button }) => {
            const player = new H5PPlayer(
                undefined,
                undefined,
                new H5PConfig(undefined)
            );
            const html = await player.render('foo', new User(), 'en', {
                parametersOverride: {},
                metadataOverride: {} as any,
                showDownloadButton
            });
            expect(html.includes('>Download</a>')).toBe(link);
            expect(
                evaluateIntegration(html).contents['cid-foo'].displayOptions
                    .export
            ).toBe(button);
        }
    );

    it('player: does not let the content id break out of attributes', async () => {
        const html = await new H5PPlayer(
            undefined,
            undefined,
            new H5PConfig(undefined)
        ).render('"><img src=x>', new User(), 'en', {
            parametersOverride: {},
            metadataOverride: { title: 'x' } as any
        });
        expect(html).not.toContain('<img');
        expect(html).toContain('data-content-id="&quot;&gt;&lt;img src=x&gt;"');
    });

    it('player: does not let content break out of the script tag', async () => {
        const player = new H5PPlayer(
            undefined,
            undefined,
            new H5PConfig(undefined)
        );
        const html = await player.render('foo', new User(), 'en', {
            parametersOverride: { text: payload },
            metadataOverride: { title: payload } as any
        });

        expect(html).not.toContain('<script>window.xss');
        const content = evaluateIntegration(html).contents['cid-foo'];
        // Metadata is also escaped, as the H5P core displays it as HTML.
        expect(content.metadata.title).toEqual(
            payload.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
        );
        expect(JSON.parse(content.jsonContent)).toEqual({ text: payload });
    });

    it('editor: does not let values break out of the script tag', () => {
        const html = defaultEditorRenderer({
            integration: { editor: { nodeVersionId: payload } },
            scripts: [],
            styles: [],
            urlGenerator: { parameters: () => '', play: () => '' }
        } as unknown as IEditorModel);

        expect(html).not.toContain('<script>window.xss');
        expect(evaluateIntegration(html).editor.nodeVersionId).toEqual(payload);
    });

    it('editor: does not let the content id break out of the script tag', async () => {
        const editor = new H5PEditor(
            { get: async () => undefined, set: async () => undefined } as any,
            new H5PConfig(undefined),
            {} as any,
            {} as any,
            {} as any
        );
        const html = await editor.render(payload, 'en', new User());

        expect(html).not.toContain('<script>window.xss');
        expect(evaluateIntegration(html).editor.nodeVersionId).toEqual(payload);
    });
});
