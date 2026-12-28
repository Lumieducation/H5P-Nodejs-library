import { expect, Locator } from '@playwright/test';

/**
 * Replaces the value of a CKEditor-backed rich text field in the H5P editor.
 *
 * `standIn` must resolve to the `.ckeditor` contenteditable element itself
 * (not a wrapper). That element is only a stand-in: focusing it makes the H5P
 * editor create a CKEditor instance, which takes the focus, hides the element
 * and puts its own editable next to it. This happens asynchronously (and on
 * its own in element sub-forms, see `EditorPage.addSlideElement()`), so
 * filling the stand-in directly races against it: the text can end up in
 * another field or in front of the old value. The text is therefore typed
 * into CKEditor's editable once that has taken over.
 *
 * Do not click the element before filling it - CKEditor shows an "important
 * description" helper overlay on click that can cover the element and make it
 * fail Playwright's actionability check.
 */
export default async function fillRichText(
    standIn: Locator,
    text: string
): Promise<void> {
    const editable = standIn
        .locator('xpath=following-sibling::div[contains(@class, "ck-editor")]')
        .locator('.ck-editor__editable');
    await standIn.or(editable).filter({ visible: true }).waitFor();
    if (await standIn.isVisible()) {
        await standIn.focus();
        // CKEditor focuses its editable as the last step of its setup
        await expect(editable).toBeFocused();
    }
    await editable.fill(text);
    await expect(editable).toHaveText(text);
}
