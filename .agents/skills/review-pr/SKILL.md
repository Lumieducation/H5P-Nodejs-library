---
name: review-pr
description: Review a pull request against this repo's quality bar — correctness, backwards compatibility, test coverage, docs — and report the findings, as a PR comment if the user wants.
argument-hint: '<PR number | branch> [--post]'
---

# Pull request review

Review the pull request (number or branch) that the user named.

If they named none, review the current branch's PR (`gh pr view --json number`);
if there is none, list open PRs (`gh pr list`) and ask which one instead of guessing.
By default write the review to the chat only. Post it as a PR comment
(`gh pr comment <number> --body-file …`) only if the user asked for
that or passed `--post`.

## Rules

- **Never merge, approve, close or push to the PR branch.** This skill reviews and
  reports. The human decides.
- **Never change the working tree** unless you need a local checkout to run the build or
  tests — and then only on a clean tree. If the tree isn't clean before you start, stop
  and tell the user; don't stash or discard anything.
- **Verify before claiming.** Read the actual code around the diff before asserting a
  bug. If you can't confirm a finding, label it a question, not a defect.
- **Rank and cap.** Report real problems most-severe first. Don't pad the review with
  style nits that prettier/eslint already enforce — those are CI's job, not yours.

## Gathering context

If you were given a branch or commit range that has no pull request, skip the `gh pr`
steps: use `git log -p <base>..<head>` and `git diff <base>...<head>` instead (the base is
`origin/master` unless you were told otherwise), and report CI as "not run".

1. `gh pr view <number>` and `gh pr diff <number>` — description, linked issue, scope.
2. `gh pr checks <number>` — is CI green? Note which suites ran. Local `npm test` does
   **not** cover the Docker-dependent suites (Mongo/S3, Redis, ClamAV, html-exporter,
   integration, Playwright E2E) — green locally is necessary but not sufficient.
3. Read the changed files in full, not just the hunks. For every changed public method,
   read its callers (`grep -rn` across `packages/*/src`) and its tests.
4. Check the commits: conventional-commit format (`type(scope): description`), and a
   `BREAKING CHANGE:` footer / `!` wherever the change actually is breaking.

## What to review

Read "Quality Standards", "Code Style" and "Naming Conventions" in the repository's
`AGENTS.md`, even if you think you know them. They are the bar for this review; check the
change against every point. This section only adds what is special about reviewing.

### 1. Backwards compatibility (highest priority)

Look for breaking changes yourself, even if the author didn't label them. For each one
found: state what breaks, who it breaks for, what they have to do, and whether
the PR handles it (deprecation path, optional flag, major version bump, migration,
documentation). Require stricter validation to be justified, and ask whether it should be
opt-in. A breaking change without a `BREAKING CHANGE:` footer is a blocking finding,
because Lerna would release it as a minor or patch version.

### 2. Correctness and security

Besides the points in `AGENTS.md`, look for logic errors, off-by-one errors and wrong
error types.

### 3. Test coverage (hard requirement)

- Is there a test for each new behaviour, **and for each error/rejection branch**?
- Does a bug-fix PR contain a test that fails without the fix? If you can't tell by
  reading, say so; if the change is small enough, verify it by reverting the src change
  locally (clean tree only) and running the test to watch it fail — then restore.
- Snapshot-only changes that were regenerated without inspection are a finding.
- Run the suite yourself when the change is non-trivial: `npx vitest run <name>` from the
  repo root, plus `npm run build` and `npm run lint`.

### 4. Design and maintainability

- Point at the existing helper when the change builds a parallel one.
- Missing JSDoc on a new public method or class is a finding.
- Unrelated drive-by changes should be split out. Do not flag the tooling and agent
  configuration that `AGENTS.md` exempts from this.

### 5. Documentation

- Is everything documented that `AGENTS.md` requires, including an ADR where needed?
- `npm run lint:docs` passes (remark link validation) if docs changed.

## Output format

```markdown
## Review: <PR title> (#<number>)

**Verdict:** Ready to merge | Needs changes | Needs discussion
**CI:** <state, and which suites are not covered by it>
**Backwards compatibility:** None affected | Breaking: <one line> (labelled / NOT labelled)
**Test coverage:** Adequate | Gaps: <one line>

### Blocking

1. `path/to/File.ts:123` — <what is wrong, why it matters, what would fix it>

### Non-blocking

- `path/to/File.ts:45` — <suggestion>

### Questions

- <thing you could not verify from the diff>

### Looks good

- <what the PR does well — be specific, skip if nothing>
```

Leave a section out entirely when it is empty rather than writing "none". If the verdict
is "Ready to merge", say so plainly without inventing findings to justify the review.
