# Selectors

Documents every selector used by `test/pages/*.ts`, which frame it lives in,
and which core version it was verified against. If the H5P core or editor
client is upgraded (see `scripts/install.sh` for the pinned commit hashes)
and a spec starts failing, check this file first to see whether the DOM
structure changed.

Verified against:

- H5P core (`h5p-php-library`): commit `2aeb0b83fa603e331381b3a6b8bf42c3773ba140`
  (see `packages/h5p-examples/download-core.sh`), reporting itself as
  version `1.28.0` in script query strings.
- H5P editor client (`h5p-editor-php-library`): commit
  `ab2daa18bd61b19e7f8729e22eec88f3b637a868`.
- Content type used for discovery: H5P.Blanks 1.14.13
  (`test/data/vendored-content/H5P.Blanks.h5p`).

Discovery method: started the app with `npm start`, installed H5P.Blanks via
`POST /h5p/ajax?action=library-upload`, and drove a real Chromium instance
with Playwright to dump `innerHTML` / take screenshots at each step (no
`codegen` recording was kept, but the same manual steps codegen would
produce were used).

## Key architectural facts

- **The editor is iframe-based, the player is not.** `h5peditor-editor.js`
  replaces the outer page's `.h5p-editor` div with an
  `iframe.h5p-editor-iframe`; every editor widget selector must go through
  `page.frameLocator('.h5p-editor-iframe')`. The player, by contrast, renders
  `.h5p-content` directly into the top-level document when loaded as a full
  page navigation (`GET /h5p/play/:contentId`) - H5P core only creates a
  nested `iframe.h5p-iframe` when content is _embedded_ into a third-party
  page via `h5p-embed.js`, which is not how our player route works.
- **The save button is outside the iframe.** `#save-h5p` is part of the
  outer page's `<form id="h5p-content-form">` (see
  `packages/h5p-server/src/renderers/default.ts`), not inside
  `.h5p-editor-iframe`.
- **Rich text fields are `contenteditable` divs, not CKEditor iframes.**
  There is no nested iframe, but the `.ckeditor` element is only a stand-in:
  focusing it makes the editor create a CKEditor instance, which hides the
  element and puts its own editable next to it. Calling `.fill()` on the
  stand-in races against that (e.g. the text ends up in front of the old
  value). Use `test/pages/fillRichText.ts`, which the page objects'
  `fillRichText()` methods call. Do **not** `.click()` the field first -
  clicking reveals an "important description" helper overlay that can make
  the element fail Playwright's actionability check.
- **Field selectors use `field-name-<semantics field name>`, not IDs.** Every
  field gets a `field-<name>-<sequence number>` id (e.g. `field-text-16`)
  where the numeric suffix is a global counter and not stable between runs.
  Always select on the semantics-derived class instead
  (`.field-name-text`, `.field-name-title`, ...), which is stable as long as
  the content type's `semantics.json` field names don't change.
- **Two elements can share an accessible name.** E.g. there are two
  "Metadata" buttons and two "Title" labels on the editor form at once (one
  collapsed summary on the main form, one inside the metadata popup). Scope
  queries to `.h5p-metadata-popup-overlay` once it is open rather than using
  bare `getByLabel`/`getByRole` calls against the whole frame.

## StartPage (`/`)

Outer document only, no iframe. Source: `startPageRenderer.ts`.

| Selector                                                               | Notes                                                      |
| ---------------------------------------------------------------------- | ---------------------------------------------------------- |
| `getByRole('heading', { name: 'H5P NodeJs Demo' })`                    | Page title                                                 |
| `getByRole('link', { name: 'Create new content' })`                    | Links to `/h5p/new`                                        |
| `.list-group-item` filtered by `getByRole('heading', { name: title })` | One row per content object; the title is an `<h5>`         |
| Row `.getByRole('link', { name: 'edit' })`                             | -> `/h5p/edit/:id`                                         |
| Row `.getByRole('link', { name: 'download' })`                         | -> `/h5p/download/:id`, triggers a file download           |
| Row `.getByRole('link', { name: 'download HTML' })`                    | -> `/h5p/html/:id`, triggers a file download               |
| Row `.getByRole('link', { name: 'delete' })`                           | -> `/h5p/delete/:id`, no confirmation dialog on this route |
| `#library-admin-container`                                             | React root for `LibraryAdminPanel`                         |
| `#content-type-cache-container`                                        | React root for `ContentTypeCachePanel`                     |

