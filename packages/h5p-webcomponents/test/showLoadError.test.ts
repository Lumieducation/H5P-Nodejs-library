import { afterEach, describe, expect, it, vi } from 'vitest';

import { showLoadError } from '../src/dom-utils';

describe('showLoadError', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('displays the error message as text', () => {
        const paragraph: any = {};
        vi.stubGlobal('document', { createElement: () => paragraph });
        const root = { replaceChildren: vi.fn() };
        showLoadError(root as any, new Error('<img src=x onerror="x">'));
        expect(root.replaceChildren).toHaveBeenCalledWith(paragraph);
        expect(paragraph).toEqual({
            textContent:
                'Error loading H5P content from server: <img src=x onerror="x">'
        });
    });
});
