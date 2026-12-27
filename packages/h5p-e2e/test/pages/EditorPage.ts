import { expect, FrameLocator, Locator, Page } from '@playwright/test';

/**
 * The `/h5p/new` and `/h5p/edit/:contentId` editor pages.
 *
 * The outer document (rendered by h5p-server's renderers/default.ts) hosts
 * the H5P editor client, which replaces `.h5p-editor` with an
 * `iframe.h5p-editor-iframe` (created by h5peditor-editor.js) that all editor
 * widgets render into. The save button (`#save-h5p`), however, lives on the
 * *outer* page, not inside the iframe.
 *
 * Selectors verified against h5p-editor-php-library 1.28.0 (H5P core) and
 * the H5P.Blanks 1.14 content type editor. See ../../SELECTORS.md.
 */
export default class EditorPage {
    public constructor(private readonly page: Page) {
        this.frame = page.frameLocator('.h5p-editor-iframe');
        this.saveButton = page.locator('#save-h5p');
        this.metadataOverlay = this.frame.locator(
            '.h5p-metadata-popup-overlay'
        );
    }

    public readonly frame: FrameLocator;

    public readonly saveButton: Locator;

    private readonly metadataOverlay: Locator;

    public async gotoNew(): Promise<void> {
        await this.page.goto('/h5p/new');
    }

    public async gotoEdit(contentId: string): Promise<void> {
        await this.page.goto(`/h5p/edit/${contentId}`);
    }

    /**
     * Chooses a content type from the H5P Hub tile list. Only works for
     * content types that are already installed (tiles for uninstalled types
     * show a "Get" button and require an install step first - see
     * `installContentTypeFromHub()`).
     */
    public async chooseContentType(label: string): Promise<void> {
        const tile = this.frame
            .locator('li.h5p-hub-media')
            .filter({ hasText: label });
        await tile.waitFor({ state: 'visible' });
        await tile.click();
    }

    /**
     * The Hub's "Create Content" tab search bar
     * (`aria-label="Search for content type to create"`). Two other search
     * bars exist on the same page - the "Create from OER Content" tab's
     * (`aria-label="Search for content from OER hub"`, a different feature:
     * downloading ready-made *content*, not installing a content *type*)
     * and, once the search field renders, none other - so this must be
     * scoped by label rather than by CSS class alone (both share
     * `.h5p-hub-search-bar`).
     */
    public hubSearchBar(): Locator {
        return this.frame.getByLabel('Search for content type to create');
    }

    public async searchHub(term: string): Promise<void> {
        await this.hubSearchBar().waitFor({ state: 'visible' });
        await this.hubSearchBar().fill(term);
    }

    public hubTile(label: string): Locator {
        return this.frame
            .locator('li.h5p-hub-media')
            .filter({ hasText: label });
    }

    /**
     * Installs a content type that is not yet present on the server via the
     * Hub tile's "Get" flow (`test/specs/content-hub.spec.ts`), then opens
     * its content form.
     *
     * Clicking an uninstalled tile opens a detail panel (screenshots,
     * license info, an "Install" button) in place of the tile list, not the
     * content form directly. Clicking "Install" downloads the package from
     * h5p.org and, once done, replaces the detail panel with a
     * "<Name> successfully installed!" confirmation and a "Use" button -
     * clicking that opens the content form directly (there is no need to
     * go back to the tile list and click the tile a second time).
     *
     * The caller must pass a type that is genuinely not installed yet:
     * `content-hub.spec.ts` resets library storage in its `beforeAll` and
     * seeds neither of the types it uses here, so the detail panel is the
     * only possible outcome of the tile click. A missing install button is
     * therefore a real failure (a Hub that never loaded, changed markup),
     * not a sign that the type was already installed - use
     * `chooseContentType()` for types that are.
     */
    public async installContentTypeFromHub(label: string): Promise<void> {
        const tile = this.hubTile(label);
        await tile.click();

        const installButton = this.frame.locator(
            '.h5p-hub-content-type-detail-button-bar button.h5p-hub-button-install'
        );
        await installButton.waitFor({ state: 'visible', timeout: 10_000 });
        await installButton.click();

        const useButton = this.frame.getByRole('button', { name: 'Use' });
        await useButton.waitFor({ state: 'visible', timeout: 45_000 });
        await useButton.click();

        await this.frame
            .locator('.field-name-extraTitle input')
            .waitFor({ state: 'visible' });
    }

