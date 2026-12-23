import merge from 'deepmerge';
import type { IIntegration } from '@lumieducation/h5p-server';

import type { IH5P, IH5PInstance } from './h5p-types';

/**
 * Merges the new IIntegration object with the global one.
 *
 * The global object never shares objects with newIntegration: h5p.js changes
 * the global object (e.g. the user data of content) and the players remove
 * content from it, which must not change an object the caller might use again,
 * like a player model it cached.
 * @param newIntegration
 * @param contentId
 */
export function mergeH5PIntegration(
    newIntegration: IIntegration,
    contentId: string
): void {
    // deepmerge clones everything it merges into the empty object
    const integration = merge<IIntegration>({}, newIntegration);
    if (!window.H5PIntegration) {
        window.H5PIntegration = integration;
        return;
    }
    if (
        contentId &&
        integration.contents &&
        integration.contents[`cid-${contentId}`]
    ) {
        if (!window.H5PIntegration.contents) {
            window.H5PIntegration.contents = {};
        }
        window.H5PIntegration.contents[`cid-${contentId}`] =
            integration.contents[`cid-${contentId}`];
    }

    // We don't merge content object information, as there might be issues with
    // this.
    delete integration.contents;

    window.H5PIntegration = merge(window.H5PIntegration, integration);
}

/**
 * The players that show each content (by content id), or that registered it
 * and are about to show it.
 */
const contentHolders = new Map<string, Set<object>>();

/**
 * Records that the holder shows the content, or is about to, so that the
 * content's entry in the global H5PIntegration object is kept until the holder
 * releases it.
 * @param contentId
 * @param holder the player showing the content
 */
export function holdContent(contentId: string, holder: object): void {
    let holders = contentHolders.get(contentId);
    if (!holders) {
        holders = new Set();
        contentHolders.set(contentId, holders);
    }
    holders.add(holder);
}

/**
 * Records that the holder no longer shows the content, and removes the
 * content's entry from the global H5PIntegration object once no holder is
 * left.
 *
 * Several players can show the same content, and h5p.js reads and writes the
 * entry while the content runs (e.g. its user data), so it must stay as long as
 * any of them needs it.
 * @param contentId
 * @param holder the player that showed the content
 */
export function releaseContent(contentId: string, holder: object): void {
    const holders = contentHolders.get(contentId);
    holders?.delete(holder);
    if (holders?.size) {
        return;
    }
    contentHolders.delete(contentId);
    if (window.H5PIntegration?.contents) {
        delete window.H5PIntegration.contents[`cid-${contentId}`];
    }
}

/**
 * Saves the state of an instance the way h5p.js's autosave does, if the
 * content type supports it and saving is enabled. h5p.js only sends the state
 * if it differs from the one it saved last.
 *
 * It uses the H5P object of this window, not the one the instance runs in: the
 * document of an iframe embed may already be discarded, e.g. when the player
 * was moved.
 */
function saveCurrentState(instance: IH5PInstance): void {
    if (
        window.H5PIntegration?.saveFreq === false ||
        typeof instance.getCurrentState !== 'function' ||
        typeof window.H5P?.setUserData !== 'function'
    ) {
        return;
    }
    let state: unknown;
    try {
        state = instance.getCurrentState();
    } catch (error) {
        // The content may fail to compute its state once its DOM is gone. The
        // state then stays as it was saved last.
        console.warn(
            `Could not get the state of content ${instance.contentId} to save it:`,
            error
        );
        return;
    }
    if (state !== undefined) {
        window.H5P.setUserData(instance.contentId, 'state', state, {
            deleteOnChange: true
        });
    }
}

/**
 * Stops an H5P instance from saving its user state and removes it from the
 * list of running instances, after saving the state it hasn't saved yet.
 *
 * h5p.js saves the state of every instance that implements getCurrentState on
 * a timer it never clears (H5PIntegration.saveFreq), and again on unload and
 * pagehide for every entry of H5P.instances. Removing the DOM of div embeds
 * doesn't stop either, so a player that was removed or re-rendered keeps
 * posting the state it last had: it overwrites the state saved by a new player
 * of the same content, or state the host application deleted on purpose.
 *
 * h5p.js skips an instance whose getCurrentState returns undefined, so that is
 * what the retired instance reports from now on. Before that, the instance
 * saves its current state once, as h5p.js would have on its next autosave
 * (which runs a few seconds after the user made progress, so recent progress
 * would otherwise be lost).
 *
 * Call it while the content's entry in H5PIntegration.contents still exists:
 * h5p.js keeps the state it saved last there.
 * @param h5pObject the H5P object the instance runs in (the iframe's H5P
 * object for iframe embeds)
 * @param instance the instance to retire; nothing happens if undefined
 */
export function retireInstance(
    h5pObject: IH5P | undefined,
    instance: IH5PInstance | undefined
): void {
    if (!instance) {
        return;
    }
    saveCurrentState(instance);
    instance.getCurrentState = (): undefined => undefined;

    const instances = h5pObject?.instances;
    if (Array.isArray(instances)) {
        const index = instances.indexOf(instance);
        if (index !== -1) {
            instances.splice(index, 1);
        }
    }
}