## EditorPage (`/h5p/new`, `/h5p/edit/:contentId`)

Outer document has `#h5p-content-form` and `#save-h5p`. Everything else is
inside `iframe.h5p-editor-iframe`.

### Content type selection (H5P Hub tile list, inside the iframe)

Each installed or installable content type is a `<li role="button"
class="h5p-hub-media">` with an `id` like `#h5p-blanks` (lowercased machine
name, no `H5P.` prefix or dots) and an `<div class="h4
h5p-hub-media-heading">` containing the display title. Already-installed
types show a "Details" button; not-yet-installed types show a "Get" button
(`.h5p-hub-button-install`) - clicking either the tile or its button selects
that type for the form. Page object: `EditorPage.chooseContentType(label)`
filters tiles by visible text rather than relying on the generated id, since
the id is derived from the machine name and would need a lookup table.

### Main content form (inside the iframe, content-type-specific)

For H5P.Blanks specifically:

| Selector                                | Notes                                                                                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.field-name-text .ckeditor`            | Task description (rich text, `contenteditable`)                                                                                                         |
| `.field.list.importance-high .ckeditor` | First "Text blocks" list item (the blank question); with only one item present this is unambiguous. Adding more items requires disambiguating by index. |
| `.h5peditor-form-manager-title`         | Breadcrumb title shown while the form manager wizard is active                                                                                          |

### Metadata popup (inside the iframe)

Opened via `getByRole('button', { name: 'Metadata' }).first()` (the first
match is the one on the main form's collapsed summary; both open the same
popup). Wait for `.h5p-metadata-popup-overlay` to become visible before
interacting - it renders instantly but Playwright's actionability check can
still race the CSS transition.

| Selector (scoped to `.h5p-metadata-popup-overlay`)       | Notes                                                                                                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.field-name-title input`                                | Title text input                                                                                                                                        |
| `.field-name-license select`                             | License `<select>`                                                                                                                                      |
| `.field-name-licenseVersion select`                      | License version `<select>`, disabled until a versioned license is chosen                                                                                |
| `.field-name-yearFrom input`, `.field-name-yearTo input` | Year range                                                                                                                                              |
| `.field-name-source input`                               | Source URL                                                                                                                                              |
| `.h5p-metadata-button.h5p-save`                          | "Save metadata" button; closes the popup                                                                                                                |
| (author list) `.h5p-metadata-author-widget`              | Bespoke widget, not a generic H5P "list" field - see "Author widget (metadata popup)" below for its own selectors; wrapped by `EditorPage.addAuthor()`. |

### Import via `.h5p` upload (inside the iframe)

`input[type="file"][accept=".h5p"]` (no id, `aria-hidden="true"`) looks like
the "Paste"-adjacent import control on the Hub's upload tab
(`#h5p-hub-tab-panel-h5p-hub-upload`), but is not the one actually used for
`.h5p` re-import - see "`.h5p` package upload via the Hub's 'Upload' tab"
below, which lives in a different, apparently unused, markup branch from
this selector.

### Save (outer document)

`#save-h5p` - clicking it triggers an async AJAX POST to the current URL;
on success the outer page navigates to `/h5p/play/:contentId`.
`EditorPage.save()` clicks it and waits for that navigation, returning the
parsed content id.

## PlayerPage (`/h5p/play/:contentId`)

No iframe (see architectural note above).

| Selector                                 | Notes                                                           |
| ---------------------------------------- | --------------------------------------------------------------- |
| `.h5p-content`                           | Content root, has `data-content-id`                             |
| `getByRole('button', { name: 'Reuse' })` | Always present (`.h5p-export` button in the `.h5p-actions` bar) |
| link to `http://h5p.org`                 | Always present, `.h5p-link` in the action bar                   |

Copyright/Embed/Download buttons in the action bar are conditional:

- Download only appears when the content's `exportUrl` is set in
  `H5PIntegration.contents[id]` (true by default via
  `showDownloadButton: true` in `expressRoutes.ts`, but depends on the
  content actually having export enabled).