    /**
     * Waits for the content type's main form to be ready. `fieldSelector`
     * identifies a field unique to that content type's semantics, e.g.
     * `.field-name-text .ckeditor` for H5P.Blanks' task description.
     */
    public async waitForContentForm(fieldSelector: string): Promise<void> {
        await this.frame.locator(fieldSelector).waitFor({ state: 'visible' });
    }

    /**
     * Fills the top-level "Title" field content types render directly on
     * their main form (`.field-name-extraTitle`, an "extra" title semantics
     * adds to every content type outside of `metadataSettings.disable`) -
     * distinct from `setTitle()`, which fills the Metadata popup's own
     * `.field-name-title` (Blanks and Course Presentation, per
     * `content-lifecycle.spec.ts`, drive title entirely through the popup
     * and never render this top-level field visibly).
     */
    public async setExtraTitle(title: string): Promise<void> {
        await this.frame.locator('.field-name-extraTitle input').fill(title);
    }

    /**
     * Opens the Metadata popup via its `.h5p-metadata-button-wrapper`
     * toggle (a `role="button"` div wrapping the `.h5p-metadata-toggler`
     * text label) rather than `getByRole('button', { name: 'Metadata' })`:
     * the toggle's visible text is localized ("Metadaten" under `?lng=de`,
     * see `localization.spec.ts`), so a CSS selector is what keeps this
     * working across languages.
     */
    public async openMetadata(): Promise<void> {
        await this.frame
            .locator('.h5p-metadata-button-wrapper')
            .first()
            .click();
        await this.metadataOverlay.waitFor({ state: 'visible' });
    }

    public async setTitle(title: string): Promise<void> {
        await this.metadataOverlay
            .locator('.field-name-title input')
            .fill(title);
    }

    public async setLicense(licenseLabel: string): Promise<void> {
        await this.metadataOverlay
            .locator('.field-name-license select')
            .selectOption({ label: licenseLabel });
    }

    /**
     * Adds an author entry via the metadata popup's author widget
     * (`.h5p-metadata-author-widget`, not a generic list widget - it has its
     * own name input, role select and "Save author" button). The role
     * defaults to "Author" and is left as-is.
     */
    public async addAuthor(name: string): Promise<void> {
        const authorWidget = this.metadataOverlay.locator(
            '.h5p-metadata-author-widget'
        );
        await authorWidget.locator('.field-name-name input').fill(name);
        await authorWidget.locator('.h5p-save-author').click();
    }

    public async saveMetadata(): Promise<void> {
        await this.metadataOverlay
            .locator('.h5p-metadata-button.h5p-save')
            .click();
        await this.metadataOverlay.waitFor({ state: 'hidden' });
    }

