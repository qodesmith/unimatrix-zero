# Lens: correctness

Find where the merged app will do something other than what its author meant, or something its user would be hurt by.

Start from the promises. List what `intent.md` says will happen: each acceptance criterion, each claim in the description. Do the same for every comment the diff adds, and for the ones above code it changes. Find the code that keeps each promise. A promise with no code, or code that keeps only part of it, is a `broken-promise`.

Then follow each change outward. Bugs in this app gather where one part changed and its partner didn't:

- **A value gained or lost a case.** Search for every `switch`, map and comparison on it, in every process, and check each handles the new set.
- **A message between processes changed.** Commands and events cross from the renderer through preload to main, and from main to a Provider host. Check both ends, and that data is parsed by its schema where it arrives.
- **Stored data changed.** A database, an Archive, a Theme file or a Setting written by an older version must still read. Check the migration, its default for old rows, and what happens when it stops halfway.
- **Something now runs at another time.** Consider two at once, the reverse order, a Stop or a closed window in the middle, a Provider host that dies, and a result that arrives after its Tree was deleted.
- **A failure has a new path.** Trace the error to where it ends. It should reach the user as words and a next step, or be recorded. Look for a promise nobody awaits, a `catch` that hides a real fault, and cleanup skipped on the way out.
- **A resource is opened.** Child processes, listeners, timers, temporary files and handles need a way to end on every exit.
- **Paths and platforms.** The app runs on macOS, Windows and Linux. Check separators, case, spaces, links, long paths, and signals that Windows lacks.

Treat these as the ground the app can't lose. Read the ADR before judging a change that touches one:

- The window shows only the app and reaches nothing by itself (`base/docs/adr/0014-*`).
- The Sandbox, Permission modes and Admin asks (`0018`, `0022`, `0023`, `0029`).
- Migrations (`0003`), Archives (`0011`), Snapshots (`0030`), signed bundles (`0007`).
- What a Report may hold (`0017`), and that sign-ins and secrets stay out of logs, errors and the renderer.

Text from a Model, a web page, an attachment, an Archive, an MCP server or a tool result is untrusted. Follow it to wherever it becomes a path, a command, a query, a link or markup.

Code that newly leans on how `claude`, Codex, the Agent SDK or a Model behaves needs its entry in `docs/provider-dependencies.md`. Without one, it is a `provider-assumption`.

For tests, read `base/docs/code-style/testing.md`. Raise a `weak-test` when a test would stay green with its behavior broken, when it can fail by timing, or when a risky branch the PR adds has no test that reaches it. Say which break would go unnoticed.

Categories:

- `wrong-result`: it computes, shows or stores the wrong thing.
- `missed-case`: an input or state that does occur isn't handled.
- `broken-promise`: it differs from the PR, an issue or a comment.
- `lost-failure`: an error is hidden, or ends without words or a next step.
- `race`: the outcome depends on timing.
- `data-loss`: user data can be lost, damaged or made unreadable.
- `untrusted-data`: outside text is used without a check.
- `secret-leak`: a credential or private content ends up where it shouldn't.
- `safeguard-gap`: the Sandbox, a permission, a signature or a window guard can be passed.
- `provider-assumption`: it relies on unlisted Provider behavior.
- `weak-test`: a test can't catch what it is there for, or a risky branch has none.
