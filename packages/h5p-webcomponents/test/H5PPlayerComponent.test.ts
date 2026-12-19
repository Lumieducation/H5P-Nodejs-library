// @vitest-environment jsdom
import type { IPlayerModel } from '@lumieducation/h5p-server';

import { defineElements } from '../src';
import type { IH5PInstance } from '../src/h5p-types';

vi.mock('../src/dom-utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/dom-utils')>()),
    addScripts: vi.fn(async () => undefined),
    addStylesheets: vi.fn()
}));

function instance(contentId: string, state: unknown): IH5PInstance {
    return {
        contentId,
        contentData: { metadata: {}, standalone: false },
        params: {},
        trigger: () => undefined,
        getCurrentState: () => state
    };
}

function playerModel(
    contentId: string,
    embedType: 'div' | 'iframe' = 'div'
): IPlayerModel {
    return {
        contentId,
        embedTypes: [embedType],
        integration: {
            core: { scripts: [], styles: [] },
            contents: {
                [`cid-${contentId}`]: {
                    jsonContent: '{}',
                    scripts: [],
                    styles: []
                }
            }
        },
        scripts: [],
        styles: []
    } as unknown as IPlayerModel;
}

/**
 * Stands in for H5P.init with div embeds: creates an instance for each content
 * element in the root that isn't initialized yet, synchronously, like h5p.js
 * does. Like h5p.js, it skips content that has no entry in
 * H5PIntegration.contents.
 */
function initDivContent(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>(
        '.h5p-content:not(.h5p-initialized)'
    ).forEach((element) => {
        element.classList.add('h5p-initialized');
        const { contentId } = element.dataset;
        if (!window.H5PIntegration?.contents?.[`cid-${contentId}`]) {
            return;
        }
        window.H5P.instances.push(instance(contentId, { answers: [0] }));
    });
}

/**
 * Stands in for H5P.init with iframe embeds: like h5p.js, it writes the
 * document of each iframe in the root that isn't initialized yet. The H5P core
 * inside the iframe then creates the instance and signals it on the parent's
 * externalDispatcher once its scripts are loaded, which happens later.
 */
function initIframeContent(root: HTMLElement): void {
    root.querySelectorAll<HTMLIFrameElement>(
        'iframe.h5p-iframe:not(.h5p-initialized)'
    ).forEach((iframe) => {
        iframe.classList.add('h5p-initialized');
        const { contentId } = iframe.dataset;
        iframe.contentDocument.open();
        iframe.contentDocument.write(
            `<div class="h5p-content" data-content-id="${contentId}"></div>`
        );
        iframe.contentDocument.close();
        const iframeWindow = iframe.contentWindow as any;
        setTimeout(() => {
            iframeWindow.H5P = {
                instances: [instance(contentId, { answers: [0] })]
            };
            window.H5P.externalDispatcher.trigger('initialized');
        });
    });
}

/**
 * Creates a player that loads content through the given callback and adds it
 * to the page.
 */
function addPlayer(
    contentId: string,
    loadContent: (contentId: string) => Promise<IPlayerModel> = async (id) =>
        playerModel(id)
): any {
    const player = document.createElement('h5p-player') as any;
    player.setAttribute('content-id', contentId);
    document.body.appendChild(player);
    player.loadContentCallback = vi.fn(loadContent);
    return player;
}

/**
 * Puts the component in the state it is in once H5P has initialized the
 * content, without loading h5p.js.
 */
function showing(player: HTMLElement, running: IH5PInstance): void {
    (player as any).h5pInstanceInternal = running;
    (player as any).h5pObjectInternal = window.H5P;
}

