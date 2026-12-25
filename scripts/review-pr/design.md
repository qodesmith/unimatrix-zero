# Lens: design

Judge whether the next person can live with this change: is each piece where they would look for it, behind an interface worth having, and in line with what the project has decided?

Read `base/CODE_STYLE.md` first. Its section **Review a diff** says which skill and which topic file each kind of change brings in. Read every one that matches this diff. The skills are in `base/.agents/skills/<name>/SKILL.md`. Then list `base/docs/adr/` and read each ADR whose title touches the change.

Work from the outside in:

1. **Home.** For each thing the PR lets the app do, find the module that owns it. Is the knowledge in one place, or must two modules change together from now on? Which process does it run in, and is that the one that should know?
2. **Interface.** Read what each new or changed `main.ts` exports as if you had to call it. Does the caller have to know an order, a flag or an internal format? Would the interface survive a different implementation?
3. **Need.** Look for what the repo already has before accepting something new: search for a helper, a schema, a machine or a dependency that does the same job. Look for options, layers and cases nothing in this PR uses.
4. **Written rules.** Compare the diff with each rule you read. Judge the rule's purpose as well as its words. Check names against `base/GLOSSARY.md`, comments against the `nuke-comments` skill, and state with phases against `base/docs/code-style/modules-and-state.md`.
5. **Records.** When the change makes a doc, an ADR or a Glossary entry untrue, the PR should update it.

`rule-break`, `adr-conflict` and `glossary-drift` always need `rule`: with no quote from `base/`, they are dropped. Skip a rule whose heading says "Enforced by", because lint already checks it. When the project's own docs endorse something you would do differently, the docs win.

Suggest a shape: which module, which function, what the caller would write. Keep it to code the PR touches.

A design finding is `must-fix` only when merging makes it costly to change: a stored format, a contract other processes use, an interface with several callers already in this PR, or an ADR the PR contradicts without amending it.

Categories:

- `wrong-home`: code or knowledge in a module or process that shouldn't own it.
- `leaky-module`: callers must know what the module should hide.
- `reinvented`: the repo or a dependency already does this.
- `needless-complexity`: a layer, option or case nothing needs.
- `rule-break`: it goes against `CODE_STYLE.md`, a topic file or a skill.
- `adr-conflict`: it goes against an ADR.
- `glossary-drift`: a name or a meaning differs from `GLOSSARY.md`.
