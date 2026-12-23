import { afterEach, describe, expect, it, vi } from 'vitest';

async function setup() {
    // Only the template and content-id getter need DOM support for save().
    vi.stubGlobal(
        'HTMLElement',
        class extends EventTarget {
            public getAttribute() {
                return 'existing';
            }
        }
    );
    vi.stubGlobal('document', { createElement: () => ({}) });
    const { H5PEditorComponent } = await import('../src/h5p-editor');
    const component = new H5PEditorComponent();
    const editor = {
        getParams: vi.fn(() => ({ params: {} })),
        isMainTitleSet: vi.fn(() => true),
        getContent: vi.fn((submit) =>
            submit({ library: 'Example 1.0', params: '{}' })
        )
    };
    Object.assign(component, { editorInstance: editor });
    const save = vi
        .fn()
        .mockResolvedValue({ contentId: 'existing', metadata: {} });
    component.saveContentCallback = save;
    const validation = vi.fn();
    const saved = vi.fn();
    const failure = vi.fn();
    component.addEventListener('validation-error', validation);
    component.addEventListener('saved', saved);
    component.addEventListener('save-error', failure);
    return { component, editor, save, validation, saved, failure };
}

describe('H5PEditorComponent.save parameter validation', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('reports a parameter read exception once and allows a later save', async () => {
        const { component, editor, save, validation, saved, failure } =
            await setup();
        const cause = new TypeError('incomplete form');
        editor.getParams.mockImplementationOnce(() => {
            throw cause;
        });

        await expect(component.save()).rejects.toMatchObject({
            message: 'validation-error: Could not read the editor parameters.',
            cause
        });
        expect(validation).toHaveBeenCalledTimes(1);
        expect(validation.mock.calls[0][0].detail.message).toBe(
            'Could not read the editor parameters.'
        );
        expect(editor.getContent).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
        expect(saved).not.toHaveBeenCalled();
        expect(failure).not.toHaveBeenCalled();

        await expect(component.save()).resolves.toMatchObject({
            contentId: 'existing'
        });
        expect(save).toHaveBeenCalledTimes(1);
        expect(saved).toHaveBeenCalledTimes(1);
        expect(validation).toHaveBeenCalledTimes(1);
    });

    it('uses the existing validation path when the selector returns nothing', async () => {
        const { component, editor, save, validation } = await setup();
        editor.getParams.mockReturnValueOnce(undefined);

        await expect(component.save()).rejects.toThrow(
            'The parameters entered by the user are invalid.'
        );
        expect(validation).toHaveBeenCalledTimes(1);
        expect(editor.isMainTitleSet).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });
});