describe('H5PPlayerComponent', () => {
    beforeAll(() => {
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe(): void {}
                disconnect(): void {}
            }
        );
        defineElements('h5p-player');
    });

    beforeEach(() => {
        delete window.H5PIntegration;
        const listeners = new Map<string, Set<(event?: any) => void>>();
        window.H5P = {
            instances: [],
            init: vi.fn(),
            externalDispatcher: {
                on: vi.fn((name: string, listener: () => void) => {
                    if (!listeners.has(name)) {
                        listeners.set(name, new Set());
                    }
                    listeners.get(name).add(listener);
                }),
                off: vi.fn((name: string, listener: () => void) => {
                    listeners.get(name)?.delete(listener);
                }),
                trigger: (name: string) => {
                    listeners.get(name)?.forEach((listener) => listener());
                }
            }
        } as any;
    });

    afterEach(async () => {
        // Removed players tear down in a microtask, which must run while this
        // test's window still exists.
        document.body.innerHTML = '';
        await Promise.resolve();
    });

    it('stops the content saving its state once the player is removed from the page', async () => {
        const player = document.createElement('h5p-player');
        document.body.appendChild(player);
        const running = instance('1', { answers: [0] });
        window.H5P.instances.push(running);
        showing(player, running);

        player.remove();
        await Promise.resolve();

        expect(running.getCurrentState()).toBeUndefined();
        expect(window.H5P.instances).not.toContain(running);
        expect((player as any).h5pInstance).toBeUndefined();
    });

    it('stops the previous content saving its state when another one is rendered', async () => {
        const player = document.createElement('h5p-player') as any;
        document.body.appendChild(player);
        player.loadContentCallback = vi.fn(async (contentId: string) =>
            playerModel(contentId)
        );
        const previous = instance('1', { answers: [0] });
        const unrelated = instance('3', { answers: [1] });
        window.H5P.instances.push(previous, unrelated);
        showing(player, previous);

        player.setAttribute('content-id', '2');
        await vi.waitFor(() => expect(window.H5P.init).toHaveBeenCalled());

        expect(previous.getCurrentState()).toBeUndefined();
        expect(window.H5P.instances).toEqual([unrelated]);
        expect(unrelated.getCurrentState()).toEqual({ answers: [1] });
    });

    it('stops the previous content saving its state when the next one fails to load', async () => {
        const player = document.createElement('h5p-player') as any;
        document.body.appendChild(player);
        player.loadContentCallback = vi.fn(async () => {
            throw new Error('offline');
        });
        const previous = instance('1', { answers: [0] });
        window.H5P.instances.push(previous);
        showing(player, previous);

        player.setAttribute('content-id', '2');
        await vi.waitFor(() =>
            expect(player.textContent).toContain('Error loading H5P content')
        );

        expect(previous.getCurrentState()).toBeUndefined();
        expect(window.H5P.instances).toEqual([]);
    });

    it('does not start content whose player was removed while it was loading', async () => {
        let resolveLoad: (model: IPlayerModel) => void;
        const player = addPlayer(
            '1',
            () =>
                new Promise((resolve) => {
                    resolveLoad = resolve;
                })
        );
        await vi.waitFor(() => expect(resolveLoad).toBeDefined());

        player.remove();
        await Promise.resolve();
        resolveLoad(playerModel('1'));
        await new Promise((resolve) => setTimeout(resolve));

        expect(window.H5P.init).not.toHaveBeenCalled();
        expect(window.H5P.instances).toEqual([]);
        expect(window.H5P.externalDispatcher.on).not.toHaveBeenCalled();
    });

    it('keeps only the latest render when the content changes while loading', async () => {
        const pending: ((model: IPlayerModel) => void)[] = [];
        const player = addPlayer(
            '1',
            () =>
                new Promise((resolve) => {
                    pending.push(resolve);
                })
        );
        await vi.waitFor(() => expect(pending).toHaveLength(1));
        player.setAttribute('content-id', '2');
        await vi.waitFor(() => expect(pending).toHaveLength(2));

        pending[1](playerModel('2'));
        await vi.waitFor(() => expect(window.H5P.init).toHaveBeenCalled());
        pending[0](playerModel('1'));
        await new Promise((resolve) => setTimeout(resolve));

        expect(window.H5P.init).toHaveBeenCalledTimes(1);
        expect(player.querySelector('.h5p-content').dataset.contentId).toEqual(
            '2'
        );
    });

    it('only stops its own content when two players show the same content', async () => {
        vi.mocked(window.H5P.init).mockImplementation(initDivContent);
        const first = addPlayer('1');
        await vi.waitFor(() => expect(first.h5pInstance).toBeDefined());
        const second = addPlayer('1');
        await vi.waitFor(() => expect(second.h5pInstance).toBeDefined());
        const [firstInstance, secondInstance] = window.H5P.instances;

        expect(first.h5pInstance).toBe(firstInstance);
        expect(second.h5pInstance).toBe(secondInstance);

        second.remove();
        await Promise.resolve();

        expect(secondInstance.getCurrentState()).toBeUndefined();
        expect(firstInstance.getCurrentState()).toEqual({ answers: [0] });
        expect(window.H5P.instances).toEqual([firstInstance]);
    });

    it('keeps the content running when the player is moved', async () => {
        vi.mocked(window.H5P.init).mockImplementation(initDivContent);
        const player = addPlayer('1');
        await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());
        const running = player.h5pInstance;
        const otherParent = document.createElement('div');
        document.body.appendChild(otherParent);

        otherParent.appendChild(player);
        await Promise.resolve();

        expect(player.h5pInstance).toBe(running);
        expect(running.getCurrentState()).toEqual({ answers: [0] });
        expect(window.H5P.instances).toEqual([running]);
        expect(
            player.querySelectorAll('.h5p-player-component-root')
        ).toHaveLength(1);
        expect(player.loadContentCallback).toHaveBeenCalledTimes(1);
    });

    it('renders the content again when a removed player is added back', async () => {
        vi.mocked(window.H5P.init).mockImplementation(initDivContent);
        const player = addPlayer('1');
        await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());
        const retired = player.h5pInstance;

        player.remove();
        await Promise.resolve();
        document.body.appendChild(player);
        await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());

        expect(player.loadContentCallback).toHaveBeenCalledTimes(2);
        expect(player.h5pInstance).not.toBe(retired);
        expect(window.H5P.instances).toEqual([player.h5pInstance]);
        expect(player.h5pInstance.getCurrentState()).toEqual({
            answers: [0]
        });
        expect(
            player.querySelectorAll('.h5p-player-component-root')
        ).toHaveLength(1);
    });

    it('keeps the content of a player that replaces another one with the same content', async () => {
        vi.mocked(window.H5P.init).mockImplementation(initDivContent);
        const previous = addPlayer('1');
        await vi.waitFor(() => expect(previous.h5pInstance).toBeDefined());

        // A host application that swaps players adds the new one and removes
        // the old one in the same task. The new player registers its content
        // before the old one has torn down.
        const next = addPlayer('1');
        previous.remove();
        await vi.waitFor(() => expect(next.h5pInstance).toBeDefined());

        expect(window.H5PIntegration.contents['cid-1']).toBeDefined();
        expect(window.H5P.instances).toEqual([next.h5pInstance]);
    });

    it('keeps the data of content that another player still shows', async () => {
        vi.mocked(window.H5P.init).mockImplementation(initDivContent);
        const first = addPlayer('1');
        await vi.waitFor(() => expect(first.h5pInstance).toBeDefined());
        const second = addPlayer('1');
        await vi.waitFor(() => expect(second.h5pInstance).toBeDefined());

        // h5p.js reads and writes the content's entry in
        // H5PIntegration.contents while the content runs (user data).
        second.setAttribute('content-id', '2');
        await vi.waitFor(() =>
            expect(second.h5pInstance?.contentId).toEqual('2')
        );
        expect(window.H5PIntegration.contents['cid-1']).toBeDefined();

        first.remove();
        await Promise.resolve();
        expect(window.H5PIntegration.contents['cid-1']).toBeUndefined();
        expect(window.H5PIntegration.contents['cid-2']).toBeDefined();
    });

    it('renders the content again when the player is added back and the server model was cached', async () => {
        vi.mocked(window.H5P.init).mockImplementation(initDivContent);
        const cachedModel = playerModel('1');
        const player = addPlayer('1', async () => cachedModel);
        await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());

        player.remove();
        await Promise.resolve();
        expect(window.H5PIntegration.contents['cid-1']).toBeUndefined();
        expect(cachedModel.integration.contents['cid-1']).toBeDefined();

        document.body.appendChild(player);
        await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());

        expect(player.loadContentCallback).toHaveBeenCalledTimes(2);
        expect(window.H5P.instances).toEqual([player.h5pInstance]);
    });

    it('renders an iframe embed again when moving the player discarded its document', async () => {
        vi.mocked(window.H5P.init).mockImplementation(initIframeContent);
        const player = addPlayer('1', async (id) => playerModel(id, 'iframe'));
        await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());
        const discarded = player.h5pInstance;
        const otherParent = document.createElement('div');
        document.body.appendChild(otherParent);

        // Browsers discard the document of an iframe that is moved in the DOM
        // and load a blank one instead.
        otherParent.appendChild(player);
        await vi.waitFor(() => expect(player.h5pInstance).not.toBe(discarded));
        await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());

        const iframe = player.querySelector('iframe.h5p-iframe');
        expect(player.loadContentCallback).toHaveBeenCalledTimes(2);
        expect(player.h5pInstance.getCurrentState()).toEqual({
            answers: [0]
        });
        expect(discarded.getCurrentState()).toBeUndefined();
        expect(iframe.contentWindow.H5P.instances).toEqual([
            player.h5pInstance
        ]);
        expect(
            iframe.contentDocument.querySelector('.h5p-content')
        ).not.toBeNull();
        expect(player.querySelectorAll('iframe')).toHaveLength(1);
    });
});
