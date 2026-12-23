import { runInNewContext } from 'vm';

import H5PEditor from '../src/H5PEditor';
import H5PPlayer from '../src/H5PPlayer';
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

describe('default renderers', () => {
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
