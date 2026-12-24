# AGENTS.md

Instructions for all coding agents. `CLAUDE.md` only imports this file; make changes
here.

## What This Is

TypeScript/Node.js monorepo (npm workspaces + Lerna). Community re-implementation
of the H5P server — a framework for interactive HTML5 content. This is a library,
not a standalone app.

## How H5P Works

**H5P content** is an interactive learning object (quiz, presentation, interactive
video, etc.). Each piece of content consists of:

- **`h5p.json`** — metadata declaring the main library (content type), all
  dependency libraries, and license/copyright info.
- **`content.json`** — the author's data (questions, answers, text, config). Its
  schema is defined by the content type's `semantics.json`. The server never
  interprets this; it is produced by the editor and consumed by the player, both
  in the browser.
- **Content files** — images, videos, audio uploaded by the author.

**Libraries** are reusable components: JS, CSS, language files, and a
`library.json` manifest. A library with `runnable: true` is a **content type**
(what users pick when creating content, e.g., "Multiple Choice"). Non-runnable
libraries are shared utilities. Libraries depend on other libraries through
`preloadedDependencies`, `editorDependencies`, and `dynamicDependencies`.

**Server vs. browser split:** The server (this library) manages storage,
validates packages, resolves dependency trees, and generates an HTML page with a
`window.H5PIntegration` JSON blob containing the content parameters, the full
list of JS/CSS URLs to load, and config. The **H5P core JS** (separate download
from `h5p-php-library` / `h5p-editor-php-library` repos — browser-side code
originally from the PHP ecosystem) then takes over: it reads the integration
object, loads the scripts, instantiates the content type, and renders everything
client-side.

**The .h5p package** is a self-contained zip: `h5p.json` + `content/` directory

- one directory per library dependency. This is the interchange format between
  any H5P-compatible systems. `PackageImporter` / `PackageExporter` handle this.

**H5P Hub** (`ContentTypeCache`, `ContentTypeInformationRepository`) is a
registry at h5p.org listing available content types. The editor UI queries it to
show what can be installed/updated. `ContentHub` is a separate service for
searching and downloading pre-made content.

**Temporary files:** When a user uploads media in the editor before saving, files
go to `ITemporaryFileStorage` (marked with `#tmp`). On save, `ContentStorer`
moves them to permanent `IContentStorage` and cleans up.

## Packages (`packages/`)

```
h5p-server              Core: content/library management, validation, rendering
├── h5p-express         Express routers/middleware
├── h5p-html-exporter   Export content as self-contained HTML
├── h5p-mongos3         MongoDB + S3 storage implementations
├── h5p-redis-lock      Redis distributed lock
├── h5p-svg-sanitizer   SVG XSS sanitization
├── h5p-clamav-scanner  ClamAV antivirus integration
└── h5p-webcomponents   Browser Web Components for editor/player
    └── h5p-react       React wrappers
```

Example apps (private, not published): `h5p-examples`, `h5p-rest-example-server`,
`h5p-rest-example-client`.

