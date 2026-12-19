// @vitest-environment jsdom
import type { IIntegration } from '@lumieducation/h5p-server';

import { retireInstance } from '../src/h5p-utils';
import type { IH5P, IH5PInstance } from '../src/h5p-types';

function instance(state: unknown): IH5PInstance {
    return {
        contentId: '1',
        contentData: { metadata: {}, standalone: false },
        params: {},
        trigger: () => undefined,
        getCurrentState: () => state
    };
}

/**
 * What h5p.js does on each autosave tick and on unload: it saves the state of
 * every instance whose getCurrentState returns something.
 */
function saveLikeH5pJs(instances: IH5PInstance[]): unknown[] {
    return instances
        .map((i) => i.getCurrentState?.())
        .filter((state) => state !== undefined);
}

describe('retireInstance', () => {
    beforeEach(() => {
        window.H5PIntegration = {
            saveFreq: 30,
            contents: { 'cid-1': {} }
        } as unknown as IIntegration;
        window.H5P = { instances: [], setUserData: vi.fn() } as any;
    });

    it('makes the instance report no state, so h5p.js saves nothing for it', () => {
        const retired = instance({ answers: [0] });

        retireInstance({ instances: [retired] } as IH5P, retired);

        expect(retired.getCurrentState()).toBeUndefined();
        expect(saveLikeH5pJs([retired])).toEqual([]);
    });

    it('removes the instance from H5P.instances and leaves the others alone', () => {
        const retired = instance({ answers: [0] });
        const other = instance({ answers: [1] });
        const h5pObject = { instances: [retired, other] } as IH5P;

        retireInstance(h5pObject, retired);

        expect(h5pObject.instances).toEqual([other]);
        expect(saveLikeH5pJs(h5pObject.instances)).toEqual([{ answers: [1] }]);
    });

    it('silences an instance that is no longer listed', () => {
        const retired = instance({ answers: [0] });

        retireInstance({ instances: [] } as IH5P, retired);

        expect(retired.getCurrentState()).toBeUndefined();
    });

    it('works without an H5P object, e.g. when the iframe is already gone', () => {
        const retired = instance({ answers: [0] });

        retireInstance(undefined, retired);

        expect(retired.getCurrentState()).toBeUndefined();
    });

    it('does nothing without an instance', () => {
        const h5pObject = { instances: [instance({})] } as IH5P;

        expect(() => retireInstance(h5pObject, undefined)).not.toThrow();
        expect(h5pObject.instances).toHaveLength(1);
        expect(window.H5P.setUserData).not.toHaveBeenCalled();
    });

    describe('saving the state before retiring', () => {
        it('saves the current state once, as the next autosave of h5p.js would', () => {
            const retired = instance({ answers: [0] });

            retireInstance(window.H5P, retired);

            expect(window.H5P.setUserData).toHaveBeenCalledTimes(1);
            expect(window.H5P.setUserData).toHaveBeenCalledWith(
                '1',
                'state',
                { answers: [0] },
                { deleteOnChange: true }
            );
        });

        it('saves through the H5P object of the page, as the iframe of the instance may be gone', () => {
            const iframeH5P = { instances: [], setUserData: vi.fn() } as any;

            retireInstance(iframeH5P, instance({ answers: [0] }));

            expect(iframeH5P.setUserData).not.toHaveBeenCalled();
            expect(window.H5P.setUserData).toHaveBeenCalledTimes(1);
        });

        it('saves nothing when saving the state is disabled', () => {
            window.H5PIntegration.saveFreq = false;

            retireInstance(window.H5P, instance({ answers: [0] }));

            expect(window.H5P.setUserData).not.toHaveBeenCalled();
        });

        it('saves nothing when the content has no state', () => {
            const withoutState = instance(undefined);
            const withoutSupport = instance({});
            delete withoutSupport.getCurrentState;

            retireInstance(window.H5P, withoutState);
            retireInstance(window.H5P, withoutSupport);

            expect(window.H5P.setUserData).not.toHaveBeenCalled();
        });

        it('still retires the instance when the content fails to compute its state', () => {
            const warn = vi
                .spyOn(console, 'warn')
                .mockImplementation(() => undefined);
            const broken = instance({});
            broken.getCurrentState = () => {
                throw new Error('DOM is gone');
            };
            const h5pObject = { instances: [broken] } as IH5P;

            expect(() => retireInstance(h5pObject, broken)).not.toThrow();

            expect(window.H5P.setUserData).not.toHaveBeenCalled();
            expect(broken.getCurrentState()).toBeUndefined();
            expect(h5pObject.instances).toEqual([]);
            expect(warn).toHaveBeenCalled();
            warn.mockRestore();
        });

        it('saves nothing when h5p.js is not loaded in the page', () => {
            window.H5P = {} as any;

            expect(() =>
                retireInstance(undefined, instance({ answers: [0] }))
            ).not.toThrow();
        });
    });
});