- Embed only appears when `embedCode`/`resizeCode` are present on the
  content (added by the `#4613` player-model change; empty for content
  created through the plain editor flow).
- Copyright/"Rights of use" visibility has not been conclusively verified.

## LibraryAdminPanel (`#library-admin-container` on `/`)

React component, source `LibraryAdminComponent.tsx`. No iframe.

| Selector                                        | Notes                                                                                                                                         |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `#file2`                                        | Hidden `<input type="file">` for uploading a `.h5p` library package; use `setInputFiles()` directly, no need to click the visible label first |
| `tbody tr` filtered by title text               | One row per installed library, title text like `Fill in the Blanks (1.14.13)`                                                                 |
| Row `.getByRole('button', { name: 'details' })` | Expands `LibraryDetailsComponent` inline                                                                                                      |
| Row `.getByRole('button', { name: 'delete' })`  | Only present when `canBeDeleted` is true (no dependents)                                                                                      |

## ContentTypeCachePanel (`#content-type-cache-container` on `/`)

React component, source `ContentTypeCacheComponent.tsx`. No iframe.

| Selector                                      | Notes                                                                                              |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `getByRole('button', { name: 'Update now' })` | Triggers a manual Hub cache refresh (network call to h5p.org - tag any spec using this `@network`) |
| `getByText('Last update:')`                   | Shows the last cache update timestamp, or "never"                                                  |

**Note:** this panel has no button to download the cache file as JSON - the
component only has the last-update text and the "Update now" button. There
is no UI-driven download of the content type cache; the equivalent data is
only reachable through `test/data/content-type-cache/*.json` fixtures.

## Content lifecycle (Blanks + Course Presentation)

Discovered by driving a real Chromium instance against a manually started
`npm start` with both content types installed, dumping `innerHTML` at each
step (see the top-level "Discovery method" note).

### Author widget (metadata popup)

There is no `.field-name-authorList` element; the author list is a bespoke
widget, `.h5p-metadata-author-widget`, not a generic H5P "list" field:

| Selector (scoped to `.h5p-metadata-author-widget`) | Notes                                                            |
| -------------------------------------------------- | ---------------------------------------------------------------- |
| `.field-name-name input`                           | Author's name                                                    |
| `.field-name-role select`                          | Author's role, defaults to "Author"                              |
| `.h5p-save-author`                                 | Adds the entry to the list below (`.h5p-author-list-wrapper ul`) |

### Library type selects (e.g. Blanks' "Media" `type` field)

`EditorPage.selectLibraryType(groupSelector, label)` uses
`${groupSelector} > .content > .field.library > select` - every combinator
here is a **direct-child** (`>`), not a descendant. Once a type like Image
is chosen, that type's own widget renders its _own_ nested
`.field.library` structure further down (e.g. the image's copyright dialog
has License/License Version `<select>`s inside another `.field.library`
several levels deep), so a bare descendant selector like
`${groupSelector} select` or even `${groupSelector} > .content > .field.library select`
(only the last step relaxed to a descendant combinator) matches those too
and throws a Playwright strict-mode violation. Only the fully direct-child
chain isolates the single top-level type select.

