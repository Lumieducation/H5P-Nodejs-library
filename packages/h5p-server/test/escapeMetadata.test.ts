import {
    escapeMetadata,
    serializeParametersForPlayer
} from '../src/helpers/escapeMetadata';
import H5PPlayer from '../src/H5PPlayer';
import H5PConfig from '../src/implementation/H5PConfig';

import User from './User';

const payload = '<img src=x onerror="alert(1)">';
const escaped = '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;';
const escapedText = '&lt;img src=x onerror="alert(1)"&gt;';

describe('escapeMetadata', () => {
    it('escapes all fields without changing the original', () => {
        const metadata = {
            authors: [{ name: payload, role: payload }],
            changes: [{ author: payload, date: payload, log: payload }],
            license: payload,
            licenseExtras: payload,
            licenseVersion: payload,
            yearFrom: 2020
        };
        const original = structuredClone(metadata);
        expect(escapeMetadata(metadata)).toEqual({
            authors: [{ name: escapedText, role: escapedText }],
            changes: [{ author: escapedText, date: escaped, log: escapedText }],
            license: escaped,
            licenseExtras: escapedText,
            licenseVersion: escaped,
            yearFrom: 2020
        });
        expect(metadata).toEqual(original);
    });

    it('keeps single quotes and entities in titles', () => {
        // The H5P editor stores texts with entities.
        const title = "Tom & Jerry's &quot;best&quot; &amp; O&#039;Brien";
        expect(escapeMetadata({ title, a11yTitle: title })).toEqual({
            title,
            a11yTitle: title
        });
    });

    it('does not let titles break out of HTML attributes', () => {
        // H5P.CoursePresentation 1.26 inserts titles of nested content into an
        // aria-label without escaping them.
        const title = 'x" onfocus="alert(1)';
        const expected = 'x&quot; onfocus=&quot;alert(1)';
        expect(escapeMetadata({ title, a11yTitle: title })).toEqual({
            title: expected,
            a11yTitle: expected
        });
        expect(escapeMetadata({ title: [title] } as any).title).toEqual([
            expected
        ]);
        expect(
            JSON.parse(
                serializeParametersForPlayer({
                    action: { metadata: { title }, params: {} }
                })
            ).action.metadata.title
        ).toEqual(expected);
    });

    it('keeps quotes in names', () => {
        const authors = [{ name: "Conan O'Brien", role: 'Author' }];
        expect(escapeMetadata({ authors })).toEqual({ authors });
    });

    it.each([
        ['https://example.org/?a=1&b=2', 'https://example.org/?a=1&b=2'],
        [
            'https://example.org/" onclick="x',
            'https://example.org/&quot; onclick=&quot;x'
        ],
        ['My book & me', 'My book & me'],
        ['<b>Book</b>', '&lt;b&gt;Book&lt;/b&gt;'],
        // The H5P editor stores texts with entities.
        ['O&#039;Reilly &quot;x&quot;', 'O&#039;Reilly &quot;x&quot;'],
        ['Book&#x110000;', 'Book&#x110000;']
    ])('keeps the source %j readable', (source, expected) => {
        expect(escapeMetadata({ source })).toEqual({ source: expected });
    });

    it.each([
        'javascript:alert(1)',
        ' java\tscript:alert(1)',
        'java&#115;cript:alert(1)',
        'java&#x73;cript:alert(1)',
        'java&Tab;script&colon;alert(1)',
        'java&NewLine;script&#58alert(1)',
        'data:text/html,x',
        'vbscript:x',
        'Data: World Bank, 2020',
        'JavaScript: The Good Parts'
    ])('keeps the text of the source %j but breaks the link', (source) => {
        const once = escapeMetadata({ source });
        // Zero-width spaces are not allowed in URL schemes and not trimmed.
        expect(once).toEqual({ source: `\u200b${source}` });
        // Escaped metadata can end up in stored content by copy & paste.
        expect(escapeMetadata(once)).toEqual(once);
    });
});

describe('serializeParametersForPlayer', () => {
    it('escapes metadata of nested content and files only', () => {
        const parameters = {
            text: '<p>"Hello"</p>',
            copyright: '<p>Text</p>',
            image: {
                path: 'images/a.png" onerror="x',
                copyright: { title: payload, author: payload }
            },
            list: [
                {
                    library: 'H5P.Image 1.1',
                    metadata: { title: '<b>x</b>', licenseExtras: payload },
                    params: {
                        alt: 'a" onerror="x',
                        contentName: 'Image',
                        file: { path: 'b.png" onerror="x' },
                        html: '<p class="y">z</p>'
                    }
                }
            ]
        };
        const original = structuredClone(parameters);
        expect(JSON.parse(serializeParametersForPlayer(parameters))).toEqual({
            text: '<p>"Hello"</p>',
            copyright: '<p>Text</p>',
            image: {
                path: 'images/a.png%22 onerror=%22x',
                copyright: {
                    title: escaped,
                    author: escapedText
                }
            },
            list: [
                {
                    library: 'H5P.Image 1.1',
                    metadata: {
                        title: '&lt;b&gt;x&lt;/b&gt;',
                        licenseExtras: escapedText
                    },
                    params: {
                        alt: 'a&quot; onerror=&quot;x',
                        contentName: 'Image',
                        file: { path: 'b.png%22 onerror=%22x' },
                        html: '<p class="y">z</p>'
                    }
                }
            ]
        });
        expect(parameters).toEqual(original);
        expect(serializeParametersForPlayer(undefined)).toBeUndefined();
    });
});

describe('serializeParametersForPlayer with manipulated content', () => {
    const serialize = (parameters: any): any =>
        JSON.parse(serializeParametersForPlayer(parameters));

    it('escapes alternative texts that are not strings', () => {
        const image = (alt: any): any => ({
            metadata: { license: 'CC BY' },
            params: { contentName: 'Image', alt, file: { path: 'a.png' } }
        });
        expect(
            serialize([
                image(['x" onload="y', ['"', 1]]),
                image({ text: 'a' }),
                image(null)
            ])
        ).toEqual([
            image(['x&quot; onload=&quot;y', ['&quot;', 1]]),
            image({ text: 'a' }),
            image(null)
        ]);
    });

    it.each([{}, { copyright: 'x' }, { copyright: { license: 'U' } }])(
        'escapes the path of images with %j',
        (extra) => {
            expect(
                serialize({ image: { path: 'a.png" onload="x', ...extra } })
            ).toEqual({ image: { path: 'a.png%22 onload=%22x', ...extra } });
        }
    );
});

describe('H5PPlayer', () => {
    it('escapes metadata in the integration object', async () => {
        const model = await new H5PPlayer(
            undefined,
            undefined,
            new H5PConfig(undefined)
        )
            .setRenderer((m) => m)
            .render('foo', new User(), 'en', {
                parametersOverride: { x: { metadata: { title: payload } } },
                metadataOverride: {
                    title: payload,
                    licenseExtras: payload
                } as any
            });
        const content = model.integration.contents['cid-foo'];
        expect(content.metadata.title).not.toContain('<');
        expect(content.metadata.licenseExtras).toEqual(escapedText);
        expect(JSON.parse(content.jsonContent).x.metadata.title).not.toContain(
            '<'
        );
    });
});
