// @vitest-environment jsdom
import type { IPlayerModel } from '@lumieducation/h5p-server';

import { defineElements } from '../src';
import { addScripts } from '../src/dom-utils';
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
            saveFreq: 30,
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

function deferred<T>(): {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (error: Error) => void;
} {
    let resolve: (value: T) => void;
    let reject: (error: Error) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function xAPIEvent(contentId: string): any {
    return {
        data: {
            statement: {
                object: {
                    definition: {
                        extensions: {
                            'http://h5p.org/x-api/h5p-local-content-id':
                                contentId
                        }
                    }
                }
            }
        }
    };
}

/**
 * Stands in for H5P.init with div embeds: creates an instance for each content
 * element in the root that isn't initialized yet, synchronously, and signals
 * it on the externalDispatcher, like h5p.js does. Like h5p.js, it skips
 * content that has no entry in H5PIntegration.contents.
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
        window.H5P.externalDispatcher.trigger('initialized');
    });
}

/**
 * The H5P cores inside iframes that have been written but haven't loaded their
 * scripts yet. See startIframeContent.
 */
let pendingIframeContent: (() => void)[] = [];

/**
 * Stands in for H5P.init with iframe embeds: like h5p.js, it writes the
 * document of each iframe in the root that isn't initialized yet. The H5P core
 * inside the iframe creates the instance once its scripts are loaded, which
 * happens later: see startIframeContent.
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
        pendingIframeContent.push(() => {
            iframeWindow.H5P = {
                instances: [instance(contentId, { answers: [0] })]
            };
            // The H5P core in the iframe forwards this to the parent's
            // externalDispatcher.
            window.H5P.externalDispatcher.trigger('initialized');
        });
    });
}

/**
 * Lets the H5P cores in the iframes written so far create their instances,
 * after waiting for at least one iframe to be written.
 */
async function startIframeContent(): Promise<void> {
    await vi.waitFor(() => expect(pendingIframeContent).not.toHaveLength(0));
    const starts = pendingIframeContent;
    pendingIframeContent = [];
    starts.forEach((start) => start());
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
 * Adds a player showing a div embed and waits until H5P has created its
 * instance.
 */
async function addShownPlayer(contentId: string): Promise<any> {
    const player = addPlayer(contentId);
    await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());
    return player;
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
        pendingIframeContent = [];
        const listeners = new Map<string, Set<(event?: any) => void>>();
        window.H5P = {
            instances: [],
            init: vi.fn(initDivContent),
            // h5p.js keeps the state it saved last in the content's entry.
            setUserData: vi.fn((contentId: string) => {
                expect(
                    window.H5PIntegration.contents[`cid-${contentId}`]
                ).toBeDefined();
            }),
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
                trigger: (name: string, event?: any) => {
                    listeners.get(name)?.forEach((listener) => listener(event));
                }
            }
        } as any;
    });

    afterEach(async () => {
        // Removed players tear down in a microtask, which must run while this
        // test's window still exists.
        document.body.innerHTML = '';
        await Promise.resolve();
        vi.mocked(addScripts).mockReset();
        vi.mocked(addScripts).mockImplementation(async () => undefined);
    });

    describe('saving the user state', () => {
        it('stops the content saving its state once the player is removed from the page', async () => {
            const player = await addShownPlayer('1');
            const running = player.h5pInstance;

            player.remove();
            await Promise.resolve();

            expect(running.getCurrentState()).toBeUndefined();
            expect(window.H5P.instances).not.toContain(running);
            expect(player.h5pInstance).toBeUndefined();
        });

        it('saves the state the content has not saved yet when the player is removed', async () => {
            const player = await addShownPlayer('1');

            player.remove();
            await Promise.resolve();

            expect(window.H5P.setUserData).toHaveBeenCalledTimes(1);
            expect(window.H5P.setUserData).toHaveBeenCalledWith(
                '1',
                'state',
                { answers: [0] },
                { deleteOnChange: true }
            );
        });

        it('stops the previous content saving its state when another one is rendered', async () => {
            const player = await addShownPlayer('1');
            const previous = player.h5pInstance;
            const unrelated = instance('3', { answers: [1] });
            window.H5P.instances.push(unrelated);

            player.setAttribute('content-id', '2');
            await vi.waitFor(() =>
                expect(player.h5pInstance?.contentId).toEqual('2')
            );

            expect(previous.getCurrentState()).toBeUndefined();
            expect(window.H5P.instances).toEqual([
                unrelated,
                player.h5pInstance
            ]);
            expect(unrelated.getCurrentState()).toEqual({ answers: [1] });
            expect(window.H5P.setUserData).toHaveBeenCalledTimes(1);
        });

        it('stops the previous content saving its state as soon as another render starts', async () => {
            const player = await addShownPlayer('1');
            const previous = player.h5pInstance;

            // E.g. the host application deleted the state on the server and
            // reloads the content: the previous content must not save its state
            // again while the server sends the new player model.
            player.loadContentCallback = vi.fn(
                () => deferred<IPlayerModel>().promise
            );

            expect(previous.getCurrentState()).toBeUndefined();
            expect(window.H5P.instances).toEqual([]);
            expect(window.H5P.setUserData).toHaveBeenCalledTimes(1);
        });

        it('stops the previous content saving its state when the next one fails to load', async () => {
            const player = await addShownPlayer('1');
            const previous = player.h5pInstance;

            player.loadContentCallback = vi.fn(async () => {
                throw new Error('offline');
            });
            await vi.waitFor(() =>
                expect(player.textContent).toContain(
                    'Error loading H5P content from server: offline'
                )
            );

            expect(previous.getCurrentState()).toBeUndefined();
            expect(window.H5P.instances).toEqual([]);
            expect(window.H5PIntegration.contents['cid-1']).toBeUndefined();
        });
    });

    describe('renders that overlap or outlive the player', () => {
        it('does not start content whose player was removed while it was loading', async () => {
            const load = deferred<IPlayerModel>();
            const player = addPlayer('1', () => load.promise);
            await vi.waitFor(() =>
                expect(player.loadContentCallback).toHaveBeenCalled()
            );

            player.remove();
            await Promise.resolve();
            load.resolve(playerModel('1'));
            await new Promise((resolve) => setTimeout(resolve));

            expect(window.H5P.init).not.toHaveBeenCalled();
            expect(window.H5P.instances).toEqual([]);
            expect(window.H5P.externalDispatcher.on).not.toHaveBeenCalled();
        });

        it('does not start content whose player was removed while its scripts were loading', async () => {
            const scripts = deferred<void>();
            vi.mocked(addScripts).mockImplementationOnce(() => scripts.promise);
            const player = addPlayer('1');
            await vi.waitFor(() => expect(addScripts).toHaveBeenCalled());
            expect(window.H5PIntegration.contents['cid-1']).toBeDefined();

            player.remove();
            await Promise.resolve();
            scripts.resolve();
            await new Promise((resolve) => setTimeout(resolve));

            expect(window.H5P.init).not.toHaveBeenCalled();
            expect(window.H5P.instances).toEqual([]);
            expect(window.H5PIntegration.contents['cid-1']).toBeUndefined();
        });

        it('shows no error for content whose player was removed while it was loading', async () => {
            const load = deferred<IPlayerModel>();
            const player = addPlayer('1', () => load.promise);
            await vi.waitFor(() =>
                expect(player.loadContentCallback).toHaveBeenCalled()
            );

            player.remove();
            await Promise.resolve();
            load.reject(new Error('offline'));
            await new Promise((resolve) => setTimeout(resolve));

            expect(player.textContent).not.toContain('Error');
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
            expect(
                player.querySelector('.h5p-content').dataset.contentId
            ).toEqual('2');
            expect(window.H5PIntegration.contents['cid-1']).toBeUndefined();
        });

        it('shows no error for a render that a newer one replaced', async () => {
            const first = deferred<IPlayerModel>();
            const player = addPlayer('1', () => first.promise);
            await vi.waitFor(() =>
                expect(player.loadContentCallback).toHaveBeenCalled()
            );

            player.loadContentCallback = vi.fn(async (id: string) =>
                playerModel(id)
            );
            await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());
            first.reject(new Error('offline'));
            await new Promise((resolve) => setTimeout(resolve));

            expect(player.textContent).not.toContain('Error');
            expect(player.h5pInstance).toBeDefined();
        });

        it('cancels a pending render when the callback is removed', async () => {
            const load = deferred<IPlayerModel>();
            const player = addPlayer('1', () => load.promise);
            await vi.waitFor(() =>
                expect(player.loadContentCallback).toHaveBeenCalled()
            );

            player.loadContentCallback = undefined;
            load.resolve(playerModel('1'));
            await new Promise((resolve) => setTimeout(resolve));

            expect(window.H5P.init).not.toHaveBeenCalled();
        });

        it('does not load content while the player is not on the page', async () => {
            const player = document.createElement('h5p-player') as any;
            player.loadContentCallback = vi.fn(async (id: string) =>
                playerModel(id)
            );
            player.setAttribute('content-id', '1');
            player.setAttribute('context-id', 'a');
            await new Promise((resolve) => setTimeout(resolve));
            expect(player.loadContentCallback).not.toHaveBeenCalled();

            document.body.appendChild(player);
            await vi.waitFor(() => expect(player.h5pInstance).toBeDefined());

            expect(player.loadContentCallback).toHaveBeenCalledTimes(1);
            expect(player.loadContentCallback).toHaveBeenCalledWith(
                '1',
                'a',
                null,
                false
            );
        });
    });

    describe('moving, removing and adding back', () => {
        it('keeps the content running when the player is moved', async () => {
            const player = await addShownPlayer('1');
            const running = player.h5pInstance;
            const otherParent = document.createElement('div');
            document.body.appendChild(otherParent);

            otherParent.appendChild(player);
            await Promise.resolve();

            expect(player.h5pInstance).toBe(running);
            expect(running.getCurrentState()).toEqual({ answers: [0] });
            expect(window.H5P.instances).toEqual([running]);
            expect(window.H5P.setUserData).not.toHaveBeenCalled();
            expect(
                player.querySelectorAll('.h5p-player-component-root')
            ).toHaveLength(1);
            expect(player.loadContentCallback).toHaveBeenCalledTimes(1);
        });

        it('renders the content again when a removed player is added back', async () => {
            const player = await addShownPlayer('1');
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

        it('renders the content again when the player is added back and the server model was cached', async () => {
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

        it('forgets the content once the player is removed', async () => {
            const error = vi
                .spyOn(console, 'error')
                .mockImplementation(() => undefined);
            const player = await addShownPlayer('1');

            player.remove();
            await Promise.resolve();

            expect(player.h5pInstance).toBeUndefined();
            expect(player.h5pObject).toBeUndefined();
            expect(player.h5pWindow).toBeUndefined();
            expect(player.getCopyrightHtml()).toBeUndefined();
            expect(() => player.showCopyright()).not.toThrow();
            error.mockRestore();
        });
    });

    describe('players showing the same content', () => {
        it('only stops its own content when two players show the same content', async () => {
            const first = await addShownPlayer('1');
            const second = await addShownPlayer('1');
            const [firstInstance, secondInstance] = window.H5P.instances;

            expect(first.h5pInstance).toBe(firstInstance);
            expect(second.h5pInstance).toBe(secondInstance);

            second.remove();
            await Promise.resolve();

            expect(secondInstance.getCurrentState()).toBeUndefined();
            expect(firstInstance.getCurrentState()).toEqual({ answers: [0] });
            expect(window.H5P.instances).toEqual([firstInstance]);
        });

        it('keeps the content of a player that replaces another one with the same content', async () => {
            const previous = await addShownPlayer('1');

            // A host application that swaps players adds the new one and
            // removes the old one in the same task. The new player registers
            // its content before the old one has torn down.
            const next = addPlayer('1');
            previous.remove();
            await vi.waitFor(() => expect(next.h5pInstance).toBeDefined());

            expect(window.H5PIntegration.contents['cid-1']).toBeDefined();
            expect(window.H5P.instances).toEqual([next.h5pInstance]);
        });

        it('keeps the data of content that another player still shows', async () => {
            const first = await addShownPlayer('1');
            const second = await addShownPlayer('1');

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
    });

    describe('iframe embeds', () => {
        beforeEach(() => {
            vi.mocked(window.H5P.init).mockImplementation(initIframeContent);
        });

        it('makes the instance in its iframe available once it is initialized', async () => {
            const initialized = vi.fn();
            const player = document.createElement('h5p-player') as any;
            player.addEventListener('initialized', initialized);
            player.setAttribute('content-id', '1');
            document.body.appendChild(player);
            player.loadContentCallback = async (id: string) =>
                playerModel(id, 'iframe');

            await startIframeContent();

            const iframe = player.querySelector('iframe.h5p-iframe');
            expect(player.h5pInstance).toBe(
                iframe.contentWindow.H5P.instances[0]
            );
            expect(player.h5pObject).toBe(iframe.contentWindow.H5P);
            expect(player.h5pWindow).toBe(iframe.contentWindow);
            expect(initialized).toHaveBeenCalledTimes(1);
            expect(initialized.mock.calls[0][0].detail).toEqual({
                contentId: '1'
            });
        });

        it('takes the instance in its own iframe when two players show the same content', async () => {
            const first = addPlayer('1', async (id) =>
                playerModel(id, 'iframe')
            );
            const second = addPlayer('1', async (id) =>
                playerModel(id, 'iframe')
            );
            await vi.waitFor(() =>
                expect(pendingIframeContent).toHaveLength(2)
            );

            await startIframeContent();

            const [firstIframe, secondIframe] = [first, second].map((p) =>
                p.querySelector('iframe.h5p-iframe')
            );
            expect(first.h5pInstance).toBe(
                firstIframe.contentWindow.H5P.instances[0]
            );
            expect(second.h5pInstance).toBe(
                secondIframe.contentWindow.H5P.instances[0]
            );
            expect(first.h5pInstance).not.toBe(second.h5pInstance);
        });

        it('ignores the initialization of iframe content it no longer shows', async () => {
            const initialized = vi.fn();
            const player = addPlayer('1', async (id) =>
                playerModel(id, 'iframe')
            );
            player.addEventListener('initialized', initialized);
            await vi.waitFor(() =>
                expect(pendingIframeContent).toHaveLength(1)
            );

            // The content changes before the iframe of the previous one has
            // initialized.
            player.loadContentCallback = vi.fn(
                () => deferred<IPlayerModel>().promise
            );
            player.setAttribute('content-id', '2');
            await startIframeContent();

            expect(player.h5pInstance).toBeUndefined();
            expect(initialized).not.toHaveBeenCalled();
        });

        it('renders the content again when moving the player discarded the document of its iframe', async () => {
            const player = addPlayer('1', async (id) =>
                playerModel(id, 'iframe')
            );
            await startIframeContent();
            const discarded = player.h5pInstance;
            const otherParent = document.createElement('div');
            document.body.appendChild(otherParent);

            // Browsers discard the document of an iframe that is moved in the
            // DOM and load a blank one instead.
            otherParent.appendChild(player);
            await startIframeContent();

            const iframe = player.querySelector('iframe.h5p-iframe');
            expect(player.loadContentCallback).toHaveBeenCalledTimes(2);
            expect(player.h5pInstance).not.toBe(discarded);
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

    describe('events', () => {
        it('tells the host application when the content is initialized', async () => {
            const initialized = vi.fn();
            const player = document.createElement('h5p-player') as any;
            player.addEventListener('initialized', initialized);
            player.setAttribute('content-id', '1');
            document.body.appendChild(player);
            player.loadContentCallback = async (id: string) => playerModel(id);

            await vi.waitFor(() => expect(initialized).toHaveBeenCalled());

            expect(initialized).toHaveBeenCalledTimes(1);
            expect(initialized.mock.calls[0][0].detail).toEqual({
                contentId: '1'
            });
            expect(player.h5pInstance).toBe(window.H5P.instances[0]);
        });

        it('relays the xAPI events of its content', async () => {
            const player = await addShownPlayer('1');
            const xAPI = vi.fn();
            player.addEventListener('xAPI', xAPI);

            window.H5P.externalDispatcher.trigger('xAPI', xAPIEvent('1'));
            window.H5P.externalDispatcher.trigger('xAPI', xAPIEvent('2'));

            expect(xAPI).toHaveBeenCalledTimes(1);
            expect(xAPI.mock.calls[0][0].detail.context).toEqual({
                contentId: '1'
            });
        });

        it('stops relaying xAPI events once the content failed to load', async () => {
            const player = await addShownPlayer('1');
            const xAPI = vi.fn();
            player.addEventListener('xAPI', xAPI);

            player.loadContentCallback = vi.fn(async () => {
                throw new Error('offline');
            });
            await vi.waitFor(() =>
                expect(player.textContent).toContain('Error')
            );
            window.H5P.externalDispatcher.trigger('xAPI', xAPIEvent('1'));

            expect(xAPI).not.toHaveBeenCalled();
        });

        it('stops relaying xAPI events once the player is removed', async () => {
            const player = await addShownPlayer('1');
            const xAPI = vi.fn();
            player.addEventListener('xAPI', xAPI);

            player.remove();
            await Promise.resolve();
            window.H5P.externalDispatcher.trigger('xAPI', xAPIEvent('1'));

            expect(xAPI).not.toHaveBeenCalled();
        });
    });
});
