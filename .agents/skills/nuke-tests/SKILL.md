---
name: nuke-tests
description: Audit the test suite against docs/code-style/testing.md, and cut the tests that don't earn their place.
disable-model-invocation: true
argument-hint: "Paths to audit, or nothing for the whole suite"
---

# Nuke tests

A test costs a run on every PR, and a flaky one costs trust in every red. It earns that cost only by guarding a bug a user would hit, with a break that turns it alone red. This skill audits the suite and cuts the rest.

The scope is the paths the user names, or the whole suite.

## Before you start

- Start only when `git status` shows no changes: the reviewers restore the code after each break and the cuts edit test files, so the user's own edits would be lost. If it shows any, ask the user to commit their work first.
- Read `CODE_STYLE.md`, then what its line "Write, run, fix or delete a test" loads: `/tdd` and `docs/code-style/testing.md`. `testing.md` is the rubric: every verdict cites the section that decides it.
- Read the non-developer's path in `docs/prd/01-initial-release/01-product.md`, `docs/provider-dependencies.md`, and each ADR the section "Keep a guard on what the app can't lose" names.

## 1. Baseline

- List every test with `bun run scripts/vitest.ts list --json=<file>`, and every test file with `git ls-files '*.test.*'`. Explain each file on disk that Vitest doesn't list.
- Run the suite once with Vitest's JSON reporter, and record each file's time and each project's test count.
- Run each `.browser.test.ts` under node: copy it beside itself as `<name>.node-probe.test.ts`, run that with `--project node`, record which tests pass, and delete the copy. A test that passes there needs no browser.

Done when every test file in scope has its time, its project, and, for a `.browser.test.ts`, its node result, and each test file Vitest doesn't list has its reason.

## 2. Audit

Batch the files in scope by module. Brief a subagent with [auditor.md](auditor.md) for each batch, twice, with the two passes blind to each other. Where they disagree on a test, a third pass decides it. Give each pass its files, their baseline rows, and the docs above.

Done when every test in scope has one verdict and its reason.

## 3. Over-cut review

Every Delete and Merge whose row names an issue it pins or an area of "Keep a guard on what the app can't lose" goes to a reviewer briefed with [reviewer.md](reviewer.md). A break edits the code, so the reviewers run one at a time.

Done when each of those cuts names its break and the surviving test that went red, or is turned back to Keep.

## 4. Cut

- Delete the tests marked Delete or Merge, matched by `describe` path and title, and fold each Merge into its target. For a `.each` row, remove that row from its table and leave the rest. Move each Move to node test to a `.test.ts` beside its file.
- Remove the helpers, fixtures and imports only the deleted tests used; `bun run knip` names the exports left unused.
- Run `bun run check`, then the suite with the JSON reporter as in step 1.

Done when every Delete, Merge and Move to node verdict is applied and `bun run check` passes.

## 5. Report

Tell the user:

- Tests and time per project, before and after, from the two runs.
- The cuts per `testing.md` rule.
- Each break from step 3, and the test that went red.
- The To node later list, as follow-up work.
- Each test file Vitest doesn't list, and its reason.

Done when the user has all five.
