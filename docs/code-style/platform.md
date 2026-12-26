# Platform

## Keep functions small. Enforced by: complexity, max-lines

Reaching one means the code wants splitting, and the `lint-fixing` skill has the split.

## Parse rather than assert, and derive types from the schema. Enforced by: @typescript-eslint/no-unsafe-type-assertion, anti-slop/no-runtime-typeof

- Data that crosses a process boundary is parsed by its Zod schema, and its type derives from that schema ([ADR 0015](../adr/0015-types-derive-from-schemas-ipc-contract.md)).
  A hand-written type that repeats a schema is a second source of truth, and drifts from it.
- Prefer inference. Annotate where a type is a deliberate contract between functions.

## Edit only the code this repo owns

- A skill listed in `skills-lock.json` is installed from upstream, and `bun run skills:update` overwrites it. To add to one, put the rule in the topic file that `CODE_STYLE.md` names beside it; other skills call it by name and would skip a wrapper, while `CODE_STYLE.md` sends every task that loads it to the topic too. Change the skill itself upstream, or wrap it in a skill of our own when no topic fits.
  The skills in `.agents/skills/` that `skills-lock.json` does not list are ours, and we edit them in place.
- `tooling/lint/anti-slop/` is a vendored copy of upstream, and the `install-anti-slop` skill updates it. Its `UPSTREAM.md` records the source commit, the local changes and the update steps.

## Record a decision in an ADR, and a fact about the code in its topic file

- An ADR in `docs/adr/` records one decision and why. It changes when the decision changes, never when the implementation does.
- A sentence that names a file, an export or a script belongs in the topic file under `docs/code-style/` that covers it, or in a comment at that code, citing the ADR.
- A domain term lives in `GLOSSARY.md`. Write, amend or supersede an ADR or a Glossary entry through the `domain-modeling` skill.
