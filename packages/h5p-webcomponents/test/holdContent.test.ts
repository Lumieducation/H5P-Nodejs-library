// @vitest-environment jsdom
import type { IIntegration } from '@lumieducation/h5p-server';

import { holdContent, releaseContent } from '../src/h5p-utils';

describe('holdContent and releaseContent', () => {
    beforeEach(() => {
        window.H5PIntegration = {
            contents: { 'cid-1': {}, 'cid-2': {} }
        } as unknown as IIntegration;
    });

    it('removes the content once its only holder releases it', () => {
        const player = {};
        holdContent('1', player);

        releaseContent('1', player);

        expect(Object.keys(window.H5PIntegration.contents)).toEqual(['cid-2']);
    });

    it('keeps the content until the last of its holders releases it', () => {
        const first = {};
        const second = {};
        holdContent('1', first);
        holdContent('1', second);

        releaseContent('1', first);
        expect(window.H5PIntegration.contents['cid-1']).toBeDefined();

        releaseContent('1', second);
        expect(window.H5PIntegration.contents['cid-1']).toBeUndefined();
    });

    it('counts a holder once however often it holds the content', () => {
        const player = {};
        holdContent('1', player);
        holdContent('1', player);

        releaseContent('1', player);

        expect(window.H5PIntegration.contents['cid-1']).toBeUndefined();
    });

    it('keeps the content when a player that does not hold it releases it', () => {
        const holder = {};
        holdContent('1', holder);

        releaseContent('1', {});

        expect(window.H5PIntegration.contents['cid-1']).toBeDefined();
        releaseContent('1', holder);
    });

    it('works without a global H5PIntegration object', () => {
        delete window.H5PIntegration;
        const player = {};
        holdContent('1', player);

        expect(() => releaseContent('1', player)).not.toThrow();
    });
});
