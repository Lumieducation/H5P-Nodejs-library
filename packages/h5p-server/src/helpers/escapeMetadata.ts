const entities: { [character: string]: string } = {
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
};

/**
 * These fields are only ever displayed as text (and not in HTML attributes), so
 * quotes are harmless in them. Escaping them would be visible to users wherever
 * the values aren't interpreted as HTML.
 */
const textFields = new Set([
    'author',
    'name',
    'role',
    'log',
    'licenseExtras',
    'authorComments',
    'contentType'
]);

/**
 * Some content types insert the titles of nested content into HTML attributes
 * without escaping them (e.g. H5P.CoursePresentation 1.26 and earlier in the
 * `aria-label` on the summary slide), so double quotes must be escaped in them.
 * The H5P editor also stores titles in this form. Single quotes are left as they
 * are, as they are common in titles and harmless in attributes with double
 * quotes.
 */
const titleFields = new Set(['title', 'a11yTitle']);

const escapeTags = (text: string): string =>
    text.replace(/[<>]/g, (c) => entities[c]);

const escapeTagsAndDoubleQuotes = (text: string): string =>
    text.replace(/[<>"]/g, (c) => entities[c]);

const escapeTagsAndQuotes = (text: string): string =>
    text.replace(/[<>"']/g, (c) => entities[c]);

/**
 * Decodes the HTML entities with which a URL scheme could be disguised. The
 * result must only be used for checks.
 */
const decodeSchemeEntities = (text: string): string =>
    text
        .replace(/&#(?:x([0-9a-f]+)|([0-9]+));?/gi, (_match, hex, decimal) => {
            const code = hex ? parseInt(hex, 16) : parseInt(decimal, 10);
            return code <= 0x10ffff ? String.fromCodePoint(code) : '';
        })
        .replace(/&colon;/g, ':')
        .replace(/&(Tab|NewLine);/g, '');

/**
 * The H5P core uses the source both as the text and as the target of a link, so
 * we must also make sure that it can't execute scripts.
 *
 * Sources don't have to be URLs. The text must stay readable, as it is needed
 * for the attribution (e.g. "Data: World Bank"). We therefore only make the
 * link unusable by adding an invisible character that is not allowed in URL
 * schemes. `&` is not escaped, as the H5P editor stores texts with entities
 * (e.g. `O&#039;Reilly`).
 */
function escapeSource(source: string): string {
    // Browsers ignore whitespace and control characters in URL schemes.
    const normalized = decodeSchemeEntities(source).replace(
        // eslint-disable-next-line no-control-regex
        /[\u0000-\u0020\u007f-\u00a0]/g,
        ''
    );
    const isUnsafe = /^(javascript|data|vbscript):/i.test(normalized);
    return `${isUnsafe ? '\u200b' : ''}${escapeTagsAndQuotes(source)}`;
}

const isObject = (value: any): boolean =>
    typeof value === 'object' && value !== null;

/**
 * Escapes double quotes in a value that is used in a HTML attribute. The value
 * can come from manipulated content and doesn't have to be a string: Arrays are
 * converted to strings by the H5P core, so the strings in them must be escaped,
 * too.
 */
function escapeQuotesDeep(value: any): any {
    if (typeof value === 'string') {
        return value.replace(/"/g, '&quot;');
    }
    if (Array.isArray(value)) {
        return value.map(escapeQuotesDeep);
    }
    return value;
}

/**
 * Escapes all strings in the metadata of a piece of content (or in the legacy
 * copyright information of a file).
 *
 * The H5P core and some content types insert metadata into the page as HTML
 * (e.g. in the "Rights of use" dialog), but metadata is plain text entered by
 * authors.
 *
 * Metadata is also used as plain text (e.g. titles in xAPI statements), so we
 * escape as little as possible: Quotes are left as they are in fields that are
 * only displayed as text, and single quotes also in titles. `&` is never
 * escaped, as it is harmless in text and as the H5P editor already stores texts
 * with entities.
 * @param metadata the metadata; it is not changed
 * @returns an escaped copy
 */
export function escapeMetadata<T>(metadata: T, key?: string): T {
    if (typeof metadata === 'string') {
        if (titleFields.has(key)) {
            return escapeTagsAndDoubleQuotes(metadata) as T;
        }
        if (textFields.has(key)) {
            return escapeTags(metadata) as T;
        }
        if (key === 'source') {
            return escapeSource(metadata) as T;
        }
        return escapeTagsAndQuotes(metadata) as T;
    }
    if (Array.isArray(metadata)) {
        return metadata.map((entry) => escapeMetadata(entry, key)) as T;
    }
    if (isObject(metadata)) {
        return Object.fromEntries(
            Object.entries(metadata).map(([k, value]) => [
                k,
                escapeMetadata(value, k)
            ])
        ) as T;
    }
    return metadata;
}

/**
 * Serializes content parameters (= content.json) for the player and escapes
 * the metadata of all nested content and files in them.
 * @param parameters the parameters; they are not changed
 * @returns the JSON string
 */
export function serializeParametersForPlayer(parameters: any): string {
    const json = JSON.stringify(parameters);
    if (json === undefined) {
        return undefined;
    }
    return JSON.stringify(
        JSON.parse(json, (key, value) => {
            // The H5P core and content types use the paths of images and the
            // alternative text of images with metadata as attributes of the
            // thumbnail in the "Rights of use" dialog. Some content types do
            // this even if the image has no copyright information.
            if (key === 'path' && typeof value === 'string') {
                return value.replace(/"/g, '%22');
            }
            if (!isObject(value)) {
                return value;
            }
            if (key === 'metadata' || key === 'copyright') {
                return escapeMetadata(value);
            }
            if (
                isObject(value.metadata) &&
                isObject(value.params) &&
                value.params.alt !== undefined
            ) {
                return {
                    ...value,
                    params: {
                        ...value.params,
                        alt: escapeQuotesDeep(value.params.alt)
                    }
                };
            }
            return value;
        })
    );
}