    /**
     * Fills a CKEditor-backed rich text field. `fieldSelector` must resolve
     * to the `.ckeditor` contenteditable element itself (not a wrapper).
     *
     * That element is only a stand-in: focusing it makes the H5P editor
     * create a CKEditor instance, which hides the element and puts its own
     * editable next to it. This happens asynchronously (and on its own in
     * element sub-forms, see `waitForElementFormFocus()`), so filling the
     * stand-in directly races against it. The text is therefore typed into
     * CKEditor's editable once that has taken over.
     *
     * Do not click the element before filling it - CKEditor shows an
     * "important description" helper overlay on click that can cover the
     * element and make it fail Playwright's actionability check.
     */
    public async fillRichText(
        fieldSelector: string,
        text: string
    ): Promise<void> {
        const standIn = this.frame.locator(fieldSelector);
        const editable = standIn
            .locator(
                'xpath=following-sibling::div[contains(@class, "ck-editor")]'
            )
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

    /**
     * Clicks the outer page's save button and waits for the redirect to the
     * player, returning the new content id parsed from the `/h5p/play/:id`
     * URL.
     */
    public async save(): Promise<string> {
        await this.saveButton.click();
        await this.page.waitForURL(/\/h5p\/play\/[^/]+$/);
        const match = /\/h5p\/play\/([^/]+)$/.exec(this.page.url());
        expect(match).not.toBeNull();
        return match![1];
    }

    /**
     * Expands a collapsed group field (e.g. Blanks' "Media" group), which
     * renders as a `<fieldset class="field ... field-name-<x>">` whose
     * `> .title` element toggles the `expanded` class via a click handler
     * (`role="button"` but not a real `<button>`).
     *
     * Waits for `> .content` to actually become visible before returning:
     * `h5peditor-group.js`'s `expand()` adds the `expanded` class (the class
     * `.group.expanded > .content { display: block }` keys off) inside a
     * `setTimeout(..., 100)`, not synchronously on click, so a caller that
     * immediately does a one-shot visibility check of something inside the
     * group (rather than a Playwright action, which auto-retries) can
     * otherwise race that 100ms delay and see stale, still-collapsed state.
     */
    public async expandGroup(groupSelector: string): Promise<void> {
        await this.frame.locator(`${groupSelector} > .title`).click();
        await this.frame
            .locator(`${groupSelector} > .content`)
            .waitFor({ state: 'visible' });
    }

    /**
     * Selects an option in a "library" field's type `<select>` (e.g.
     * Blanks' `media.type` field, which offers Image/Video/Audio). Scoped
     * with a direct-child chain (`> .content > .field.library`) rather than
     * a bare descendant `select` - once a type like Image is chosen, that
     * type's own widget (e.g. its copyright dialog) can render further
     * `<select>` elements (License/License Version) nested much deeper
     * inside the same group, and a bare descendant selector would match
     * those too. See SELECTORS.md.
     */
    public async selectLibraryType(
        groupSelector: string,
        optionLabel: string
    ): Promise<void> {
        await this.frame
            .locator(`${groupSelector} > .content > .field.library > select`)
            .selectOption({ label: optionLabel });
    }

    /**
     * Like `selectLibraryType()`, but only interacts with the `<select>` if
     * it is actually visible - the H5P media widget hides it entirely when
     * only one real option (besides its "-" placeholder) is available,
     * auto-selecting that option instead (see `selectLibraryType()`'s own
     * doc comment). Whether that is the case depends on which other
     * libraries happen to already be installed on the server this spec runs
     * against, not just on the machine name(s) `seedLibraries()` was given
     * for this spec: `content-lifecycle.spec.ts`'s Blanks fixture sees only
     * "Image" because it seeds nothing else itself, but a real Playwright
     * run's single, long-lived server process can carry over libraries
     * installed by *earlier* spec files' `seedLibraries()` calls too (e.g.
     * Course Presentation's H5P.Video/H5P.Audio dependencies) - `reset()`
     * wipes storage on disk between specs, but has no way to invalidate a
     * library-list cache already held in that still-running process's
     * memory. Calling this instead of `selectLibraryType()` directly makes a
     * spec's media-type selection correct either way, without having to
     * know or control what ran before it.
     */
    public async selectLibraryTypeIfVisible(
        groupSelector: string,
        optionLabel: string
    ): Promise<void> {
        const select = this.frame.locator(
            `${groupSelector} > .content > .field.library > select`
        );
        // The library list itself loads asynchronously
        // (`h5peditor-library.js`'s `librariesLoaded()`, fired once an
        // internal AJAX call resolves) - until it does, the `<select>` has
        // only its "-" placeholder option and `isVisible()` below would
        // race that load. Waiting for a second `<option>` to attach means
        // `librariesLoaded()` has run and already made its
        // hide-if-single-real-option decision, so checking visibility next
        // is no longer a race.
        await select.locator('option').nth(1).waitFor({ state: 'attached' });
        if (await select.isVisible()) {
            await select.selectOption({ label: optionLabel });
        }
    }

    /**
     * Uploads an image into the (single, currently visible) `image` widget
     * field and fills its required alternative text. Both Blanks' Media
     * group and Course Presentation's per-element image form render the
     * same `.field-name-file` structure with an "Add" link that lazily
     * creates the actual `<input type="file">` - see SELECTORS.md. Only one
     * such field is ever visible at a time in either flow, so this needs no
     * further scoping.
     */
    public async uploadImage(
        imagePath: string,
        altText: string
    ): Promise<void> {
        await this.frame.locator('.field-name-file .file a.add').click();
        await this.frame
            .locator('input[type="file"][accept*="image"]')
            .setInputFiles(imagePath);
        await this.frame.locator('.field-name-alt input').fill(altText);
    }

    /**
     * Same "Add" -> `<input type="file">` flow as `uploadImage()`, but for a
     * file the server is expected to reject: skips filling "Alternative
     * text" (that field never appears - it is only rendered once an upload
     * actually succeeds) and does not wait for anything to complete.
     * `input[type="file"]` is left unscoped by `accept` (unlike
     * `uploadImage()`) so this also works for a generic `file`-type widget,
     * whose input has no `accept*="image"` attribute - see
     * `h5peditor-file-uploader.js`'s `determineAllowedMimeTypes()`.
     */
    public async attemptFileUpload(filePath: string): Promise<void> {
        await this.frame.locator('.field-name-file .file a.add').click();
        // `:not([accept=".h5p"])` excludes the Hub's own (always-present,
        // if hidden) upload-tab file input - see `switchToUploadTab()` /
        // `uploadH5pPackage()` - which also matches a bare
        // `input[type="file"]` and would otherwise make this locator
        // ambiguous.
        await this.frame
            .locator('input[type="file"]:not([accept=".h5p"])')
            .setInputFiles(filePath);
    }

    /**
     * The `<p>` a rejected upload's server message is rendered into
     * (`h5peditor-file.js`'s `uploadComplete` handler appends
     * `ns.createError(error)` to `.h5p-errors` on failure - see
     * `ns.createError()` in `h5peditor.js`). Scoped to `.field-name-file`
     * like `uploadImage()`, since only one such field is ever visible at a
     * time.
     */
    public fileFieldError(): Locator {
        return this.frame.locator('.field-name-file .h5p-errors p');
    }

    /**
     * The "Add" link a `file`/`image` widget shows while no file is
     * attached (`h5peditor-file.js`'s `addFile()`). Re-rendered after a
     * failed upload, so asserting this is visible again proves the widget
     * recovered rather than staying stuck on the upload throbber.
     */
    public fileFieldAddLink(): Locator {
        return this.frame.locator('.field-name-file .file a.add');
    }

    /**
     * Clicks a Course Presentation slide toolbar button
     * (`.h5p-dragnbar-a.h5p-dragnbar-<type>-button`) to add a new element to
     * the current slide. Most element types immediately open their own
     * sub-form (a "form manager" wizard, breadcrumbed under "Course
     * Presentation") rather than dropping a default onto the canvas -
     * `finishElementForm()` returns to the canvas once it is filled in.
     *
     * Returns once the sub-form is ready for input, so the element type must
     * have a text field in its form.
     */
    public async addSlideElement(buttonTypeClass: string): Promise<void> {
        await this.frame
            .locator(`.h5p-dragnbar-a.h5p-dragnbar-${buttonTypeClass}-button`)
            .click();
        await this.waitForElementFormFocus();
    }

    /**
     * Clicks "Done" on a Course Presentation element's sub-form, returning
     * to the slide canvas. Also used to close the sub-form opened by
     * `editSlideElement()`.
     *
     * The editor then selects the element placed/edited again (in a timer),
     * with its floating `.h5p-dragnbar-context-menu` positioned over it. That
     * menu can intercept clicks meant for the slide toolbar. So this waits
     * for the menu and deselects the element by clicking the empty bottom
     * right corner of the slide (the editor does not react to Escape).
     */
    public async finishElementForm(): Promise<void> {
        await this.frame.getByRole('button', { name: 'Done' }).first().click();
        await expect(this.frame.locator('.form-manager-form')).toHaveCount(0);

        const contextMenu = this.frame.locator('.h5p-dragnbar-context-menu');
        await expect(contextMenu).toBeVisible();
        const slide = this.frame.locator('.h5p-slide').first();
        const { width, height } = (await slide.boundingBox())!;
        await slide.click({ position: { x: width - 10, y: height - 10 } });
        await expect(contextMenu).toBeHidden();
    }

    /**
     * Selects an already-placed slide element (identified by its visible
     * text) and opens its edit sub-form via the "Edit" button in the
     * context menu that appears once an element is selected
     * (`.h5p-dragnbar-context-menu-button.edit`, `aria-label="Edit"`).
     *
     * Every `.h5p-element` has a `.h5p-element-overlay` sibling that is
     * stacked on top of its actual content for drag/resize handling - it,
     * not the text itself, is the real click target; clicking the text
     * directly gets blocked by that overlay intercepting pointer events.
     *
     * **Caveat for slides with more than one element:** every element
     * added via the dragnbar toolbar defaults to the exact same
     * position/size (`left: 30%; top: 30%; width: 40%; height: 40%`) until
     * manually repositioned, so their overlays fully overlap and later
     * (later in the elements array, later in DOM order) ones paint over
     * earlier ones. This method can therefore only reliably select the
     * *last*-added element on such a slide - real clicks resolve to
     * whichever element the browser's own hit-testing puts on top,
     * regardless of which one Playwright's locator matched, and `{ force:
     * true }` would not change that. Callers needing to edit an earlier
     * element would first have to reposition the ones on top of it via the
     * "Transform" panel (`.h5p-dragnbar-context-menu-button.transform`),
     * which no spec needs yet.
     */
    public async editSlideElement(elementText: string): Promise<void> {
        const element = this.frame
            .locator('.h5p-slide')
            .first()
            .locator('.h5p-element')
            .filter({ hasText: elementText });
        await element.locator('.h5p-element-overlay').click();
        await this.frame
            .getByRole('button', { name: 'Edit', exact: true })
            .click();
        await this.waitForElementFormFocus();
    }

    /**
     * Clicks the top-level "Copy" button (copies the entire content to the
     * H5P editor's clipboard, distinct from the per-widget copy/paste
     * buttons some fields also have, which stay disabled until that
     * specific field has content).
     */
    public async copyContent(): Promise<void> {
        // `:not(.disabled)` alone is not enough to disambiguate once any
        // field-level copy button (e.g. a filled-in "list" widget's own
        // copy/paste-wrap) has also become enabled - `.first()` picks the
        // top-level one, which always renders before any field's, as it is
        // part of the outer form chrome rather than a specific field. See
        // SELECTORS.md.
        await this.frame
            .locator('.h5peditor-copy-button:not(.disabled)')
            .first()
            .click();
    }

    /**
     * Clicks the top-level "Paste & Replace" button and confirms the
     * resulting "Replace Content" dialog. Only enabled once `copyContent()`
     * has been used earlier in the same browser (the clipboard is
     * browser-local, not server-side).
     */
    public async pasteContent(): Promise<void> {
        await this.frame
            .locator(
                '.h5peditor-paste-button[title="Replace existing content with H5P Content from the clipboard"]'
            )
            .click();
        await this.frame
            .getByRole('button', { name: 'Replace content' })
            .click();
    }

    /**
     * Switches the H5P Hub's content type picker to its "Upload" tab, where
     * a `.h5p` package can be imported instead of picking a content type.
     */
    public async switchToUploadTab(): Promise<void> {
        await this.frame.getByText('Upload', { exact: true }).click();
    }

    /**
     * Picks a local `.h5p` file on the Hub's upload tab and confirms it via
     * the "Use" button, which parses the package and swaps in its content
     * type's editor form pre-filled with the package's `content.json`.
     */
    public async uploadH5pPackage(filePath: string): Promise<void> {
        await this.frame
            .locator('.h5p-hub-input-wrapper input[type="file"]')
            .setInputFiles(filePath);
        await this.frame.getByRole('button', { name: 'Use' }).click();
    }

    /**
     * Waits until the editor has focused the first text field of an element's
     * sub-form. It does so once, after the form has slid in and the element's
     * library has loaded - which of the two is later varies. Filling a field
     * before that lets the focus change in the middle of the input, so that
     * the text ends up in another field (e.g. the element's title).
     */
    private async waitForElementFormFocus(): Promise<void> {
        await this.frame
            .locator(
                '.form-manager-form :is(.h5peditor-text, .ckeditor, .ck-editor__editable):focus'
            )
            .waitFor();
    }
}
