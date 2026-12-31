// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { H5PPlayerComponent } from '../src/h5p-player';

/**
 * Renders content in the player component and returns the component once the
 * H5P core was told to initialize the content.
 */
async function renderPlayer(
    contentId: string,
    embedTypes: string[],
    externalDispatcher?: {
        on: ReturnType<typeof vi.fn>;
        off: ReturnType<typeof vi.fn>;
    }
): Promise<HTMLElement> {
    const init = vi.fn();
    vi.stubGlobal('H5P', { init, externalDispatcher });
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

    it('only forwards xAPI statements for this content, even after one without extensions', async () => {
        const dispatcher = { on: vi.fn(), off: vi.fn() };
        const player = await renderPlayer('123', ['div'], dispatcher);
        const forward = vi.fn();
        player.addEventListener('xAPI', forward);
        const [, onStatement] = dispatcher.on.mock.calls.find(
            ([type]) => type === 'xAPI'
        );
        const send = (definition: object) => {
            const statement = { object: { definition } };
            onStatement({ data: { statement } });
            return statement;
        };
        const key = 'http://h5p.org/x-api/h5p-local-content-id';
        send({});
        send({ extensions: null });
        send({ extensions: { [key]: 456 } });
        expect(forward).not.toHaveBeenCalled();

        const statement = send({ extensions: { [key]: 123 } });
        expect(forward).toHaveBeenCalledTimes(1);
        expect(forward.mock.calls[0][0].detail.statement).toBe(statement);
    });

    it.each([
        { attribute: 'read-only-state', expected: true },
        { attribute: 'read-only-state=""', expected: true },
        { attribute: 'read-only-state="true"', expected: true },
        { attribute: 'read-only-state="false"', expected: false },
        { attribute: '', expected: false }
    ])(
        'passes readOnlyState = $expected to the callback for <h5p-player $attribute>',
        async ({ attribute, expected }) => {
            document.body.innerHTML = `<h5p-player content-id="123" ${attribute}></h5p-player>`;
            const player = document.querySelector(
                'h5p-player'
            ) as H5PPlayerComponent;
            const callback = vi.fn(async () => {
                throw new Error('not needed in this test');
            });
            player.loadContentCallback = callback;
            await vi.waitFor(() =>
                expect(callback).toHaveBeenLastCalledWith(
                    '123',
                    null,
                    null,
                    expected
                )
            );
        }
    );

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

    it.each([
        ['contentId', 'content-id'],
        ['contextId', 'context-id'],
        ['asUserId', 'as-user-id'],
        ['readOnlyState', 'read-only-state']
    ] as const)(
        'removes the attribute if %s is set to undefined or null',
        (property, attribute) => {
            const player = document.createElement(
                'h5p-player'
            ) as H5PPlayerComponent;
            for (const empty of [undefined, null]) {
                player[property] = 'true';
                expect(player.getAttribute(attribute)).toEqual('true');
                player[property] = empty;
                expect(player.hasAttribute(attribute)).toBe(false);
            }
        }
    );

    it('passes no value to the callback if a property is set to undefined', async () => {
        const player = document.createElement(
            'h5p-player'
        ) as H5PPlayerComponent;
        document.body.appendChild(player);
        player.contentId = '123';
        player.contextId = 'context';
        player.asUserId = 'user';
        const callback = vi.fn(async () => {
            throw new Error('not needed in this test');
        });
        player.loadContentCallback = callback;
        expect(callback).toHaveBeenLastCalledWith(
            '123',
            'context',
            'user',
            false
        );

        player.contextId = undefined;
        expect(callback).toHaveBeenLastCalledWith('123', null, 'user', false);

        player.asUserId = undefined;
        expect(callback).toHaveBeenLastCalledWith('123', null, null, false);
    });
});
