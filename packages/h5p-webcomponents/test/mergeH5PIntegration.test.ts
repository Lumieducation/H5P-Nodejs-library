// @vitest-environment jsdom
import type { IIntegration } from '@lumieducation/h5p-server';

import { mergeH5PIntegration } from '../src/h5p-utils';

function integration(contentId: string): IIntegration {
    return {
        core: { scripts: ['core.js'], styles: ['core.css'] },
        contents: {
            [`cid-${contentId}`]: {
                jsonContent: '{}',
                contentUserData: [{ state: '{}' }]
            }
        }
    } as unknown as IIntegration;
}

describe('mergeH5PIntegration', () => {
    beforeEach(() => {
        delete window.H5PIntegration;
    });

    it('uses the first integration without sharing objects with it', () => {
        const first = integration('1');

        mergeH5PIntegration(first, '1');

        expect(window.H5PIntegration).toEqual(first);
        expect(window.H5PIntegration).not.toBe(first);
        expect(window.H5PIntegration.contents).not.toBe(first.contents);
        expect(window.H5PIntegration.contents['cid-1']).not.toBe(
            first.contents['cid-1']
        );
    });

    it('leaves the integration alone when the global one changes', () => {
        const first = integration('1');
        mergeH5PIntegration(first, '1');

        // What h5p.js does when content saves its user data, and what players
        // do when they no longer show content.
        (window.H5PIntegration.contents['cid-1'] as any).contentUserData[0] = {
            state: '{"answers":[0]}'
        };
        delete window.H5PIntegration.contents['cid-1'];

        expect(first).toEqual(integration('1'));
    });

    it('adds the content of later integrations without sharing it', () => {
        mergeH5PIntegration(integration('1'), '1');
        const second = integration('2');

        mergeH5PIntegration(second, '2');
        delete window.H5PIntegration.contents['cid-2'];

        expect(Object.keys(window.H5PIntegration.contents)).toEqual(['cid-1']);
        expect(second).toEqual(integration('2'));
    });
});
