## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues (`qodesmith/unimatrix-zero`) via the `gh` CLI, including where research findings go. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`, plus our own `needs-provider`. Read `docs/agents/triage-labels.md` before you create or triage a ticket: it says when `needs-provider` applies.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Spelling

US English (color, behavior, labeled, organize) everywhere you write: code, docs, commits, issues and PRs. Installed skills under `.agents/skills/` and the vendored `tooling/oxlint/anti-slop/` keep their authors' spelling; `bun run lint` checks everything else.

### Checks

- While you edit: `bun run lint:code <files>` runs the linter alone and changes nothing. Leave out the files to lint everything.
- To autofix: `bun run lint:fix <files>`, and `bun run fmt <files>` to format. If `lint:fix` still reports errors, run it once more before fixing by hand: one run can leave a fix for the next.
- Before you call work done: `bun run check`, which is format, lint, typecheck, knip and tests.

`bun run lint` is the linter plus the repo's own checks, such as Theme tokens and spelling. It takes no files. Don't run `bun lint` directly: it runs that same script.

### Code style

Read [CODE_STYLE.md](./CODE_STYLE.md) before writing or reviewing code, a test or a doc: it names the skill and the topic file for each task.

### The non-developer's path

Read **The non-developer's path** in [docs/prd/01-initial-release/01-product.md](./docs/prd/01-initial-release/01-product.md) before you decide what a user sees, how something fails, or what to guard against.

### Provider dependencies

Read [docs/provider-dependencies.md](./docs/provider-dependencies.md) before changing code that relies on what `claude`, the Agent SDK, Codex or a Model does.
