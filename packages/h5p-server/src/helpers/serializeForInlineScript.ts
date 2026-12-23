/**
 * Serializes a value to JSON that can be safely embedded in an inline
 * `<script>` element of a HTML page.
 *
 * `JSON.stringify` alone isn't enough for this: The HTML parser doesn't know
 * about JavaScript strings, so a string value containing `</script>` ends the
 * script element and everything after it is parsed as HTML. All `<` characters
 * are therefore replaced with the equivalent escape sequence `\u003c` (which
 * also covers `<!--` and `<script`). The JavaScript engine evaluates the result
 * to exactly the same value.
 *
 * Use this in custom renderers and templates instead of `JSON.stringify`.
 * @param value the value to serialize; must be serializable to JSON
 * @param space (optional) indentation, see `JSON.stringify`
 * @returns the JSON string without any `<` characters
 */
export default function serializeForInlineScript(
    value: object | string,
    space?: string | number
): string {
    return JSON.stringify(value, null, space).replace(/</g, '\\u003c');
}
