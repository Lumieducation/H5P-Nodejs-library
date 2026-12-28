// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { H5PPlayerComponent } from '../src/h5p-player';

/**
 * Renders content in the player component and returns the component once the
 * H5P core was told to initialize the content.
 */
async function renderPlayer(
    contentId: string,
    embedTypes: string[]
): Promise<HTMLElement> {
    const init = vi.fn();
    vi.stubGlobal('H5P', { init });
    const player = document.createElement('h5p-player') as H5PPlayerComponent;
    document.body.appendChild(player);
    player.loadContentCallback = async () =>
        ({
            contentId,
            embedTypes,
            integration: { contents: {}, core: { scripts: [], styles: [] } },
            scripts: [],
            styles: []
        }) as any;
    await vi.waitFor(() => expect(init).toHaveBeenCalledTimes(1));
    return player;
}

describe('H5PPlayerComponent', () => {
    beforeAll(() => {
        vi.stubGlobal(
            'ResizeObserver',
            class {
                public disconnect = vi.fn();
                public observe = vi.fn();
            }
        );
        window.customElements.define('h5p-player', H5PPlayerComponent);
    });

    afterEach(() => {
        document.body.replaceChildren();
        delete window.H5PIntegration;
    });

    it('renders without logging the read-only state', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            await renderPlayer('123', ['div']);
            expect(log).not.toHaveBeenCalled();
        } finally {
            log.mockRestore();
        }
    });

    it('creates the iframe that the H5P core expects', async () => {
        const player = await renderPlayer('123', ['iframe']);
        const iframe = player.querySelector<HTMLIFrameElement>(
            '.h5p-iframe-wrapper > iframe.h5p-iframe'
        );
        expect(iframe.id).toEqual('h5p-iframe-123');
        expect(iframe.getAttribute('data-content-id')).toEqual('123');
        expect(iframe.getAttribute('src')).toEqual('about:blank');
        expect(iframe.getAttribute('frameborder')).toEqual('0');
        expect(iframe.getAttribute('scrolling')).toEqual('no');
        expect(iframe.style.height).toEqual('1px');
        expect(iframe.title).toEqual('H5P');
    });

    it.each(['iframe', 'div'])(
        'does not interpret content ids as HTML (embed type: %s)',
        async (embedType) => {
            const contentId = '"></iframe><img src=x onerror="x">';
            const player = await renderPlayer(contentId, [embedType]);
            expect(player.querySelector('img')).toBeNull();
            expect(
                player
                    .querySelector('[data-content-id]')
                    .getAttribute('data-content-id')
            ).toEqual(contentId);
        }
    );
});
