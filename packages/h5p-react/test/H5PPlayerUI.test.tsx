// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import H5PPlayerUI from '../src/H5PPlayerUI';

describe('H5PPlayerUI', () => {
    beforeEach(() => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        vi.stubGlobal(
            'ResizeObserver',
            class {
                public disconnect = vi.fn();
                public observe = vi.fn();
            }
        );
    });

    afterEach(() => {
        document.body.replaceChildren();
        vi.unstubAllGlobals();
    });

    it.each([
        { readOnlyState: true, expected: true },
        { readOnlyState: false, expected: false },
        { readOnlyState: undefined, expected: false }
    ])(
        'passes readOnlyState = $readOnlyState on to loadContentCallback as $expected',
        async ({ readOnlyState, expected }) => {
            const container = document.createElement('div');
            document.body.appendChild(container);
            const root = createRoot(container);
            const callback = vi.fn(async () => {
                throw new Error('not needed in this test');
            });

            await act(async () => {
                root.render(
                    <H5PPlayerUI
                        contentId="123"
                        readOnlyState={readOnlyState}
                        loadContentCallback={callback}
                    />
                );
            });

            expect(callback).toHaveBeenLastCalledWith(
                '123',
                null,
                null,
                expected
            );
            await act(async () => root.unmount());
        }
    );
});
