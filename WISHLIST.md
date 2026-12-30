# Wishlist

These are the larger pieces of work that would make the most difference
to organizations running this library in production. Each one is a
self-contained package that can be scoped, quoted and funded on its own —
and each is something you can point at when requesting budget internally.

Interested in funding one of them, or in something that isn't listed
here? See [SPONSORING.md](./SPONSORING.md) for how sponsored development
and paid services work.

### Catch up with H5P core 1.28

The upstream H5P core has moved on and content authors have moved with
it. Bringing the library up to current API level — and putting a process
in place to track future core releases instead of falling behind again —
is the single most frequently asked-for item. ([#4421](https://github.com/Lumieducation/H5P-Nodejs-library/issues/4421))

### Mass content upgrade

The PHP implementation can upgrade all content of a given content type to
a newer library version; this library cannot. That's a real operational
gap for anyone hosting content at scale, because today a library update
leaves existing content stranded. It also has a knock-on effect: without
an upgrade path, packages with unsatisfied library dependencies have to
be rejected outright on import, which is why content types like
Branching Scenario can't be installed standalone from the Content Type
Hub. Upgrades run client-side in PHP — running them server-side in Node
is the interesting part. ([#590](https://github.com/Lumieducation/H5P-Nodejs-library/issues/590))

### Finish the ESM migration

The test suite has already moved to Vitest. Phase 2 is the hybrid
ESM/CJS build, so ESM-only dependencies work at runtime instead of being
worked around by pinning old versions of `cache-manager`, `flat` and
others. Every month this waits, the pinned-dependency workarounds get
more expensive and more of the ecosystem becomes unreachable.
([#4398](https://github.com/Lumieducation/H5P-Nodejs-library/issues/4398),
[ESM_MIGRATION_PLAN.md](./ESM_MIGRATION_PLAN.md))

### Repair and modernize HTML export

Self-contained HTML export is one of the library's most distinctive
features and it currently has several serious defects: it breaks with
recent versions of H5P.Video (a strict-mode conflict during
minification), MathJax fails to load in exported files so MathDisplay
content is unusable, the player UI is always English regardless of
content language, and exports are slow enough to dominate the
integration test suite. Traditional Chinese filenames break exports on
Windows. Fixing these as one package is considerably cheaper than fixing
them one at a time. ([#4197](https://github.com/Lumieducation/H5P-Nodejs-library/issues/4197), [#4225](https://github.com/Lumieducation/H5P-Nodejs-library/issues/4225),
[#3957](https://github.com/Lumieducation/H5P-Nodejs-library/issues/3957), [#2382](https://github.com/Lumieducation/H5P-Nodejs-library/issues/2382), [#981](https://github.com/Lumieducation/H5P-Nodejs-library/issues/981))

### Performance and scale

Aggregate CSS and JS into combined files to cut HTTP requests per page
load, the way the PHP implementation does, and stop duplicating core
scripts and styles when a player is opened. This is the package with the
most direct effect on end-user page load times for high-traffic sites.
([#3471](https://github.com/Lumieducation/H5P-Nodejs-library/issues/3471), see also the [status
page](./docs/development/status.md))

### Domain event logging and statistics

There's a debug logger, but no way to log domain events — library usage
by author, views of embedded content, and the other events the PHP
server emits. Anyone who needs usage reporting or analytics currently has
to build it themselves from the outside. ([status
page](./docs/development/status.md))

### Complete content validation

Content is currently validated against library semantics for text fields
only. Full semantics validation — and stricter checking of uploaded
content files — closes a category of both correctness and security
issues. ([#84](https://github.com/Lumieducation/H5P-Nodejs-library/issues/84), [status page](./docs/development/status.md))

### Frontend components

The web and React components have a set of long-standing rough edges:
switching languages doesn't update core language strings, tearing down
the editor in a single-page app leaves H5P core console errors behind,
there's no fit-to-height sizing option, and the Branching Scenario editor
has loading problems. Relevant if you embed the editor in an SPA.
([#1234](https://github.com/Lumieducation/H5P-Nodejs-library/issues/1234), [#1306](https://github.com/Lumieducation/H5P-Nodejs-library/issues/1306), [#1782](https://github.com/Lumieducation/H5P-Nodejs-library/issues/1782),
[#1789](https://github.com/Lumieducation/H5P-Nodejs-library/issues/1789))

---

Smaller bugs and feature requests live in the [issue
tracker](https://github.com/Lumieducation/H5P-Nodejs-library/issues). Have something else in mind? Open a discussion — it keeps
scoping transparent and gives you something concrete to point to when
requesting budget internally.
