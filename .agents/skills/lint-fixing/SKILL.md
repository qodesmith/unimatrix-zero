---
name: lint-fixing
description: 'Use when a lint error has a gotcha the obvious fix misses: complexity, max-lines, no-unsafe-type-assertion, promise-function-async, switch-exhaustiveness-check, unbound-method, or any anti-slop rule.'
---

# Lint fixing

When one of these rules fires, read its file before you fix the code.
A rule that is absent here has no known gotcha, so fix it normally.

- `complexity`: [complexity.md](complexity.md)
- `max-lines`: [max-lines.md](max-lines.md)
- `@typescript-eslint/no-unsafe-type-assertion`: [no-unsafe-type-assertion.md](no-unsafe-type-assertion.md)
- `@typescript-eslint/promise-function-async`: [promise-function-async.md](promise-function-async.md)
- `@typescript-eslint/switch-exhaustiveness-check`: [switch-exhaustiveness-check.md](switch-exhaustiveness-check.md)
- `@typescript-eslint/unbound-method`: [unbound-method.md](unbound-method.md)
- `anti-slop/*`: the rule's source in `tooling/lint/anti-slop/rules/`, and its violation example in the [upstream README](https://github.com/dmmulroy/anti-slop#violation-examples)

## Disable a rule only with its reason

Fix the code first.
When the code is right and the rule is wrong for it, such as a real I/O boundary that takes `unknown`, disable the rule on that line and give the reason after `--`, so a reviewer can argue with it:

```ts
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the IPC boundary: CommandSchema parses it below
```

When one rule fires on several lines of a file for the same reason, disable it once on the file's first line instead, with that reason:

```ts
/* oxlint-disable no-bitwise -- the index file's entries hold bit fields */
```

A disable comment that stops suppressing anything fails the lint run, so delete it with the code it covered. Lint doesn't flag a comment whose rule is off for that file, so when you turn a rule off, grep for its name without the prefix (`no-unsafe-type-assertion`) and delete its disable comments. A comment can say `typescript/` where `bunfig.toml` says `@typescript-eslint/`.
