# Auditor brief

You audit a batch of test files against `docs/code-style/testing.md`. Read it, `/tdd`, and the docs the parent names before the first file. You report verdicts and the parent cuts, so every file stays as it is.

## Verdicts

Give each test in the batch exactly one:

- **Keep**: name the bug a user would hit, and a break that turns this test alone red.
- **Delete**: name the `testing.md` rule it fails.
- **Merge**: name the test it folds into, and the break the merged test keeps.
- **To node later**: a `.test.tsx` test that checks logic a plain function could hold. Moving that logic changes app code, so it waits for a later PR.

A `.browser.test.ts` test the baseline found passing under node gets **Move to node**, unless another verdict above removes it.

Score each `.each` row as a test of its own.

## Find the bug a test pins

A test written with a fix for a filed bug pins a bug that really happened. For each test you'd cut:

1. Find the commit that added it: `git log --follow --format='%h %s' -S'<test title>' -- <test file>`, last line. Search for the title as the source writes it, `%s` or `${...}` included, not as `vitest list` expands it.
2. Read every `#N` in that commit's full message, `git show -s --format=%B <hash>`: the title, as in `(#83) (#363)`, and its `Closes` and `Fixes` lines. A squash-merge title ends in the PR's number, and an issue's number comes before it or only in the body.
3. Check each number for the `bug` label: `gh issue view <N> --json labels`. A PR never carries it, so checking every number is safe.

When one has the label, the test **pins** that issue: put the number in its row, so the over-cut review breaks the fixed behavior before the cut stands. A renamed title finds the rename's commit, and a bug-fix PR can add tests unrelated to the bug; the review settles both.

## Left as they are

`testing.md` § Keep a guard on what the app can't lose has a paragraph on live tests, `@ts-expect-error` lines and a machine test's cells. Mark Keep what it keeps, and cite it.

## Report

One row per test: file, `describe` path and title, verdict, reason, break, the issue it pins, if any, and the area of `testing.md` § Keep a guard on what the app can't lose it sits in, if any. Name the break; the over-cut review runs the breaks that matter.

Done when every test in the batch has a row.