**Watch out - the `type` select can be legitimately hidden.** When a
`library` field's `options` list has exactly one real choice once
uninstalled libraries are excluded (e.g. Blanks' `media.type` offers
Image/Video/Audio, but content-lifecycle.spec.ts only seeds H5P.Blanks,
whose own dependency tree includes H5P.Image but not H5P.Video/H5P.Audio),
the H5P media widget auto-selects that one option and sets both
`.h5p-editor-flex-wrapper` (the label) and the `<select>` itself to
`display: none`, since there is nothing meaningful left to pick - it goes
straight to rendering the chosen type's own widget instead. Calling
`selectLibraryType()` in that situation hangs until timeout waiting for a
select that is hidden _by design_, not by a bug; check how many real
options a seeded environment actually has before assuming this step is
needed (content-lifecycle.spec.ts's Blanks fixture skips it entirely).

### Collapsed groups (e.g. Blanks' "Media" field)

A `group` field with `importance: medium` or lower renders as a
`<fieldset class="field ... field-name-<x>">` that starts collapsed. Its
`> .title` div (`role="button"`, not a real `<button>`) toggles an
`expanded` class on the fieldset. Must be clicked before any field inside it
(e.g. the `type` library selector) is interactable -
`EditorPage.expandGroup('.field-name-media')`.

### Image upload (`image` widget field), used by both content types

Both Blanks' `media.type` "Image" option and Course Presentation's "Image"
dragnbar element render the exact same `field-name-file` structure:

1. `.field-name-file .file a.add` ("Add" link) - clicking it lazily creates
   the actual file input elsewhere in the DOM (not nested under
   `.field-name-file`); nothing to click is present before this.
2. `input[type="file"][accept*="image"]` (created by step 1) -
   `setInputFiles()` directly, no dialog to drive.
3. `.field-name-alt input` - required "Alternative text"; the field only
   appears (via a `showWhen` rule keyed on `decorative`) once an image is
   present.

Only one `.field-name-file` is ever visible at a time in either flow, so
none of this needs extra scoping. `EditorPage.uploadImage(path, altText)`
wraps all three steps.

### Rejected uploads (`test/specs/upload-rejection.spec.ts`)

Reuses the same `.field-name-file` structure as image upload above, but
`h5peditor-file.js` renders the outcome differently on rejection:

1. `EditorPage.attemptFileUpload(path)` performs steps 1-2 of image upload
   only (click `a.add`, `setInputFiles` on the input it creates) - no alt
   text field ever appears, since that only renders once an upload actually
   succeeds.
2. `EditorPage.fileFieldError()` (`.field-name-file .h5p-errors p`) - the
   server's `message` (from `AjaxErrorResponse`), rendered here by
   `ns.createError()` once `h5peditor-file-uploader.js` parses the failed
   response. This is a bare `<p>`, not a widget-specific element - do not
   over-scope selectors on it, `.field-name-file` is enough.
3. `EditorPage.fileFieldAddLink()` (`.field-name-file .file a.add`) -
   re-rendered by `addFile()` once `uploadComplete` fires, whether the
   upload succeeded or failed. Asserting it is visible again after a
   rejection proves the widget recovered instead of staying stuck on the
   upload throbber (`.h5peditor-uploading`) - no separate "throbber gone"
   selector is needed, since this element only exists once that throbber
   markup has already been replaced.

### Course Presentation slide elements (DragNBar toolbar)

Clicking a toolbar button (`.h5p-dragnbar-a.h5p-dragnbar-<type>-button`,
e.g. `advancedtext`, `image`, `truefalse`, `multichoice`, `blanks`,
`gotoslide`; less common ones are nested one level deeper under
`.h5p-dragnbar-more-button`) does not drop a default element silently - it
immediately opens that subcontent's own form as a full-screen "form
manager" wizard (breadcrumbed "Course Presentation > <Type>", with
Delete/Done buttons top right, mirroring the same wizard subcontent
editing uses elsewhere in H5P). Fill the revealed fields (same
`field-name-*` conventions as any other content type's semantics), then
call `EditorPage.finishElementForm()` (clicks "Done") to return to the
slide canvas with the element placed.

**Watch out - the editor moves the focus on its own.** Once the form has
slid in and the element's library has loaded, it focuses the form's first
text field (for True/False: the element's title, for Text: CKEditor).
`addSlideElement()` and `editSlideElement()` wait for this, so that the
focus cannot change while a field is being filled.

**Watch out - the element stays selected after "Done".** Its context menu
can cover the slide toolbar. Escape does not deselect it; a click on an
empty part of the slide does, which `finishElementForm()` takes care of.

To edit an **already-placed** element: click it (by its visible text) to
select it, which reveals a floating context menu
(`.h5p-dragnbar-context-menu`) with icon buttons
`.h5p-dragnbar-context-menu-button.<action>` (`transform`, `edit`, `copy`,
`bringtofront`, `sendtoback`, `remove`), each also exposing an accessible
name (e.g. `aria-label="Edit"`). `EditorPage.editSlideElement(text)` clicks
the element then `getByRole('button', { name: 'Edit', exact: true })` to
reopen its form.

**Watch out:** `getByRole` name matching is substring-based by default (not
exact) - `{ name: 'Edit' }` without `exact: true` would also match an "Edit
image" button if one happens to be in the DOM at the same time (it normally
isn't, since only one subcontent form is visible at once, but always pass
`exact: true` for short, common words like this). The same bug existed in
`StartPage.downloadLink()` (matched both "download" and "download HTML")
and has been fixed the same way.

**Watch out - freshly added elements fully overlap.** Every element added
via the dragnbar toolbar defaults to the exact same position/size
(`left: 30%; top: 30%; width: 40%; height: 40%`) until manually
repositioned. On a slide with more than one element, their
`.h5p-element-overlay`s (the actual click targets - see below) stack
directly on top of each other, and the browser's own hit-testing always
resolves a click to the topmost one in DOM/elements-array order, regardless
of which element Playwright's locator matched (`{ force: true }` does not
change this - it skips Playwright's own actionability _check_, but the
click is still a real, coordinate-based OS-level event that the browser
routes by z-order). `EditorPage.editSlideElement()` can therefore only
reliably select the _last_-added element on such a slide;
content-lifecycle.spec.ts's Course Presentation fixture edits "This slide
has extra subcontent." (added last) rather than "Welcome to the course."
(added first) for exactly this reason. Editing an earlier element would
first require repositioning whatever is on top of it via the "Transform"
panel (`.h5p-dragnbar-context-menu-button.transform`, revealing
`.h5p-dragnbar-x`/`.h5p-dragnbar-y` position inputs) - no spec needs that
yet.

