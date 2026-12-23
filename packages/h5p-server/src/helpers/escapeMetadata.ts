const entities: { [character: string]: string } = {
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
};

const escapeTags = (text: string): string =>
    text.replace(/[<>]/g, (c) => entities[c]);

const escapeTagsAndQuotes = (text: string): string =>
    text.replace(/[<>"']/g, (c) => entities[c]);

/**
 * The H5P core uses the source as the target of a link, so we must also make
 * sure that it can't execute scripts.
 */
function escapeSource(source: string): string {
    if (/^https?:\/\//i.test(source)) {
        return escapeTagsAndQuotes(source);
    }
    // Browsers ignore whitespace and control characters in URL schemes.
    // eslint-disable-next-line no-control-regex
    const normalized = source.replace(/[\u0000-\u0020\u007f-\u00a0]/g, '');
    if (/^(javascript|data|vbscript):/i.test(normalized)) {
        return '';
    }
    // Without escaping & the scheme could be hidden with HTML entities.
    return escapeTagsAndQuotes(source.replace(/&/g, '&amp;'));
}

const isObject = (value: any): boolean =>
    typeof value === 'object' && value !== null;

/**
 * Escapes all strings in the metadata of a piece of content (or in the legacy
 * copyright information of a file).
 *
 * The H5P core and some content types insert metadata into the page as HTML
 * (e.g. in the "Rights of use" dialog), but metadata is plain text entered by
 * authors.
 *
 * Titles are also used as plain text by many content types (e.g. in xAPI
 * statements), so we leave quotes in them as they are. `&` is never escaped
 * (except in sources that aren't URLs), as it is harmless in text and as
 * metadata created on other platforms can already contain entities.
 * @param metadata the metadata; it is not changed
 * @returns an escaped copy
 */
export function escapeMetadata<T>(metadata: T, key?: string): T {
    if (typeof metadata === 'string') {
        if (key === 'title' || key === 'a11yTitle') {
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
            if (!isObject(value)) {
                return value;
            }
            if (key === 'metadata' || key === 'copyright') {
                return escapeMetadata(value);
            }
            // The H5P core uses the path and the alternative text of images
            // with metadata as attributes of the thumbnail in the "Rights of
            // use" dialog.
            if (isObject(value.copyright) && typeof value.path === 'string') {
                return { ...value, path: value.path.replace(/"/g, '%22') };
            }
            if (isObject(value.metadata) && isObject(value.params)) {
                const params = { ...value.params };
                if (typeof params.alt === 'string') {
                    params.alt = params.alt.replace(/"/g, '&quot;');
                }
                if (typeof params.file?.path === 'string') {
                    params.file = {
                        ...params.file,
                        path: params.file.path.replace(/"/g, '%22')
                    };
                }
                return { ...value, params };
            }
            return value;
        })
    );
}
