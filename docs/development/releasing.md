---
title: Releasing
group: Documents
category: Contributing
---

# Releasing

**Merging into `master` publishes a release.** There is no release branch and no
manual publishing step. (The old `release` branch is retired; don't push to it.)

## What happens after a merge

Every push to `master` runs the [CI
workflow](https://github.com/Lumieducation/H5P-Nodejs-library/actions/workflows/ci.yml).
When all required checks have passed, its `release` job runs
[`scripts/release.sh`](https://github.com/Lumieducation/H5P-Nodejs-library/blob/master/scripts/release.sh),
which

1. determines the new version with Lerna, updates the changelogs and creates the
   version commit and the tag (e.g. `v11.0.19`),
2. pushes the commit and the tag to `master`,
3. publishes the packages to npm with [Trusted
   Publishing](https://docs.npmjs.com/trusted-publishers) (there is no npm token),
4. creates the GitHub release from the changelog.

If `master` has moved on while the checks were running, the job skips the
release. The run of the newer commit then releases all changes together.

As every merge can be a release, do the manual checks in the [test
plan](https://github.com/Lumieducation/H5P-Nodejs-library/blob/master/test-plan.md)
**before** you merge changes that need them.

## Which version is released

Lerna derives the version from the [conventional
commits](https://www.conventionalcommits.org) since the last tag:

| Commit                             | Version |
| ---------------------------------- | ------- |
| has a `BREAKING CHANGE:` footer    | major   |
| `feat`                             | minor   |
| any other type (also e.g. `chore`) | patch   |

Only changes to files in `packages/` lead to a release. If a merge only changes
other files (e.g. `docs/`), nothing is published.

Only packages that have changed, or that depend on a changed package, are
published. This is why the latest version numbers of the packages on npm can
differ.

## Checking a release

Check that the `release` job has succeeded and that the version is on npm:

```bash
npm view @lumieducation/h5p-server version
```

A successful job alone doesn't prove that something was published, as the job
also succeeds if it skips the release.

## When a release fails

- **A check failed before the `release` job:** nothing was published. Re-run the
  failed jobs if the failure was a fluke, otherwise merge a fix.
- **The tag exists, but packages or the GitHub release are missing:** resume the
  publication. Open the CI workflow on GitHub, select _Run workflow_ on `master`
  and enter the tag (e.g. `v11.0.19`) as `publish_tag`. This only works for the
  latest tag. Packages that are already on npm are skipped.

The `release` job refuses to create a new version until the GitHub release of
the previous tag exists. If later releases fail with a message about the
previous tag, resume that one first.

Don't publish from your own computer. The `publish:*` and `release:*` scripts in
the root `package.json` are not used by the CI pipeline.

## Security fixes

Pull requests in this repository are public, and so is the vulnerability as soon
as you push a fix. Prepare fixes for unpublished vulnerabilities in a [GitHub
security
advisory](https://docs.github.com/en/code-security/security-advisories) with a
private fork, merge when you are ready to release, and publish the advisory once
the fixed version is on npm.