### Whole-content copy/paste (top of the outer form, both content types)

Distinct from the per-field copy/paste-wrap some `library` fields render
(e.g. Blanks' `media.type`, which stays `disabled` until that field has a
value) - both sets of buttons share the same classes
(`.h5peditor-copy-button` / `.h5peditor-paste-button`), so they must be
disambiguated:

- Copy: `.h5peditor-copy-button:not(.disabled)` - the whole-content one is
  enabled as soon as the form has a title; a field-level one stays disabled
  until that specific field is filled in, so `:not(.disabled)` picks the
  right one **only** as long as no field-level copy button has also become
  enabled. Once any field with its own copy/paste-wrap has content too
  (e.g. round-trip.spec.ts's Blanks form, whose list field is filled in
  before copying), both match and `:not(.disabled)` alone throws a
  Playwright strict-mode violation - add `.first()`, since the top-level
  button always renders before any field's (it's part of the outer form
  chrome, not a specific field).
- Paste & Replace: disambiguated by its title attribute,
  `[title="Replace existing content with H5P Content from the clipboard"]`
  (the Hub's _own_ upload-tab paste button, `#h5peditor-hub-paste-button`,
  and any field-level paste button use different title text). Only becomes
  visible/enabled after `Copy` has been used earlier in the same browser
  (the H5P clipboard is `localStorage`-backed, not server-side).
- Clicking Paste & Replace opens a confirmation dialog
  (`.h5p-confirmation-dialog-background`) titled "Replace Content" -
  `getByRole('button', { name: 'Replace content' })` confirms it. Forgetting
  this dialog is the most likely way this flow silently hangs/times out.
- The H5P editor also has an unrelated **autosave/draft-restore** feature
  that persists unsaved form state in `localStorage` across "new content"
  page loads within the same browser context. A round-trip test asserting
  on copy/paste must not reuse a field value that could plausibly also
  survive via autosave (e.g. plain body text) - assert on the **Title**
  metadata field instead, which is not autosaved the same way, and is
  therefore an unambiguous signal that the value came from the clipboard
  paste and not from a leftover draft.

### `.h5p` package upload via the Hub's "Upload" tab (round-trip re-import)

1. `frame.getByText('Upload', { exact: true })` - switches the Hub's
   content-type-picker header from "Create Content" to its "Upload" tab
   (`role="tab"`-like radio buttons, not real tabs).
2. `.h5p-hub-input-wrapper input[type="file"]` - distinct from the outer
   page's unrelated `input[type="file"][accept=".h5p"]` hub-level import
   input mentioned under "Import via `.h5p` upload" above (that one lives
   in a different, apparently unused, `.h5p-hub-upload-wrapper` markup
   branch - always scope to `.h5p-hub-input-wrapper` for the real one).
