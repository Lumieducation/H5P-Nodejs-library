/**
 * Escapes a value so that it can be used in HTML text and in quoted HTML
 * attributes. Use this in custom renderers and templates for everything that
 * can come from users (e.g. content ids, which are often part of the URL).
 * @param value the text to escape
 * @returns the escaped text
 */
export default function escapeHtml(value: string): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
