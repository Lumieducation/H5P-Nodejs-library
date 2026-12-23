import { runInNewContext } from 'vm';

import framedTemplate from '../src/framedTemplate';
import minimalTemplate from '../src/minimalTemplate';

const payload = '</script><script>window.xss = true;</script><!--<script>';

describe.each([
    ['framedTemplate', framedTemplate],
    ['minimalTemplate', minimalTemplate]
])('%s', (_name, template) => {
    it('does not let content break out of the script tag', () => {
        const html = template(
            {
                contents: {
                    'cid-foo': {
                        displayOptions: {},
                        jsonContent: JSON.stringify({ text: payload }),
                        metadata: { title: payload }
                    }
                }
            } as any,
            '',
            '',
            'foo'
        );
        expect(html).not.toContain('<script>window.xss');

        // Like the HTML parser, we regard the first </script as the end of the
        // element.
        const script = html.split(/<script>/i)[1].split(/<\/script/i)[0];
        const context: any = {
            URLSearchParams,
            window: { location: { search: '?embed=true' } }
        };
        runInNewContext(script, context);
        const content = context.H5PIntegration.contents['cid-foo'];
        expect(content.metadata.title).toEqual(payload);
        expect(JSON.parse(content.jsonContent)).toEqual({ text: payload });
    });

    it.each(['?embed=true', ''])(
        'escapes the content id (query: "%s")',
        (search) => {
            const contentId = `'"></script><img src=x>`;
            const html = template(
                {
                    contents: { [`cid-${contentId}`]: { displayOptions: {} } }
                } as any,
                '',
                '',
                contentId
            );
            expect(html).not.toContain('<img');
            expect(html).toContain(
                'data-content-id="&#39;&quot;&gt;&lt;/script&gt;&lt;img src=x&gt;"'
            );

            const script = html.split(/<script>/i)[1].split(/<\/script/i)[0];
            const context: any = {
                URLSearchParams,
                window: {
                    location: {
                        host: 'example.org',
                        pathname: '/',
                        protocol: 'https:',
                        search
                    }
                }
            };
            runInNewContext(script, context);
            expect(Object.keys(context.H5PIntegration.contents)).toEqual([
                `cid-${contentId}`
            ]);
        }
    );
});