3. `getByRole('button', { name: 'Use' })` - confirms the picked file, parses
   it, and swaps in the package's content type's editor form pre-filled
   from its `content.json`. Wait for that content type's own
   `waitSelector` (e.g. `.field-name-text .ckeditor` for Blanks) before
   interacting further.

### Deleting content: response code, not 404

`packages/h5p-examples/src/expressRoutes.ts`'s play route
(`GET /h5p/play/:contentId`) has no not-found branch of its own - it always
calls `h5pPlayer.render()` and its single `catch` maps _any_ rejection
(including "content does not exist") to `res.status(500)`. A round-trip or
lifecycle test that checks "content is gone from storage" via this route
must assert **HTTP 500**, not 404, after deletion.
`packages/h5p-examples/src/expressRoutes.ts`'s delete route
(`GET /h5p/delete/:contentId`) also does not redirect back to `/` - it
renders a small standalone "Content successfully deleted." page with a
JS-driven "Go Back" link; navigate back to `/` explicitly afterwards to
check the start page list.

## Round trip, HTML export, cross-browser

### Seeding content over the JSON API instead of the editor UI

`POST /h5p/new` (and `POST /h5p/edit/:contentId` for updates) accepts a
JSON body - `{ params: { params, metadata }, library }` where `library` is
an "ubername" string like `"H5P.Blanks 1.14"` (majorVersion.minorVersion,
space-separated, no patch version) - and calls
`H5PEditor.saveOrUpdateContent()` directly
(`packages/h5p-examples/src/expressRoutes.ts`). The response body is
`{ "contentId": "<id>" }`.

`html-export.spec.ts` uses this instead of driving the editor to create its
test content, because that spec's actual subject is the downloaded HTML
export rendering correctly across browser engines - driving the editor's
CKEditor "Text blocks" field via `.fill()` does not reliably commit a value
under Mobile Safari's touch emulation (confirmed independently of any
export-specific behavior), which would make the cross-browser projects fail
for a reason unrelated to what they're meant to check. `seedLibraries()` in
`fixtures/seed.ts` is a sibling example of this same pattern, one layer
down (installing a _library_ via the ajax upload endpoint instead of the
Hub UI).

### `.h5p` download / HTML export download links

Both are plain `<a>` tags on the start page (`StartPage.downloadLink()` /
`downloadHtmlLink()`) that trigger a real browser download - drive them
with `Promise.all([page.waitForEvent('download'), link.click()])` and
`download.saveAs(path)`, then read the file from Node directly (e.g. with
`yauzl-promise` for the `.h5p` zip) rather than asserting anything through
the UI.

### `file://` console noise is engine-specific

Loading a downloaded HTML export via a `file://` URL always produces at
least one console error, because H5P core's user-state XHR has no origin
to request from under `file://` - but the exact message differs enough per
engine that `html-export.spec.ts` keeps its own allowlist rather than
extending the shared one in `fixtures/index.ts`:

| Engine   | Message pattern(s)                                                                                                                                                                                                                                                                                                           |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chromium | `Access to XMLHttpRequest...has been blocked by CORS policy`, `net::ERR_FAILED`                                                                                                                                                                                                                                              |
| Firefox  | `Cross origin requests are only supported for...` **and** a second message naming the file URL `...due to access control checks`, plus an unrelated, spurious `XML Parsing Error` for the same document (content still renders correctly - this looks like an internal feed/XML-sniffing pass Firefox runs over local files) |
| WebKit   | `Cross-Origin Request Blocked`, `Not allowed to request resource`                                                                                                                                                                                                                                                            |

