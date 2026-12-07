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

## Left as they are

- A live test, its recordings and their replays. They leave only with their Provider dependency entry.
- A `@ts-expect-error` line, and every cell of a `machine.test.ts`.

Mark these Keep, with the rule that keeps them.

## Report

One row per test: file, `describe` path and title, verdict, reason, break. Name the break; the over-cut review runs the breaks that matter.

Done when every test in the batch has a row.