The experimental ShareDB-based real-time shared-state component has moved to
its own repo, released independently:
[h5p-shared-state-server](https://github.com/Lumieducation/h5p-shared-state-server).

## Build, Test, Lint

```bash
npm run build                 # All packages in dependency order
npm run build:h5p-server      # Single package (replace name as needed)
npm test                      # Unit tests (h5p-server, h5p-express, etc.)
npm run test:h5p-mongos3      # Needs Docker: npm run start:dbs first
npm run test:integration      # Integration tests
npm run lint                  # ESLint + remark + agent files
npm run format:check          # Prettier check
npm run check:translations   # Translation integrity (optional: namespaces, --locale=de,fr)
npm run format                # Prettier fix
```

Build `h5p-server` first — everything else depends on it.

**Fresh checkouts and git worktrees** have no `node_modules`, builds or
downloaded test content. Run `scripts/worktree-setup.sh` before you build or test
in one, and if tests fail with `unable-to-unzip`, missing modules or missing
builds. It is idempotent and does `npm ci`, `npm run setup` and
`npm run download:content`. (Claude Code runs it automatically through the
`SessionStart` hook in `.claude/settings.json`.) Note that
`npm run setup` does not download the Hub examples the integration tests need.

**Running tests for a single file:** The root `vitest.config.ts` configures
Vitest. Always run vitest from the **repo root**:

```bash
npx vitest run contentFileValidation         # Match test files by name
npx vitest run packages/h5p-server/test/Foo  # Match by path prefix
```

Individual packages have their own `vitest.config.ts` for CI, but running
from the root with a file name filter is the simplest approach.

## Code Style

- **4-space indentation**, single quotes, no trailing commas, LF line endings
- `no-param-reassign`: **error** — never reassign function parameters
- `no-console`: **warn**
- `any` is allowed but discouraged
- Unused params: prefix with `_` (e.g., `_actingUser`)
- JSDoc on all public methods and classes
- Major classes use `export default`
- Member ordering: constructors first, then static, then instance; public before private

## Naming Conventions

- **Classes/Enums/Types:** PascalCase (`H5PEditor`, `ContentPermission`)
- **Interfaces:** `I`-prefixed (`IContentStorage`, `IUser`)
- **Files:** PascalCase matching class name (`H5PEditor.ts`)
- **Tests:** `ClassName.test.ts` or `ClassName.feature.test.ts`

## Architecture

Interface-based abstraction with constructor injection. `h5p-server` defines
storage/service interfaces; implementations are injected into `H5PEditor`:

- `IContentStorage` / `ILibraryStorage` / `ITemporaryFileStorage` — persistence
- `IContentUserDataStorage` — user state
- `IPermissionSystem` — authorization
- `ILockProvider` — distributed locking
- `IFileSanitizer` / `IFileMalwareScanner` — security plugins

Always program to the interface. Default filesystem implementations live in
`packages/h5p-server/src/implementation/`.

## Key File Locations

Where to look for common tasks (all paths relative to `packages/`):

**h5p-server (core logic):**

- Content CRUD & saving: `h5p-server/src/H5PEditor.ts`, `h5p-server/src/ContentStorer.ts`, `h5p-server/src/ContentManager.ts`
- Library management: `h5p-server/src/LibraryManager.ts`
- Package import/export: `h5p-server/src/PackageImporter.ts`, `h5p-server/src/PackageExporter.ts`
- Content type hub: `h5p-server/src/ContentTypeCache.ts`, `h5p-server/src/ContentTypeInformationRepository.ts`
- Player rendering: `h5p-server/src/H5PPlayer.ts`
- All interfaces & types: `h5p-server/src/types.ts`
- Default filesystem storage: `h5p-server/src/implementation/fs/`
- Configuration: `h5p-server/src/implementation/H5PConfig.ts`
- Translations: `h5p-server/assets/translations/`
- Translation integrity check: `scripts/check-translations.ts`

**h5p-express (HTTP layer):**

- Express route handlers: `h5p-express/src/`

**Other packages** are small and self-contained; start from their `src/index.ts`.

**Dependency management:**

- Root `package.json` for workspace config and shared devDependencies
- Each `packages/*/package.json` for per-package dependencies
- Use `npm ls <pkg>` and `npm outdated` to inspect resolved versions (do not
  read `package-lock.json` directly)

## Quality Standards

They apply to every change, whether you write or review it.

### Backwards Compatibility (highest priority)

These packages are published to npm and consumed by downstream apps (Lumi and others).

**The test: does any implementor have to act?** If anyone who uses these packages has to do
something because of the update, the change is breaking. This includes changing code,
configuration, permissions, their own interface implementation, routes, proxy or client;
running a migration; reinstalling or re-saving something; or updating several packages
together. It applies whether they must act to keep what worked before, or to get the
protection of a security fix.

Judge conservatively:

- If in doubt, it is breaking. "Unlikely", "only a few users", "a one-line change" and
  "they relied on a bug" are not reasons to call it non-breaking.
- Documentation, a migration script, a deprecation notice or an opt-out make a breaking
  change easier to handle. They don't make it non-breaking.
- It is not breaking only if you can show that implementors who do nothing are fine. Having
  to act only to use a new, optional feature is not breaking.

In particular, any of the following is a breaking change and must be called out explicitly:

- Changed/removed/narrowed signature of anything exported from a package's `src/index.ts`
  or declared in `h5p-server/src/types.ts`.
- **New required members on an interface** implementers provide (`IContentStorage`,
  `ILibraryStorage`, `ITemporaryFileStorage`, `IContentUserDataStorage`,
  `IPermissionSystem`, `ILockProvider`, `IFileSanitizer`, `IFileMalwareScanner`, …) —
  every downstream implementation breaks. A new _optional_ member does not, as long as
  implementations without it keep working as before and don't miss a security fix.
- New required constructor parameters on `H5PEditor` / `H5PPlayer` / managers.
- Changed config defaults in `H5PConfig`, renamed config keys, or changed env var names.
- Changed HTTP routes, request/response shapes, or status codes in `h5p-express`.
- Changed shape of `window.H5PIntegration` or anything the H5P core JS in the browser
  reads — that contract is fixed by the PHP core, not by us.
- Changed on-disk/database layout: content or library storage paths, MongoDB document
  shape, S3 keys, cached data. Existing installations must keep working, or the change
  must ship a migration and say so. If somebody has to run that migration, it is breaking.
- Stricter validation (`PackageValidator`, `ContentFileScanner`, semantics enforcement)
  that now rejects packages/content previously accepted. This is a behaviour break for
  existing users even when no type changed. Justify it, and consider making it opt-in
  via config.
- Changed translation keys in `h5p-server/assets/translations/` that downstream
  overrides may reference.

Avoid breaking changes: look for a deprecation path, an optional parameter or member, or
an opt-in first. If one is unavoidable, ask the user before you implement it. Its commit
needs a `BREAKING CHANGE:` footer that says what implementors have to do; without it,
Lerna releases the change as a minor or patch version.

### Correctness and Security

- Async: no missing `await`, no unhandled rejections or `Promise.all` failure paths, no
  race conditions around the lock provider and temporary files.
- Clean up resources: temporary files (`#tmp`), streams; release locks in `finally`.
- Throw `H5pError` with a translation key that exists in
  `packages/h5p-server/assets/translations/server/en.json` and a sensible HTTP status code.
- Never let unvalidated user input reach the filesystem. Watch out for path traversal in
  file names and zip-slip in package import.
- Check permissions via `IPermissionSystem` on every new entry point.
- Never weaken SVG sanitization or malware scanning.
- H5P semantics: dependencies resolve by exact major.minor; respect `runnable` and the
  difference between preloaded, editor and dynamic dependencies.

### Tests (hard requirement)

- _Every_ piece of added functionality is covered by a test, including each error and
  rejection branch.
- _Every_ bug fix ships a regression test that fails without the fix.
- Tests assert behaviour, not just that nothing threw. Inspect regenerated snapshots.
- Test storage-interface behaviour against _all_ implementations (filesystem **and**
  mongos3/S3).
- Tests belong in `packages/<pkg>/test/`, integration tests under the integration config,
  E2E tests in `packages/h5p-e2e`.
- Local `npm test` does **not** cover the Docker-dependent suites (Mongo/S3, Redis,
  ClamAV), html-exporter, integration and Playwright E2E. Green locally is necessary but
  not sufficient.

### Design and Scope

- Program to the interface; inject dependencies via the constructor instead of
  constructing them inline.
- Use existing helpers and mechanisms. Don't build a parallel one next to them.
- One change does one thing. Leave out unrelated drive-by changes, **except** tooling and
  agent configuration (`AGENTS.md`, `CLAUDE.md`, `.agents/`, `.claude/`, `.mcp.json`,
  scripts for working on the repo), which may ride along in any PR.

### Documentation

- Document user-visible behaviour, new config options and new interfaces under `docs/`.
- JSDoc on public methods and classes describes parameters, return value and thrown
  errors.
- A significant or contested design choice comes with an ADR in
  `docs/development/decisions/` (format: `0001-library-dependency-validation.md`).

## Agent Skills

Reusable workflows live in `.agents/skills/<name>/SKILL.md`. If your agent doesn't
discover them by itself, read the file and follow it when the task matches:

- `review-pr`: review a pull request
- `fix-issue`: reproduce and fix a bug from a GitHub issue
- `update-core`: update the H5P core and editor files to a new version
- `dependency-triage`: triage Renovate major-version PRs
- `update-translations`: sync all translation namespaces except `hub`
- `update-hub-translations`: sync the `hub` namespace
- `fix-advisory`: analyse, fix and review a security advisory; pushes to a private
  repository only

`.claude/skills/<name>` are symlinks to these directories, because Claude Code only
looks there. When you add a skill, add the symlink too:
`ln -s ../../.agents/skills/<name> .claude/skills/<name>`.

Write skills for any agent: no tool names, placeholders or paths that only one product
has. `npm run lint:agents` (part of `npm run lint`) checks this and the symlinks.

## CI Pipeline (GitHub Actions)

CI runs on GitHub Actions (`.github/workflows/ci.yml`). After the required
checks pass on `master`, the `release` job uses Lerna to version the packages
and publish them to npm using OIDC Trusted Publishing. Merging into `master` is
therefore a release; there is no release branch. See
`docs/development/releasing.md`.


## Git Hooks & Commits

Husky runs on every commit/push — code must pass before committing:

- **pre-commit:** `npm run lint` + `npm run format:check`
- **commit-msg:** commitlint (conventional commits)
- **pre-push:** `npm run test`

Commit format: `type(scope): description`
Types: `feat`, `fix`, `chore`, `test`, `refactor`, `docs`, `style`, `perf`
Example: `feat(h5p-server): add content user data context`