The console guard used for this one navigation is also custom: a _second_
page created via `page.context().newPage()` (not the fixture's own `page`,
which is already wrapped by `fixtures/index.ts`'s global console guard) so
this spec's engine-specific allowlist doesn't have to be merged into the
shared one every other spec's `page` also uses.

### Shared allowlist addition: `contentUserData` 403 on non-Chromium

Every content player load triggers
`GET /h5p/contentUserData/:contentId/:dataType/:subContentId` to restore
saved user state. `packages/h5p-examples` never sets
`contentUserStateSaveInterval`, so
`ContentUserDataController.getContentUserData` responds `403` by design
(feature not opted into, not a bug) - Chromium does not surface a failed
same-origin XHR like this as a console "error" by default, but Firefox and
WebKit do. Added to the shared `ALLOWED_CONSOLE_ERRORS` in
`fixtures/index.ts` (not a spec-local one) since it can affect any spec's
`page` fixture once run under a non-Chromium project.

## `RestExampleAppPage.ts`

`packages/h5p-rest-example-client` is a single-page React app, not a set of
server-rendered pages, so it needs its own page object rather than reusing
`StartPage`/`EditorPage`/`PlayerPage`. It embeds the same H5P core JS via
`@lumieducation/h5p-webcomponents`' `<h5p-editor>`/`<h5p-player>` custom
elements (through `@lumieducation/h5p-react`'s `H5PEditorUI`/`H5PPlayerUI`
wrappers), so several inner selectors are identical to the ones
`EditorPage`/`PlayerPage` already document - only the outer DOM differs.

- **Login**: a react-bootstrap `Dropdown` toggle with the accessible name
  `Login as`; each user is a plain menu item matched by its visible label
  text (e.g. `Teacher 1`), not a role, since react-bootstrap `Dropdown.Item`
  does not reliably expose a `menuitem`/`button` role across versions.
- **Content list items**: `ContentListComponent.new()` always **prepends**
  a freshly created item to the array, so `.list-group-item` `.first()`
  reliably scopes every subsequent locator to the content just created,
  regardless of how many other items (from a previous run, or seeded data)
  are already in the list.
- **Editor iframe**: identical to `EditorPage`'s `.h5p-editor-iframe` -
  `h5p-editor.ts` (the underlying custom element, no shadow DOM - it uses
  `this.querySelector('.h5p-editor-component-root')` as its render root, not
  `attachShadow`) creates the same iframe class the server-rendered editor
  page does.
- **Save button**: unlike `EditorPage`'s outer-page `#save-h5p`, the REST
  client's save button is a plain react-bootstrap `<Button>` with visible
  text `save` (`ContentListEntryComponent.tsx`) - matched via
  `getByRole('button', { name: /save/i })` scoped to the content's list
  item, not a page-level id. There is no navigation on save (no
  `/h5p/play/:id` URL to parse, unlike `EditorPage.save()`) - the item's
  `play`/`edit`/`download`/`delete` buttons simply become visible once
  `ContentListEntryComponent.isNew()` turns false, which is what
  `RestExampleAppPage.save()` waits on instead.
- **Player iframe - a real difference from `PlayerPage`**: `PlayerPage`'s
  doc comment notes the server-rendered player page places `.h5p-content`
  directly on the page, with no iframe, because H5P core only wraps content
  in an iframe when actually embedded via `h5p-embed.js`. The
  `<h5p-player>` web component **always** wraps content in a real
  `iframe.h5p-iframe` (`h5p-player.ts`'s `createIframe()`/`h5pIFrameWrapper`),
  since from the H5P core's perspective every web-component usage _is_ an
  embedding. `RestExampleAppPage.content()` therefore goes through
  `playerFrame()` (a `frameLocator('iframe.h5p-iframe')`) rather than a
  plain descendant locator - a plain locator produces `element(s) not
found` even though the player has rendered successfully (verified via the
  trace's accessibility snapshot, which showed a bare `iframe` node with no
  `.h5p-content` as a page-level descendant).
- **CSRF**: `packages/h5p-rest-example-server` enables `csurf()` protection
  on every `/h5p/*` route (unlike `packages/h5p-examples`, which has none),
  but nothing in the UI flow above needs special handling for it - logging
  in via the "Login as" dropdown stores the token from `/login`'s JSON
  response in `ContentService`, which attaches it as a `CSRF-Token` header
  on every subsequent fetch. Only the _seeding_ step (installing H5P.Blanks
  before the UI test runs, done via a raw API call in
  `test/fixtures/restExampleSeed.ts`) has to do this manually, since it
  bypasses the UI entirely - see that file's doc comment for how (log in as
  `admin`, the only role with the library-upload permission, then pass the
  returned token as the `_csrf` query parameter).
