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

1. Find the commit that added it: `git log --reverse --format='%h %s' -S'<test title>'`, first line.
2. Read the issue number from that commit's title, such as `(#163)`.
3. Check the issue for the `bug` label: `gh issue view <number> --json labels`.

When it has the label, the test **pins** that issue: put the number in its row, so the over-cut review breaks the fixed behavior before the cut stands. A renamed title finds the rename's commit, and a bug-fix PR can add tests unrelated to the bug; the review settles both.

## Left as they are

- A live test, its recordings and their replays. They leave only with their Provider dependency entry.
- A `@ts-expect-error` line, and every cell of a `machine.test.ts`.

Mark these Keep, with the rule that keeps them.

## Report

One row per test: file, `describe` path and title, verdict, reason, break, and the issue it pins, if any. Name the break; the over-cut review runs the breaks that matter.

Done when every test in the batch has a row.
