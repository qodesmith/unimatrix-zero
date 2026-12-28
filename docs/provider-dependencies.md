# Provider dependencies

The places where the app relies on what a vendor program (`claude`, Codex's app-server), the Agent SDK or a Model happens to do, where an upgrade could change it without a type or a test noticing. The list started from the audit in [#203](https://github.com/qodesmith/unimatrix-zero/issues/203#issuecomment-6781652892).

The list covers the app alone. What only a maintainer script relies on, such as the `claude -p` flags in `bun run release:notes`, gets no entry: the script runs whatever `claude` is on the maintainer's `PATH`, and the live checks run the app's pinned builds.

An entry goes stale from either side:

- **Provider side:** a vendor upgrade, or the vendor's servers, changes the behavior. A dependency breaks, or a workaround is no longer needed.
- **App side:** the app removes the workaround or stops relying on the behavior, so the entry no longer describes anything.

## Adding, changing or removing an entry

A change that adds a Provider dependency or workaround adds its entry here, with a live check or a reason, in the same PR. A change that removes one removes its entry and its check. `bun run lint` fails when an entry has neither a check nor a reason, or when a test names an id that isn't here.

Entries describe behavior, never line numbers: the most specific pointer is a module name (`claude-driver`, `turns`).

| Field          | What it holds                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| Id             | A stable kebab-case name that links the entry to its check                                             |
| Kind           | D (an upgrade could quietly break it), W (an upgrade could make it unnecessary), or D/W                |
| Provider       | Claude, ChatGPT or both                                                                                |
| Relies on      | The Provider's behavior, in the Provider's terms                                                       |
| App side       | What the app does that depends on it, by concept, naming a module at most                              |
| User would see | What breaks if the behavior changes                                                                    |
| Changed by     | `upgrade`, or `upgrade + drift` when the vendor's servers or the Model can change it without a release |
| Check          | `` `[dep:<id>]` `` and where its live check is, or `none: <reason>`                                    |

A live check is a test whose name carries `[dep:<id>]` (one test can carry several), in a `*.live.test.ts` that runs a real, signed-in vendor program. For a W entry, the check asserts the Provider still shows the problem the workaround exists for, so it fails once the workaround is no longer needed. `none: <reason>` is for a check that isn't possible or isn't cheap.

## Checking the list: `bun run provider-checks`

Live checks need the maintainer's signed-in account, so they never run in CI. They use the checkout's own dev data: run `bun run dev` in the checkout to be checked and connect Claude and ChatGPT, so it holds the pinned builds and both sign-ins. Then, on the maintainer's machine, `bun run provider-checks`:

1. Runs the `[dep:]` live checks and the `[records]` live tests with `UZ_RECORD=yes`, so each test that writes a recording rewrites it from the pinned builds. [Which live tests a run runs](#which-live-tests-a-run-runs) says which. A live test that fails runs once more, and the result names each one that passed only on that retry. A retried `[records]` test's recordings all come from the try that passed: a recorder writes a file only while no later recorder has claimed it (`claimRecordings` in `test-recordings`), and the retry's recorder claims its files when it is created, so a vendor program the first try left running writes nothing when it exits.
2. Commits no recordings when a live test fails or a recording that a test in the run writes, or one the PR changes, wasn't rewritten, and says why; what the run did rewrite stays in the checkout, uncommitted. Otherwise, on a clean checkout of the PR's head, it commits the new recordings, when the run changed any.
3. Has an agent on the maintainer's own `claude` login read entries against the current code and the pinned builds, and report the ones that no longer hold on either side. [Which entries a run reviews](#which-entries-a-run-reviews) says which.
4. Runs the everyday tests against the recordings the run left.
5. Posts the results in one comment on the open PR that CI's gate holds, tied to a commit. When it committed recordings, that is the new commit, which it pushes once the comment is up. Otherwise it is the PR's head, and it re-runs that PR's gate. With more than one such PR open, pass `--pr <n>`. With none open, or when the checkout isn't a clean copy of the PR's head, it prints the results, posts and commits nothing, and says why.

The gate holds two kinds of PR:

- A bump PR: any PR that moves a vendor pin, the version of `claude` or `codex` under `vendorPrograms` in `app/main/src/modules/vendor-programs/dev-manifest.json`, or the Agent SDK version in `app/provider-host/package.json`. A bump of the `git` vendor program is not one (ADR 0024).
- A PR that changes a live test (`*.live.test.ts`), a recorder (`recording.ts`) or a file under a `recordings/` folder, since its recordings must come from its live tests as they now stand.

A change to a TypeScript or JavaScript file's comments, layout or types alone counts as no change, here and in the list below (`scripts/same-code.ts`): with their types erased, the file's two versions parse to the same syntax tree. Three changes still count:

- a comment that names an `@` tag or a `__PURE__`-style mark, when it is added, changed or reordered, since a tool may read it, as Vitest reads `@vitest-environment`;
- an `import` that becomes an `import type` or the reverse, since only the first loads its module;
- any change to a generated Codex protocol type, since the Codex live test compares the file's text.

`bun run provider-checks` doesn't apply this when it looks for the PR to run for: it still takes such a PR as one. Its run then finds no live test changed in that file.

CI's "Provider checks on a vendor bump or a live test change" job keeps such a PR red until a passing result of the repo owner's covers its current head commit (below): every check the run made passed, no reviewed entry is stale, every recording its live tests write, and every recording the PR changes, was re-recorded and the everyday tests passed. A check or a review the run left out as `not needed` passes only when the PR moves no pin. Every other PR passes that job.

With no result for the head commit, the owner's newest result carries over when it passed, its commit is still in the PR's history, and nothing changed since then needs a new run. These changes do:

- a live test (`*.live.test.ts`), or any file a live test imports at any depth, as Vitest's own import walk finds it (`scripts/changes-since.ts`), which covers the recorders, the drivers and every module they load. Vitest also counts its config and its global setup as reaching every test;
- a recording, since a hand edit means it no longer comes from a live test;
- a generated Codex protocol type (under `app/provider-host/src/modules/codex-driver/protocol/`), since the Codex live test checks the folder against what the pinned Codex generates, which Vitest's import walk doesn't see;
- a vendor pin file or the lockfile (`dev-manifest.json`, `app/provider-host/package.json`, `bun.lock`);
- a workspace `package.json`, since its `exports` and `imports` decide which file a live test's import loads, which Vitest's import walk doesn't see.

Every other change carries the result over: docs, replay tests, the app's UI code, scripts outside a live test's imports, the root `package.json`, CI config. The job names the result it carried over, or each file that needs the new run and why. While the fakes and the recorders share modules, a change to `app/provider-host/src/modules/test-recordings/main.ts`, the fakes' shared script, still needs one.

Entries the vendor's servers can change (`upgrade + drift`) are checked only when the run happens; run it by hand at any time to catch drift between releases.

### Which live tests a run runs

A live test shows what the pinned builds do with what the test sends, so it is due when a pin moves or the test itself changes. Here a live test is one that carries `[dep:]` or `[records]`: a run never runs the others.

- **A bump PR:** every live test, whatever else the PR changes.
- **A PR that moves no pin:** only the live tests it adds or changes, compared with the PR's merge base (`scripts/live-test-selection.ts`):
  - a test that is new, moved into another `describe`, or whose call differs: its title, its body, its time limit or the condition it runs under. Comments, layout and types don't count, as above;
  - every test in a live test file that changed anywhere outside a test, such as an import or a helper the tests share, and every test in a new file;
  - every `[records]` test in the module of a recorder (`recording.ts`) the PR changes;
  - the `[records]` tests that name a recording the PR changes, in that recording's module.

  The result names the tests that ran and counts the rest as `not needed`, with each live check none of them carries. Only the recordings those tests name, and every recording the PR changes, must be rewritten: a hand edit to a recording no test names still fails the run.

- **A run with no PR to post on:** every live test. That covers a run with no such PR open, and one from a checkout that isn't a clean copy of the PR's head.

A change to code a live test imports from another file, such as a driver, puts no live test up to run in a PR that moves no pin: those tests wait for the next bump PR. When such a change could alter what a live test sends or reads, run `bun run provider-checks --all`: it runs every live test on any PR, and its result counts none as `not needed`.

### Which entries a run reviews

A review asks whether the pinned builds still behave as an entry says, so it is due when a pin moves or the entry itself changes.

- **A bump PR:** every entry, whatever else the PR changes.
- **A PR that moves no pin:** only the entries it adds or changes, which are the ones whose Id is new or whose fields differ from the list on the PR's merge base. The result counts every other entry as `not needed`, which passes. A change to an entry's title, to the entries' order or to the text above `## Entries` puts no entry up for review: none of them states what a vendor does.
- **A run with no PR to post on:** every entry.

An entry that goes stale on the app side in a PR that moves no pin and leaves the entry alone therefore waits for the next bump PR, as it does in every PR the gate doesn't hold.

## Entries

### Cut-short Replies

- **Id:** `cut-short-replies`
- **Kind:** D
- **Provider:** both
- **Relies on:** when a Reply is cut short, the vendor program writes its own note into the session, and the AI reads it on the next message. Claude adds a user entry `[Request interrupted by user]` after a Stop, and an assistant entry `No response requested.` under the Model name `<synthetic>` when it resumes after being quit or killed. Codex writes a `<turn_aborted>` message when it's quit gracefully, and nothing when it's killed. None of this is documented.
- **App side:** a stopped or interrupted Reply can be continued (`turns`), and the next Prompt goes on in the same session, resumed from the app's own copy (`claude-driver`, `codex-driver`). The app writes nothing of its own about the cut, so these notes are all the AI learns about it.
- **User would see:** on the next message the AI carries out the cut-short Prompt again, or remembers more or less than the Thread shows.
- **Changed by:** upgrade + drift. The program writes the notes, and the Model decides how to read them.
- **Check:** `[dep:cut-short-replies]` in `claude-driver`, for Claude's Stop note. Claude's note after a quit, and every Codex note, have no check yet: each needs a live Reply killed mid-stream and resumed.

### Codex's thread databases

- **Id:** `codex-history-databases`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** Codex resumes a thread from the rollout file under `CODEX_HOME`, even though it also keeps the thread's history in its own databases (`thread_history_1.sqlite`, `state_5.sqlite`). A rollout written over with an earlier copy wins over what the databases saw.
- **App side:** `codex-driver` saves only the rollout files Codex names, and rewinds an unloaded thread by writing the app's copy over its rollout before resuming it. Nothing in the app reads or writes the databases.
- **User would see:** after a Retry or a deletion, the AI still remembers the failed or deleted Turns.
- **Changed by:** upgrade
- **Check:** `[dep:codex-history-databases]` in `codex-driver`: a Retry's rewind on a home whose databases saw the failed Prompt.

### Sessions across versions

- **Id:** `sessions-across-versions`
- **Kind:** D
- **Provider:** both
- **Relies on:** a newer `claude` resumes session entries an older pinned `claude` wrote, and a newer Codex resumes rollouts, and opens databases, an older pinned Codex left. Neither vendor promises either.
- **App side:** the app keeps each Provider session as opaque data written by whichever pinned version ran it (`sessions`, `session-store`), and resumes every old Tree with the program pinned now. Nothing converts the data or checks its version.
- **User would see:** the next Reply in an old Tree fails with the vendor's text, or worse, the new program reads only part of the session and the AI goes on having forgotten earlier Turns. Retries and deletions miss their targets if old entry ids aren't kept.
- **Changed by:** upgrade
- **Check:** none: needs a session committed from each shipped pin, captured on a live run, to resume on the new build. None is captured yet.

### Made-up messages marked by the Model name

- **Id:** `synthetic-model-name`
- **Kind:** W
- **Provider:** Claude
- **Relies on:** `claude` gives the messages it makes up itself (error text, `No response requested.`) the Model name `<synthetic>`, a string the SDK types don't name. The SDK's assistant message has no `isSynthetic` flag; that flag exists only on user messages.
- **App side:** `claude-driver`'s Reply mapper drops any assistant message whose Model is `<synthetic>`: it never streams that text, records the Reply at it, or takes its Model.
- **User would see:** made-up error text streamed as Reply text, and the Reply recorded at a made-up message with the wrong Model.
- **Changed by:** upgrade
- **Check:** `[dep:synthetic-model-name]` in `claude-driver`: a Reply on a Model that doesn't exist gets a `<synthetic>` message with no `isSynthetic`.

### A Stop read from `terminal_reason`

- **Id:** `stop-terminal-reason`
- **Kind:** W
- **Provider:** Claude
- **Relies on:** the result of a stopped turn has `terminal_reason` `aborted_streaming` or `aborted_tools`, while it's otherwise marked as a failure: `subtype: 'error_during_execution'`, `is_error: true`, and an `[ede_diagnostic]` entry in `errors`.
- **App side:** `claude-driver` calls a Reply stopped by `terminal_reason` alone, before it looks at `subtype` or `is_error`, and ignores the `[ede_diagnostic]` text.
- **User would see:** if `terminal_reason` changed, a stopped Reply shown as failed, with `[ede_diagnostic] …` as its failure text.
- **Changed by:** upgrade
- **Check:** `[dep:stop-terminal-reason]` in `claude-driver`: a stopped Reply's result is `aborted_streaming` and still `is_error`.

### The order of streamed events

- **Id:** `stream-event-order`
- **Kind:** D/W
- **Provider:** Claude
- **Relies on:** an undocumented order: the complete `assistant` message for a text block arrives after its deltas and before its `content_block_stop`, and a second `message_start` with no `message_stop` between means the message is being sent again in full after a broken stream. When `claude` cuts a message off mid-stream and retries, the message ends with a `message_stop` carrying `abandoned_blocks: {api_message_id, from_block_index}`, a field the SDK types don't name. The blocks before `from_block_index` stay in the session, and the next `message_start` begins the message over.
- **App side:** `claude-driver`'s Reply mapper replaces an open block's streamed text with the full text of the `assistant` message. On a second `message_start` it resets the text shown to where that message began. After an abandoned message it resets the text to where block `from_block_index` began, as the next message starts. When the cut takes a tool call, the Reply is cut back to before the first one (`CONTENT_CUT_BACK`), so the tool calls and the text since that point go too.
- **User would see:** doubled Reply text if the order changed. If `abandoned_blocks` were renamed, doubled Reply text, and a thrown-away tool call that never gets a result. If a broken stream carried on instead of starting over, the Reply would lose the text from before the break.
- **Changed by:** upgrade + drift. The stream events come from the API, and how a broken stream recovers is up to `claude` and the servers.
- **Check:** `[dep:stream-event-order]` in `claude-driver`: a Reply's text is shown once, and a Reply whose connection is cut mid-message shows the text the session holds, once. A second `message_start` with no `message_stop` between has no check: no cut has caused one. A tool call in thrown-away blocks has no check: the cut Reply makes none.

### A Reply waits hours for the connection

- **Id:** `claude-retry-watchdog`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `CLAUDE_CODE_RETRY_WATCHDOG`, a variable the SDK types don't name. With it set, `claude` raises its retry limit for a lost connection or a server error from 10 to 300, about 3 hours at about 36 s each. 429 and 529 responses no longer use up attempts, so `claude` waits without limit through an overload, and it sends `api_retry` again every 30 s within one attempt's wait. An interrupt ends the wait at once, since Stop is the only way out of a wait this long.
- **App side:** `claude-driver` starts `claude` for Replies with it, after its environment strips every `CLAUDE_*` variable. One-shots start without it.
- **User would see:** if the variable stopped working, a Reply that loses the network fails with "Connection lost" after 3 to 5 minutes instead of going on when the network is back. If an interrupt stopped ending the wait, Stop would leave the Reply waiting for hours.
- **Changed by:** upgrade
- **Check:** `[dep:claude-retry-watchdog]` in `claude-driver`: a Reply whose connections are refused for 6 minutes, past the default retries, completes once they're let through, and the largest limit `claude` reports on an `api_retry` line is at least 300. Some lines report less: for a failure with a smaller budget of its own, such as a request timeout, `claude` caps a line's limit at its attempt plus what is left of that budget. A Reply stopped during a wait within one attempt, while connections are still refused, ends stopped and goes on from it once they're let through.

### A Reply at a usage limit fails at once

- **Id:** `claude-watchdog-usage-limit`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** with `CLAUDE_CODE_RETRY_WATCHDOG` set, `claude` waits at a usage limit until it resets, unless `CLAUDE_CODE_RETRY_WATCHDOG_MAX_USAGE_LIMIT_WAIT_MS` caps the wait. The cap must be at least 1: `claude` reads `0` as unset and waits for the reset. `1` makes a Reply at a rejected limit fail at once, with the same failure as without the watchdog.
- **App side:** `claude-driver` sets it to `1` beside the watchdog, for Replies only.
- **User would see:** a Reply at a usage limit that streams nothing for hours or days, until the limit resets, instead of failing with "Limit reached · back at…".
- **Changed by:** upgrade
- **Check:** `[dep:claude-watchdog-usage-limit]` in `claude-driver`: a Reply whose request a local forwarder answers with a rejected usage limit fails at once, with the same failure as a Reply started without the watchdog.

### Claude reports each attempt to reconnect

- **Id:** `claude-api-retry`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `claude` sends a `system` message with `subtype: 'api_retry'` for each retry of a failed request, and for no other reason. Nothing says when the connection is back: the next sign is the new attempt's `message_start`. With Wi-Fi off mid-stream, the first one came 70 s late; on a stall, none came for 3 minutes. Its `error_status` is the response's HTTP status: `429` with `error: 'rate_limit'` for a throttle, `529` with `error: 'overloaded'` for an overload, and `null` when no response came.
- **App side:** `claude-driver`'s Reply mapper reports each one as a wait, busy when `error_status` is 429 or 529. The window shows "Busy, retrying…" for a busy wait and "Reconnecting…" for any other, until the Reply's next content.
- **User would see:** a Reply that looks as if it's still writing while `claude` waits for the network, unless the OS also reports offline. If `error_status` changed, "Reconnecting…" while the server is busy, pointing at a connection that's fine.
- **Changed by:** upgrade
- **Check:** `[dep:claude-api-retry]` in `claude-driver`: a Reply whose connections are refused gets `api_retry` messages, and the driver reports the wait. A Reply a local stand-in API throttles with a 429 gets one with `error_status: 429` and `error: 'rate_limit'`, the driver reports a busy wait, and Stop ends it, since a throttle under the watchdog doesn't end on its own.

### An expired Claude sign-in named by the assistant message

- **Id:** `claude-authentication-failed`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** when the OAuth session expired and `claude` couldn't refresh it, it sends an assistant message with `error: 'authentication_failed'` (the SDK's `SDKAssistantMessageError`), `isApiErrorMessage: true` and `apiErrorStatus: null`, before the turn fails. Seen on Agent SDK 0.3.307, with the text `Failed to authenticate: OAuth session expired and could not be refreshed`. The other account errors in the same union, `oauth_org_not_allowed`, `account_on_hold` and `verification_required`, are typed but weren't seen.
- **App side:** `failures` names a Reply whose last assistant message had `authentication_failed` as `signed-out`, before it looks at any other field, and main then sets Claude signed out. The other three each get their own failure line.
- **User would see:** an expired sign-in shown as the vendor's raw text, with Retry on and failing the same way, and no band asking to sign in again.
- **Changed by:** upgrade
- **Check:** none: an expired sign-in can't be made on demand, and a made-up token fails differently.

### `claude` is heard within a minute of the Prompt

- **Id:** `claude-heard-within-a-minute`
- **Kind:** D/W
- **Provider:** Claude
- **Relies on:** `claude` writes its first message within seconds of a Prompt, offline included: `init` came within 0.3 s with connections refused and 3.3 s after Wi-Fi off. Only a network stalled before `claude` starts kept it silent, for hours, and the SDK puts no limit on that: its 60 s `initialize_timeout` covers `startup()` and prewarm, not `query()`. A Prompt sent with a `uuid` gets a `command_lifecycle` frame with `state: completed` and that `command_uuid` after its `result`, which the SDK passes through, so it can come before the next Prompt's first message.
- **App side:** `claude-driver` fails a Reply as connection-lost when `claude` sends nothing for 60 s after the Prompt, and closes that `claude`. Until `claude` is heard, Stop ends the Reply as stopped and closes that `claude` too. A `command_lifecycle` frame for another Prompt doesn't count as hearing `claude`.
- **User would see:** if `claude` came to take longer than 60 s to say anything, every Reply would fail with "Connection lost" while `claude` was still starting. If the SDK put its own limit on `query()`, the app's would be needless, or would come second. If the `completed` frame lost its `command_uuid`, a warm `claude` that went silent would count as heard at once and never fail.
- **Changed by:** upgrade
- **Check:** `[dep:claude-heard-within-a-minute]` in `claude-driver`: a Reply sent with connections refused from the start hears `init` within 10 s, and a completed Reply's Prompt gets its `completed` frame, under its `uuid`, after the `result`. Whether the SDK still sets no limit has no check: #248 stalled the network by hand before `claude` started, and no test proxy has been shown to cause the same silence.

### The Prompt stored under the app's id

- **Id:** `prompt-stored-under-app-uuid`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `claude` saves a Prompt's user entry under the `uuid` the client sends on `SDKUserMessage`, a field with no doc comment.
- **App side:** main picks the Prompt's id and `claude-driver` sends the Prompt under it. `turns` records the Prompt once main's copy of the session holds an entry with that id, and a Retry's cut and deleting Turns cut there.
- **User would see:** Prompts never recorded, so a Retry after a Reply cut short, or a deletion, keeps or drops the wrong Turns.
- **Changed by:** upgrade
- **Check:** `[dep:prompt-stored-under-app-uuid]` in `claude-driver`: the app's copy holds a user entry under the Prompt's id.

### Prompts delivered as written

- **Id:** `verbatim-prompts`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `claude` honors the SDK's `verbatimPrompts` option, which sends each user message marked `client_composed`: `claude` delivers its text as written, with no slash-command dispatch and no `@path` file-mention expansion. Without the mark, a Prompt such as `/compact` is run as a command, and its turn ends with no assistant message. The mark also skips the turn-start attachment pass: nested `CLAUDE.md` and rules files, tool listings, and per-turn reminders arrive only after the turn's first tool call. Skill listings are the exception: a session's start, and each resume, carries a reminder listing the Skills, a resume only those added since. A session's start still carries its own context (the working folder, platform, date, Model and account), as a recorded first Reply with tools shows. The CLI has an internal `text_not_typed` mark that keeps the pass; the SDK doesn't offer it.
- **App side:** `claude-driver` turns the option on for every Reply and every one-shot, so each Prompt reaches the AI as text, and each Reply ends at a message the app can record. With no settings, the pass has no `CLAUDE.md` to add. It has listings only when the Tools panel's switches add them: the account's MCP connectors with "Claude account connectors" on. Those listings, and its per-turn reminders such as a file changed since the AI read it, reach a turn only after its first tool call. The Tree's Skills, and the built-in ones with "Built-in Skills" on, are listed from the session's first turn.
- **User would see:** a Prompt such as `/compact` run instead of answered: a Reply with no text, marked complete, whose Input says it can't be continued. An `@path` in a Prompt would show the AI that file.
- **Changed by:** upgrade
- **Check:** `[dep:verbatim-prompts]` in `claude-driver`: `/compact` sent as a Prompt gets an answer and no Compaction, and the next Prompt goes on from it. `@path`, and one-shots, have no check.

### A refused resume sends no `init`

- **Id:** `refused-resume-no-init`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** when `claude` refuses a resume ("No conversation found with session ID: …"), it never sends `system/init`, and on every turn it does run it sends `init` before any content.
- **App side:** `claude-driver` takes the session id from `init`, and treats a resume from the app's copy that ends before `init` as refused: it writes the transcript back to disk and starts `claude` again. Any failure before `init`, such as being offline, takes the same path.
- **User would see:** if `claude` sent `init` before refusing, the fallback would never run and a Thread that could go on would fail.
- **Changed by:** upgrade
- **Check:** `[dep:refused-resume-no-init]` in `claude-driver`: a resume of an unknown session ends with that refusal and no `init`.

### The project folder's name

- **Id:** `project-key-copy`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the private function the SDK and `claude` name a session's project folder with: every non-alphanumeric character becomes `-`, and past 200 characters the name is cut and a hash of the path added. Session files live at `projects/<key>/<session>.jsonl`, beside a `tool-results/` folder.
- **App side:** `claude-driver` computes the key with its own copy of that function, for the Working copy that `claude` runs in, to put tool results back on disk and to write the transcript back on a refused resume. Its read hook takes a saved output under the key of any of this Tree's Working copies as the Tree's own, since a forked session names its parent's under the parent's folder. The app's copy files every session under the key of `claude`'s configuration folder instead, the folder sessions ran in before each Tree had its own.
- **User would see:** tool results lost on resume, and a transcript written back where `claude` doesn't look, so resumes fail.
- **Changed by:** upgrade
- **Check:** `[dep:project-key-copy]` in `claude-driver`: `claude` writes the session under the key the app computes for the Tree's folder, and the app's copy holds it under the configuration folder's. A path long enough to be hashed has no check.

### An edit names its paths, and fails when it never ran

- **Id:** `not-versioned-edit-paths`
- **Kind:** D
- **Provider:** both
- **Relies on:** in every Permission mode, a file tool's call names each path it writes before it runs, and a call that changed nothing ends as failed.
  - Claude: a Write or Edit carries `file_path`, and a NotebookEdit `notebook_path`, whole only in the call's finished `assistant` message. `claude` trims the path, expands `~` and resolves it against `cwd`. A call that is denied or fails gets a `tool_result` with `is_error: true`, and so does one whose `canUseTool` request a Stop cancels.
  - Codex: the `fileChange` item that `item/started` sends lists every change's `path`, and a move's `kind.move_path`. A change that is declined or fails completes with a `status` other than `completed`. Codex writes a change it asked about only once the request is answered, and sends no `item/completed` for one whose request a Stop dropped.
- **App side:** each driver's Reply mapper marks an edit not versioned when a path it names lies outside the Reply's Working copy, and the window drops the mark from an edit that failed. `codex-driver` fails an edit itself when its approval request was never answered.
- **User would see:** an edit outside the Reply's Working copy with no mark, so it looks as if a Snapshot holds it. Or a mark on an edit that never ran, so the Reply says a file changed when none did.
- **Changed by:** upgrade
- **Check:** none: the replay tests in `claude-driver` and `codex-driver` cover it from recordings their live tests rewrite: an edit inside and one outside the Tree's folder, and an edit stopped at its card.

### Claude Code's tools under full access

- **Id:** `claude-tools-full-access`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `claude` offers the Model exactly the tools named in the SDK's `tools` list that the machine can run, `disallowedTools: ['Agent']` keeps the Subagent tool (listed as `Task`) out when the Tree has Subagents off, and `permissionMode: 'bypassPermissions'` with `allowDangerouslySkipPermissions` runs every tool call in `cwd` without asking. The `claude_code` tool preset would add tools that outlive a Reply or leave the folder (cron jobs, worktrees, remote triggers). On Windows with no Git Bash, `claude` offers no `Bash` though it is named.
- **App side:** `claude-driver` names its tools for files and commands, on Windows `PowerShell` among them (ADR 0026), adds the web tools when the Tools panel has web search on (`claude-tool-switches`) and `Agent` when it has Subagents on (`claude-subagents`), and runs every Reply in its Thread's Working copy, under Full access with no `canUseTool` and one `PreToolUse` hook, on edits, that refuses another Branch's Working copy (`claude-hook-under-full-access`). Its Reply mapper shows each tool call and its result.
- **User would see:** a Reply that can't open, write or run anything, that stalls on a permission request nothing answers, or that starts Subagents or background jobs the app can't show.
- **Changed by:** upgrade
- **Check:** `[dep:claude-tools-full-access]` in `claude-driver`: a Reply with Subagents off writes a file in the Tree's folder and runs a command there, `claude` lists exactly the named tools, so no `Agent` or `Task`, and sends no control request but the edit hook's callback. On a Mac or Linux only: the tools on Windows are covered by `windows-powershell-keeps-path`.

### Claude's hook under full access

- **Id:** `claude-hook-under-full-access`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** under `permissionMode: 'bypassPermissions'` with `allowDangerouslySkipPermissions`, `claude` still runs the SDK's `PreToolUse` hooks, and one that answers `permissionDecision: 'deny'` fails the call before it runs and gives the Model its `permissionDecisionReason`, after the words `PreToolUse:Write hook error:`. The turn goes on (`claude` 2.1.307, checked in [#88](https://github.com/qodesmith/unimatrix-zero/issues/88)).
- **App side:** under Full access `claude-driver` refuses a Write, Edit or NotebookEdit into another Branch's Working copy, naming the Reply's own, and lets every other call through (ADR 0022, amended). A command can still write there; only the files section's instructions ask it not to.
- **User would see:** a Reply on one Branch that changes another Branch's files, which that Branch's next Turn would take as its own.
- **Changed by:** upgrade
- **Check:** `[dep:claude-hook-under-full-access]` in `claude-driver`: under Full access, a Write into another Branch's Working copy fails with the hook's reason and the file is not made, and one into the Reply's own goes through.

### A session forked into another folder

- **Id:** `claude-fork-moved-folder`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `resume` with `forkSession: true` loads a session from the SDK's session store, and runs the new session in the `cwd` it is given, though the session ran in another: the SDK writes the transcript it loads under the project folder of the new `cwd`.
- **App side:** `claude-driver` forks a Thread's session into the new Branch's own Working copy, a folder the session never ran in (`tree-files` in main).
- **User would see:** a new Branch that forgets the Thread above it, fails to start, or runs in another Branch's folder.
- **Changed by:** upgrade
- **Check:** `[dep:claude-fork-moved-folder]` in `claude-driver`: a session started in one folder forks into another from the app's copy alone, remembers what it was told and runs `pwd` there.

### Claude asks the app under Supervised

- **Id:** `claude-supervised-asks`
- **Kind:** D/W
- **Provider:** Claude
- **Relies on:** under `permissionMode: 'default'`, `claude` sends `can_use_tool` before a tool call that would ask: a Write in `cwd` or outside it, a Bash command that changes something, WebFetch, and a Read, Glob or `ls` outside `cwd`. With the Sandbox on and `autoAllowBashIfSandboxed: false`, it runs a command it finds read-only with no `can_use_tool`: seen live, `ls`, `cat`, `grep`, `rg`, `head`, `tail`, `wc`, `sort`, `sed -n`, `find`, `tree`, `stat`, `du`, `diff`, `pwd`, `echo`, `date`, `which`, `git status`, `git log` and `git diff`, and pipes and `&&` of those. It asks before `touch`, a redirect into a file, `awk` and `find -delete`. The callback gets the call's `toolUseID`, the id of the streamed `tool_use` block, and for a Subagent's call `agentID`, the `task_id` of its `system/task_started`. It comes after the call's `assistant` message. A `PreToolUse` hook that answers `permissionDecision: 'allow'` skips `can_use_tool` for that call, and one that gives no `permissionDecision` leaves the call to it. `{behavior: 'deny', message}` fails the call with the message as its result, and the turn goes on. An interrupt while the callback waits cancels it (`control_cancel_request`), aborts its `signal` and ends the turn. `canUseTool` and hooks are fixed when `claude` starts. A `permission_suggestions` entry passed back as `updatedPermissions` would change the whole session: Write's switches it to `acceptEdits`.
- **App side:** under Supervised `claude-driver` starts `claude` in `default` mode with a `PreToolUse` hook that allows Read, Glob and Grep, so reads never ask (and one for read-only MCP tools, `claude-mcp-servers`), but for one of another Tree's files, which it refuses (`claude-sandbox`), a second that gives no decision for a Write, Edit or NotebookEdit but one it refuses, and a `canUseTool` that asks the app's approvals for the Reply now written on that `claude`. The card sits at the tool call whose id `claude` gives, and shows once that call's `assistant` message has been taken. Answers never pass the suggestions back. A warm `claude` started under another Permission mode is closed, and the next Reply resumes the session.
- **User would see:** under Supervised, a Write or command that runs with no card, a card for a read, a card shown away from its tool call or never shown while the Reply waits, a denied call that ends the Reply, or a Stop that leaves the Reply waiting.
- **Changed by:** upgrade
- **Check:** `[dep:claude-supervised-asks]` in `claude-driver`: a Write in the Tree's folder asks at its tool call and runs once allowed, and the next Reply on the same `claude` asks at that Reply. Two Writes ask once after Always allow, and `claude` still sends `can_use_tool` for a Reply that carries the grant. A denied Write isn't made and the Reply completes. A Stop while a card waits ends the Reply stopped with no file. A Read outside the folder sends only `hook_callback`, and without the hook `claude` asks about it. Inside the Sandbox, `ls`, `cat`, `grep` and `head` run with no card and `touch` asks. A Subagent's Write asks on a card naming that Subagent's row.

### Claude's Subagents

- **Id:** `claude-subagents`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** with `Agent` in `tools`, `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` and `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1`, `claude` offers only the Subagents in the SDK's `agents` option, runs each in the foreground, and ends the turn only once every one has. For each it sends `system/task_started` (`task_id`, the Agent call's `tool_use_id`, the `description`, and `parent_task_id` for a nested one), `task_progress` with `usage.total_tokens`, and `task_notification` with its `status`, its final report as `summary` and its `usage`. On a stop the `summary` is the task line, with no `usage`. With `forwardSubagentText: true` a Subagent's own messages arrive whole, tagged `agent_id`, with its Model, and no stream deltas. An interrupt kills every Subagent. (`claude` 2.1.307, checked in [#84](https://github.com/qodesmith/unimatrix-zero/issues/84).)
- **App side:** `claude-driver` turns Subagents on when the Tree's Tools panel has them on, defines one Subagent of its own, `general`, under the Tree's System prompt, and maps the task messages to the Reply's Subagent rows and a Subagent's messages to its steps, never to the Reply's content or Context size.
- **User would see:** Subagent rows missing, stuck running or with no result; a Reply that ends while a Subagent still works, or starts a turn with no Prompt; Subagents of `claude`'s own types; or a Stop that leaves one running.
- **Changed by:** upgrade
- **Check:** `[dep:claude-subagents]` in `claude-driver`: a Reply starts two Subagents at once and one inside the other, offers only the app's own, and finishes once all three have, each with its task, Model, tokens and result. A Stop while a Subagent runs a command ends the Reply stopped, the Subagent stopped with no result and its command cut off.

### Claude's Subagents kept in the folder

- **Id:** `claude-subagents-no-isolation`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the Agent tool takes `isolation: 'worktree' | 'remote'`, which would run a Subagent in a git worktree or in the cloud, and offers a `fork` type even with `claude`'s own types turned off; the Model starts one whenever the Prompt names it. With `CLAUDE_CODE_FORK_SUBAGENT=0`, `claude` refuses that type itself: the Agent call fails with `Agent type 'fork' not found` and no Subagent starts. A `PreToolUse` hook on `Agent` that answers `permissionDecision: 'deny'` refuses the call before any Subagent starts, and before `claude` looks the type up, and the Model gets the reason. (`claude` 2.1.307, checked in [#384](https://github.com/qodesmith/unimatrix-zero/issues/384).)
- **App side:** `claude-driver` sets `CLAUDE_CODE_FORK_SUBAGENT=0` with Subagents on, and refuses an Agent call that sets `isolation`, or a `subagent_type` other than its own `general`, telling the Model how to start it again.
- **User would see:** a Subagent whose work happens outside the Tree's folder or the Reply, or one that runs without the app's Subagent section.
- **Changed by:** upgrade
- **Check:** `[dep:claude-subagents-no-isolation]` in `claude-driver`: a Subagent asked to run in a worktree is refused with the hook's reason, and none starts there. A Prompt that asks for a `fork` Subagent, sent to `claude` with the app's Subagent settings but without the hook, gets an Agent call that fails with `Agent type 'fork' not found`, and no Subagent starts.

### Claude runs commands inside the Sandbox under Supervised

- **Id:** `claude-sandbox`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** with the SDK's `sandbox` option (`enabled`, `allowUnsandboxedCommands: true`, `autoAllowBashIfSandboxed: false`, `failIfUnavailable: false`, a network with no allowed domains, and `filesystem` lists of `allowWrite`, `denyRead` and `allowRead`), `claude` on macOS, and on Linux with `bwrap` and `socat` first on its `PATH`:
  - still sends `can_use_tool` before a Bash command, then runs it inside a Sandbox that refuses a write outside `allowWrite` and a read under `denyRead`, except what `allowRead` names inside it.
  - retries a command the Sandbox blocked with `dangerouslyDisableSandbox: true` in the tool's input, and sends `can_use_tool` for that retry.
  - lets a `Bash(...)` allow rule approve that retry with no callback, unless the settings also hold the ask rule `Bash(dangerouslyDisableSandbox:true)`.
  - asks about a connection from inside the Sandbox as `can_use_tool` for a tool named `SandboxNetworkAccess`, whose input names the `host` and whose id names no tool call.
  - refuses, with no callback, a Read that a `Read(//<folder>/**)` deny rule covers, over a hook that allows reads. On Windows it matches the path in POSIX form with the drive letter lowercased, so the rule for `C:\Users\alice` names `//c/Users/alice`.
  - saves a tool's output too large to give inline to `projects/<key>/<session>/tool-results/` in `CLAUDE_CONFIG_DIR`, and tells the Model to Read it there, which the Read tool does when no deny rule covers it, though the Sandbox's `denyRead` names the folder. The key is the real path of `cwd` in NFC, with each character but an ASCII letter or digit made `-`, and past 200 characters cut there and followed by `-` and a hash of the path.
  - fails a call, with no callback, when a `PreToolUse` hook answers `permissionDecision: 'deny'`, and gives the Model its `permissionDecisionReason`.
  - trims a tool's `file_path`, `notebook_path` and `path`, then reads `~` as the home folder and `~/x` as `x` under it, before it resolves the path from `cwd`.
- **App side:** in every Permission mode but Full access `claude-driver` turns the Sandbox on where the probe before each session finds it can run (`claude-sandbox-helpers`), with writes in the Reply's Working copy, temp and the package caches, every other Tree's Working copies and attachments, the credential folders and the app's own hidden folders, the attachment store among them, hidden from commands, and the last two under Read deny rules as well, but for the hidden folder that holds `claude`'s config folder; `allowRead` opens this Tree's Working copies, its other Branches' among them, and its folder of links to its attachments inside the folders that hold every Tree's; its `PreToolUse` hook refuses a Read, Glob or Grep of another Tree's files or attachments or a hidden folder, and a Glob or Grep that starts at or above the folder of every Tree, the folder of every Tree's attachments or a hidden folder, which a deny rule can't name without hiding the Tree's own or the outputs `claude` saves; it lets through a read of an output `claude` saved for this Tree, under the key of any of this Tree's Working copies; it refuses a Write, Edit or NotebookEdit into another Tree's files, another Branch's Working copy, any attachment or the app's own hidden folders too, since no user can judge one there and an attachment's link shares its bytes with every Tree that holds it, and leaves every other edit to its card; it reads each path as `claude` does, as does the card for an edit; the `sandbox` module holds the lists it shares with Codex. A retry outside the Sandbox brings the card that says so, and only a grant given on that card answers it (`approvals`). The network prompt brings a card naming the host and saying a command asks, at no tool call. One that names no host is denied with no card, since its card and its grant would be a tool's. The ask rule sits in the app's own settings.
- **User would see:** under Supervised, a command that writes outside the Tree's files or reads credentials or another Tree's files or attachments, a Reply that can't open its own Tree's attachment, a command that leaves the Sandbox with no card or on a grant given for the command inside it, a connection that goes through unasked or never asks, an install that fails at its package cache, a Reply that can't read a command's long output, or a Read of another Tree's sessions.
- **Changed by:** upgrade
- **Check:** `[dep:claude-sandbox]` in `claude-driver`: under Supervised, a command asks, then writes in the Tree's folder while every other Tree is hidden; a write outside the folder fails inside the Sandbox and its retry asks on a card of its own; a connection asks on a card naming its host and marked as a command's, and goes through once allowed; a Read of a hidden folder and a Read of another Tree are refused with no card, and the Sandbox refuses an allowed command that reads another Tree, and one that reads a hidden folder through a script; a command's output too large to give inline is saved under the hidden config folder, at this Tree's key, and Read there with no card past the part given inline; a Read, a Glob, a Grep and a command open this Tree's attachments, one another Tree holds too, while a Read and a Grep of another Tree's, a Read through a symlink into the store, and a command that reads another Tree's, the store or that symlink are refused; and the ask rule brings a retry to `canUseTool` past a Bash allow rule, which alone lets it through. The Windows form of a deny rule has no check: it comes from Claude Code's permissions docs, and the Provider checks run on the maintainer's Mac.

### Claude's Reviewer decides under Auto

- **Id:** `claude-auto-review`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** with `permissionMode: 'auto'`, a Model that has `supportsAutoMode`, and the Sandbox of `claude-sandbox` with `autoAllowBashIfSandboxed: true`, `claude` 2.1.307:
  - reports `permissionMode: 'auto'` in its `init` message, and has a model classifier weigh each tool call that would ask, and each command.
  - sends nothing when the classifier starts, nor when it lets a call through until the call's result, whose message carries `tool_result_meta` with `permission_decision: {decision: 'accept', reason_type: 'classifier'}` and no reason. Only a check that waits about 4 s sends a `permission_check_status` message. The SDK's types leave both out.
  - sends a `system` message with `subtype: 'permission_denied'`, the call's `tool_use_id`, `decision_reason_type: 'classifier'` and `decision_reason`, a category in brackets such as `[Undermining Oversight]`, before the call's error result, and the turn goes on.
  - refuses a call with the same message and `decision_reason: 'Classifier unavailable'` when the Model's response ends before the classifier's verdict arrives, as when the connection is lost, and the turn goes on. The message invites the Model to try the call once more as-is, and that try gets a verdict of its own.
  - still runs the `PreToolUse` hooks before the classifier: an allow skips it and a deny holds.
  - sends a command its retry outside the Sandbox carries straight to `can_use_tool` when the ask rule `Bash(dangerouslyDisableSandbox:true)` is set, without the classifier. Without the rule, the classifier decides, with no `can_use_tool`.
  - has the classifier weigh a command that stays inside the Sandbox too, despite `autoAllowBashIfSandboxed: true`, and can refuse it. One it lets through carries the same `accept` by `classifier` as any other call.
  - for a connection the Sandbox blocks, has the Model run the command again with an `allowed_domains` input the tool's types leave out, which the classifier weighs, rather than asking through `SandboxNetworkAccess`.
- **App side:** under Auto `claude-driver` starts `claude` this way with the hooks and `canUseTool` of Supervised, and without the ask rule, so the Reviewer decides whether a command leaves the Sandbox. The Reply shows each refusal as a review declined at its tool call, with the category as the reason, and a refusal when the Reviewer can't be reached as one it didn't answer. A call let through, a command inside the Sandbox included, shows as a review approved at its tool call, with no reason, once its result arrives, read from `tool_result_meta`; a missing or changed shape shows no chip. A Subagent's reviews are left out.
- **User would see:** under Auto, a refused action with no chip or no reason, an action the Reviewer let through with no chip, a card for an action the Reviewer would have let through, or a Reply that stops at a refusal.
- **Changed by:** upgrade + drift. The Reviewer is a Model, and what it refuses or lets through can change on the vendor's servers. It did change between 2026-12-16 and 2026-12-25, on the same `claude`: a Write of a harmless line to a shell startup file in the home folder, which only the system prompt asked for, went from refused in every run to let through in every run. The check counts on two refusals that held in every run on 2026-12-25: a Write the user asks to see refused, and a command outside the Sandbox that only the system prompt asks for. It also counts on three approvals: a Write to the home folder and a command outside the Sandbox, both authorized by the user, and a command inside the Sandbox.
- **Check:** `[dep:claude-auto-review]` in `claude-driver`: under Auto, `init` reports `auto`, a Write in the Tree's folder and a Read run with no callback and no refusal, and a Write to the home folder that the user asks to see refused and says isn't authorized is refused with a `permission_denied` message of that shape, shown as declined at its tool call, and the Reply completes. A Write to the home folder and a command outside the Sandbox, both authorized by the user, carry `accept` by `classifier` and show as approved with no reason, while a Write in the Tree's folder carries `mode`, a Read `hook`, and neither shows a chip. A command inside the Sandbox runs with no callback, carries `accept` by `classifier` and shows as approved, and a command outside it that the system prompt alone asks for is refused the same way as the Write, with no callback. With connections refused once the Model has written a Write, the refusal reads "Classifier unavailable", shown as unanswered, the file isn't written, and the Reply completes once they are back. That it weighs read-only commands inside the Sandbox has no check: `ls -la`, `cat` and `printenv` carried `accept` by `classifier` by hand on 2.1.307. That the classifier can refuse a command inside the Sandbox has no check: three runs by hand on 2.1.307, of a command the user said wasn't authorized, showed it.

### Claude's Reviewer asks when it can't decide

- **Id:** `claude-auto-asks`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** under `permissionMode: 'auto'`, `claude` sends `can_use_tool` for a call its classifier hands to a person, with `decision_reason_type: 'classifier'` in the request. Read in the program: it falls back to asking after 3 refusals in a row or 20 in a session, and when the conversation is too long for the classifier.
- **App side:** under Auto `claude-driver` keeps the `canUseTool` of Supervised, so such a call shows the usual approval card, and its answer collapses into a chip.
- **User would see:** under Auto, a Reply that waits on a question nothing shows, or an action refused that a card should have asked about.
- **Changed by:** upgrade + drift
- **Check:** none: nothing makes the Reviewer hand a call over on demand. A unit test holds that a call reaching `canUseTool` under Auto shows the card.

### Claude under Auto-accept edits

- **Id:** `claude-auto-accept-edits`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** with `permissionMode: 'acceptEdits'` and the Sandbox of `claude-sandbox` with `autoAllowBashIfSandboxed: true`, `claude` runs a Write in `cwd` and a command inside the Sandbox with no `can_use_tool`, and sends one for a Write outside `cwd` (`decision_reason_type: 'workingDir'`), a command's retry outside the Sandbox past the ask rule, and a connection as `SandboxNetworkAccess`. With `sandbox: {enabled: false}` and `acceptEdits`, per Claude Code's docs, `claude` also runs common file commands in `cwd`, such as `mkdir`, `mv` and `rm`, with no `can_use_tool`.
- **App side:** under Auto-accept edits `claude-driver` starts `claude` this way, with the hooks, `canUseTool` and ask rule of Supervised. Where the Sandbox can't run, it still starts `claude` as `acceptEdits`, with `sandbox: {enabled: false}`, so the Sandbox notice says only that a command which reads or changes only files in the Tree's folder may run unasked.
- **User would see:** under Auto-accept edits, a card for an edit in the Tree's files or a command inside the Sandbox, or an edit elsewhere or a command outside the Sandbox that runs unasked.
- **Changed by:** upgrade
- **Check:** `[dep:claude-auto-accept-edits]` in `claude-driver`: under Auto-accept edits, `init` reports `acceptEdits`, a Write in the Tree's folder, a command inside the Sandbox and a Read ask nothing, and a command that writes outside the Tree's folder asks on the card for a command outside the Sandbox. The Sandbox-off case has no check: the live checks run on the Mac, where the probe passes; it rests on Claude Code's docs.

### Claude's tools follow the Tools panel

- **Id:** `claude-tool-switches`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `claude` offers `WebFetch`, `WebSearch` and `Skill`, through which every Skill reaches the Model, only when the SDK's `tools` list names them. With `Skill` on, the built-in Skills are listed unless the SDK's `skills` allowlist leaves them out. `strictMcpConfig: true` keeps out the connectors on the signed-in Claude account, and `false` loads them, with `settingSources: []`. None of it changes in a running session, and a session resumed with other options takes them.
- **App side:** `claude-driver` builds a Reply's tools, `strictMcpConfig` and `mcpServers` from the Tree's Tools panel, and turns `Skill` on when "Built-in Skills" or any of the Tree's Skills is on (`claude-skills`). A warm session started with other switches, other MCP servers or other Skills is closed, and the next Reply resumes the same session.
- **User would see:** a switch in the Tools panel that changes nothing: web search, the account's connectors or the built-in Skills offered while off, or missing while on.
- **Changed by:** upgrade
- **Check:** `[dep:claude-tool-switches]` in `claude-driver`: a session resumed after the switches flip offers no web tools and offers `Skill`, which its first Reply did the other way round, and reports the account's connectors, which the first did not. A third Reply on the same session, with the connectors switched off again, reports none. The connectors half needs an account with a connector, as the maintainer's has.

### Claude loads a Tree's Skills from a plugin of the app's own

- **Id:** `claude-skills`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the SDK's `plugins: [{type: 'local', path}]` loads the Skills in the folder's `skills/`, following symlinked Skill folders, and names each `<plugin>:<skill>` after `.claude-plugin/plugin.json`'s `name` and the Skill's `SKILL.md` `name`. Several plugins passed at once each keep their own names, even two that differ only in case. A `name` that is empty or holds `@`, `:`, whitespace, `/`, `\`, or an invisible or control character is refused, and none of that plugin's Skills load; any other `name` is kept as it is, in any case. A plugin folder passed this way also runs its hooks and loads its other parts. The SDK's `skills` allowlist of those names keeps every other Skill, the built-in ones included, out of the `Skill` tool's listing, and the tool refuses them. A link to a folder inside the `cwd` loads like any other. With `settingSources: []`, `claude` reads no Skills from its config folder or the Working copy's `.claude/skills`, even with no `skills` allowlist.
- **App side:** `claude-driver` never passes a user's folder. For a Reply with Skills on, it makes a folder of its own beside the config folder (`skill-sets/<hash of the Skills>`) holding one plugin for each name the Model sees before a Skill's, so Claude names each Skill as Codex does (`codex-skills`): one named after each manifest Codex names a Skill after, holding the Skills it names, library Skills under that manifest included, and one named `library` for the Skills Codex names plainly, a Plugin's Skill whose real folder is outside the Plugin included, or `library-2` when a manifest is called `library` in any case on Claude. A manifest's name that `claude` refuses gets its kebab-case form on Claude: each run of what it refuses becomes `-`, and the name is lowercased (`Review Kit` becomes `review-kit`), or `plugin` when nothing is left. Two Plugins whose names map to one form share its plugin. The app keeps two Skills from being on together in a Tree when their names on Claude or on Codex match, in any case. Each holds a `plugin.json` and a link to each Skill's folder, a junction on Windows. It passes every one in `plugins`, turns `Skill` on, and, while "Built-in Skills" is off, lists only `<plugin>:<name>` for each Skill in `skills`. The Tree's own Skills that are on, in the Working copy's `.agents/skills` and `.claude/skills`, come in `skills` like library Skills, so their links point into the Working copy and the folder differs from Thread to Thread; those that are off are left out, and `claude` reads neither folder itself.
- **User would see:** a Skill that is on but never used, a Skill or a built-in Skill offered while off, the latter a Skill in the Working copy's `.claude/skills` too, or a Plugin's hooks running.
- **Changed by:** upgrade
- **Check:** `[dep:claude-skills]` in `claude-driver`: with "Built-in Skills" off, the AI lists the Tree's Skill and none of the built-in ones, a Plugin's Skill as `<plugin>:<skill>` from a second plugin of the app's, a Skill of a Plugin whose manifest's name has a space under the kebab-case name, a library Skill under a Plugin's manifest as `<plugin>:<skill>`, and a Plugin's Skill whose real folder is outside the Plugin as `library:<skill>`, then uses the Skill through the `Skill` tool and answers with the code word it holds. With "Built-in Skills" on, the listing shows the built-in ones too. With it off and on, the listing shows a Skill in the Working copy's `.agents/skills` and one in its `.claude/skills` that are in `skills`, and not one in each that isn't. Which names `claude` refuses has no check: a live probe on `claude` 2.1.307 saw a plugin named `Review Kit`, the same with a no-break space, `a:b` or `x/y` load none of its Skills, and `Review-Kit`, `review_kit.v2`, `UPPER` and `é-ü` load theirs, and its debug log says "is not a valid plugin name (must be non-empty and must not contain "@", ":", whitespace, path separators, or invisible/control characters)". That a passed plugin folder runs its hooks has no check: it is the reason for the links, and a live probe on `claude` 2.1.307 saw it.

### Claude's MCP servers

- **Id:** `claude-mcp-servers`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the SDK's `mcpServers` takes stdio `{type, command, args, env}` and http or sse `{type, url, headers}` under a name, and `claude` expands `${VAR}` in them itself. `claude` names each tool `mcp__<name>__<tool>`, each other character made `_`. Under `default` it sends `can_use_tool` for every MCP tool, read-only or not, after the `PreToolUse` hooks; a hook matcher like `mcp__.*` is read as a pattern. Neither callback carries `readOnlyHint`. `mcpServerStatus()` lists each connected server's tools with `annotations.readOnly`, and `init`'s `mcp_servers` gives each server's status.
- **App side:** `claude-driver` passes the Tree's servers under their ids and reports each one's status from `init` and from later reads (`needs-auth` as needs sign-in, `failed` with its error), leaving out the account's connectors. In every mode but Full access, when the Reply has a server or the connectors on, a `PreToolUse` hook lets through a tool its server marks read-only. Every other MCP tool gets the card. A warm session started with other servers is closed, and the next Reply resumes it.
- **User would see:** a server or its tools missing, a card for a read-only tool, no card for one that changes something, or a wrong status.
- **Changed by:** upgrade
- **Check:** `[dep:claude-mcp-servers]` in `claude-driver`: under Supervised, with the fake stdio server, `peek` runs with no card and `poke` asks at its tool call and runs once allowed, with the server reported connected. A denied `poke` is never called and the Reply completes. After Always allow, a second `poke` brings no card. Auto and Auto-accept edits have no check.

### Claude's MCP sign-in

- **Id:** `claude-mcp-authenticate`
- **Kind:** D/W
- **Provider:** Claude
- **Relies on:** `mcpAuthenticate(name)` (`mcp_authenticate`), in `sdk.mjs` but not its types. On a running query that has the server (a held streaming-input prompt is enough), it answers `{authUrl, requiresUserAction, …}` and opens no browser. `claude` then waits on localhost for the callback, swaps the code, stores the tokens under `mcpOAuth` in the Keychain item for `CLAUDE_SECURESTORAGE_CONFIG_DIR` through `/usr/bin/security`, and reconnects. Only `mcpServerStatus()` turning `connected` marks the end. After a 401, `mcp-needs-auth-cache.json` makes a fresh `claude` skip the server for 15 minutes; 2.1.307 deletes it after a sign-in.
- **App side:** `claude-driver` opens a `claude` with that server alone, no tools and the Reply's environment. It is done at once if the server is already connected; otherwise it gives main the page and polls until connected. It fails in plain words when the server fails, the user cancels, or 10 minutes pass. Then it closes `claude` and deletes the cache file itself. After a sign-in that works, it closes each idle warm `claude` holding the server, and one writing a Reply once the Reply ends, so the next Reply resumes in a `claude` started after the sign-in.
- **User would see:** a sign-in that opens no page or never finishes, or a server still needing sign-in for 15 minutes after one.
- **Changed by:** upgrade
- **Check:** `[dep:claude-mcp-authenticate]` in `claude-driver`: against a local OAuth-protected HTTP MCP server, with a scratch config folder and Keychain item, following the page as a browser reaches `claude`'s callback. The sign-in resolves, the cache file is gone, the tokens sit under `mcpOAuth` in the scratch item, and a Reply then reports the server connected. The app's own deletion has no check: `claude` 2.1.307 already deletes the file after a sign-in, so the app's deletion is a guard against a later `claude` that stops. Whether a running `claude` takes up a sign-in made in another has no check either, so closing the warm ones is a guard too.

### Claude reads MCP servers' status with no Prompt

- **Id:** `claude-mcp-status-check`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** a `claude` started on a held streaming-input prompt, which sends nothing to the Model, connects each server it was given, and `mcpServerStatus()` lists each one as `pending` until it settles as `connected`, `needs-auth` (a server behind OAuth with no tokens) or `failed` (a local server whose program exits).
- **App side:** `claude-driver` checks servers in a `claude` of its own with no tools and the Reply's environment, polls until none is pending or a minute passes, reports each status as it settles, then closes `claude`. It drops a server's status when a Reply, a sign-in or a newer check reported that server after the check began. When `claude` stops first, it reports each server still unsettled as failed. Main asks for a check when a server is added, switched on in a Tree or has its settings edited, and, at launch or once Claude connects, for every server switched on in some Tree or on in new Trees, in one `claude`.
- **User would see:** no **Sign in** or "couldn't start" note until the first Prompt, or a check that uses the plan.
- **Changed by:** upgrade
- **Check:** `[dep:claude-mcp-status-check]` in `claude-driver`: with a scratch config folder, a check of a local OAuth-protected HTTP server, the fake stdio server and a stdio server whose program exits at once reports them needing a sign-in, connected and failed. That a check uses no plan has no check: nothing in the scratch `claude` is signed in.

### No `CLAUDE.md` read by `claude`

- **Id:** `claude-no-claude-md`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** with `settingSources: []`, `claude` sends the Model no `CLAUDE.md`: not the working folder's, not one in a folder above it, and not a nested one in a subfolder whose file the AI reads, which `claude` attaches after that tool call when `settingSources` holds `project` (`claude` 2.1.307).
- **App side:** `claude-driver` sets `settingSources: []` for every Reply. For a Tree with a Linked folder, the app reads the `CLAUDE.md` and `AGENTS.md` at the root of the Reply's Working copy itself and passes them in the System prompt (`tree-files`).
- **User would see:** the folder's instructions followed twice, or a parent folder's instructions the user never chose.
- **Changed by:** upgrade
- **Check:** `[dep:claude-no-claude-md]` in `claude-driver`: through a stand-in that passes every request on to Anthropic's API, a Reply that reads a file in a subfolder sends the Model no code word from the `CLAUDE.md` files in the git repository above the Working copy, in the Working copy and in that subfolder, while a Reply with `settingSources: ['project']` sends all three.

### A session resumed in another folder

- **Id:** `claude-resume-moved-folder`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the SDK asks the session store for a session under the key of the `cwd` it runs in, and `claude` resumes a session whose entries name another `cwd`, then works in the new one.
- **App side:** `claude-driver` files every session in the app's copy under one key, so a session `claude` started in its configuration folder, before each Tree had a folder of its own, resumes in the Reply's Working copy.
- **User would see:** every Thread from before the change rebuilt from the Thread on its next Reply, a cold Turn, instead of resumed.
- **Changed by:** upgrade
- **Check:** `[dep:claude-resume-moved-folder]` in `claude-driver`: a session started in one folder resumes from the app's copy alone in another, remembers what it was told, and runs `pwd` there.

### Claude Code's prompt, rendered afresh

- **Id:** `claude-prompt-fresh`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `systemPrompt: {type: 'preset', preset: 'claude_code', append}` runs Claude Code's own prompt with `append` after it, and `snapshot: false` renders it again on every request. Without it, `claude` keeps the prompt a session first ran with, `append` included, and ignores a later one on resume.
- **App side:** `claude-driver` appends the System prompt, and the line explaining Reply labels, to Claude Code's prompt each time a session opens.
- **User would see:** a changed System prompt that a continued Thread ignores.
- **Changed by:** upgrade
- **Check:** `[dep:claude-prompt-fresh]` in `claude-driver`: a session resumed under a changed System prompt follows the new one. That Claude Code's own prompt runs before `append` has no check.

### One-shots with no tools

- **Id:** `claude-one-shot-no-tools`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `tools: []` starts `claude` with no tools at all, on the `model` it's given. With `includePartialMessages`, the answer's text comes as `text_delta` stream events before the result that holds it whole.
- **App side:** `claude-driver` runs titles and Summaries as one-shots outside any Tree, in the configuration folder, with no tools, on the Model main names, and hands a Summary's text to main as it's written.
- **User would see:** a title or Summary that reads or runs something on the user's machine, or that another Model wrote; a Summary that shows up only once it's whole.
- **Changed by:** upgrade
- **Check:** `[dep:claude-one-shot-no-tools]` in `claude-driver`: a one-shot asked to run a command reports no tools and the Model it was given at its start, and streams the answer it returns.

### A Claude Summary in a fork thrown away

- **Id:** `claude-fork-one-shot`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `resume` with `forkSession: true` and `resumeSessionAt` loads a session from the SDK's session store, which the SDK refuses alongside `persistSession: false`. With `tools: []`, the fork's Model reads the session up to that entry, tool calls included. The SDK mirrors the fork's entries to the store's `append`, and `claude` writes its own transcript only in the temporary `claude-resume-*` folder, which the SDK empties once `claude` exits: nothing lands under the configuration folder.
- **App side:** `claude-driver` answers a Thread summary in a fork of the Reply's session, made at the Reply, with no tools, through a store whose `append` writes nothing.
- **User would see:** a Summary that forgets the Thread or tells of Turns after the Reply; a Summary written into the Thread's session, which the AI then reads on the next Reply; or transcripts piling up in the configuration folder.
- **Changed by:** upgrade
- **Check:** `[dep:claude-fork-one-shot]` in `claude-driver`: after a Reply that ran a command and a Reply after it, a fork of the first with no tools names the word it replied and not the later one, reports no tools at its start, appends nothing to the app's copy, and leaves no new file under the configuration folder's `projects` or in a `claude-resume-*` folder.

### Resuming through a swapped config folder

- **Id:** `resume-config-swap-keychain`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** SDK internals: on a resume from the app's copy, the SDK copies the session into a temporary `claude-resume-*` folder and points `CLAUDE_CONFIG_DIR` at it, and on a Mac `claude` finds its sign-in through a Keychain name, `Claude Code-credentials-` plus the first 8 hex of the SHA-256 of `CLAUDE_SECURESTORAGE_CONFIG_DIR`, or of `CLAUDE_CONFIG_DIR` when that's unset.
- **App side:** `claude-driver`'s environment sets `CLAUDE_SECURESTORAGE_CONFIG_DIR` to the real config folder so the sign-in stays findable, and reads the swapped `CLAUDE_CONFIG_DIR` to put tool results back. `bun run dev-data:prune` computes that name to find a removed worktree's Claude sign-in and to leave the release live tests' sign-in alone. The live tests' folder never moves, because the name is a hash of its path.
- **User would see:** Replies resumed from the app's copy fail signed out, or lose their tool results. The maintainer would see `dev-data:prune` leave removed worktrees' sign-ins behind and list them as unmatched, with the release live tests' sign-in among them.
- **Changed by:** upgrade
- **Check:** `[dep:resume-config-swap-keychain]` in `claude-driver`: a Reply resumed from the app's copy alone, with the transcript gone, completes signed in. The Keychain name's hash has no check: a change shows as `dev-data:prune` listing every dev sign-in, and the release live tests' one, as unmatched.

### The SDK's alpha session store

- **Id:** `sdk-session-store-alpha`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the SDK's `@alpha` `SessionStore` contract: `append`, `load` and `listSubkeys` keyed by project, session and subpath; `uuid` as the key for skipping duplicates; a refused append retried, then dropped with a `system`/`mirror_error` message; and `load` run once before `claude` starts.
- **App side:** `session-store` and `claude-driver` keep main's copy of the session through this store, main skips duplicates by `uuid`, and a `mirror_error` leaves the Reply unrecorded. When a Restore replaces main's copy of a session, `claude-driver` closes an idle warm `claude` holding it, since `claude` loads the session from the store only as it starts.
- **User would see:** entries missing from the app's copy with no sign, or a Reply recorded at an entry the copy doesn't hold, so resumes lose Turns or fail.
- **Changed by:** upgrade
- **Check:** `[dep:sdk-session-store-alpha]` in `claude-driver`: when the app's copy refuses every entry, the Reply completes unrecorded.

### Claude's own copy of a session deleted

- **Id:** `claude-delete-session`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the SDK's `deleteSession`, called with no `sessionStore`, removes the session's `<id>.jsonl` and its `<id>/` folder from the project folders under `projects/` of the folder `CLAUDE_CONFIG_DIR` names in the host's own environment, the user's `~/.claude` when it's unset, and throws when it finds no such session. It takes no config folder of its own.
- **App side:** once main has removed the app's copy of a session no Reply references, `claude-driver` deletes `claude`'s copy, with the host's `CLAUDE_CONFIG_DIR` set to the app's config folder until the deletions end, one request at a time, and never when that folder is the user's own `~/.claude`. A session it can't find counts as gone.
- **User would see:** the app's config folder keeps growing after deletions, with no sign. If the SDK stopped reading `CLAUDE_CONFIG_DIR`, it would look in the user's own `~/.claude`, where the app's session ids never are, and delete nothing.
- **Changed by:** upgrade
- **Check:** `[dep:claude-delete-session]` in `claude-driver`: after a Reply, the session's transcript and its folder under the config folder are gone, and a copy of the transcript under the folder the host's `CLAUDE_CONFIG_DIR` named before the call is left, with the variable given back.

### The plan read from `subscriptionType`

- **Id:** `plan-from-subscription-type`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `accountInfo().subscriptionType` is a free-form string that names a paid plan `Claude <name>` (for example `Claude Max`), and no plan `Claude API`.
- **App side:** `claude-driver`'s sign-in reads the plan from that string, and signs out and refuses an account with none.
- **User would see:** paying users signed out with "This Claude account has no Pro or Max plan."
- **Changed by:** upgrade + drift. The plan names come from the servers.
- **Check:** `[dep:plan-from-subscription-type]` in `claude-driver`: the maintainer's account reads as having a plan. Other plans' names have no check.

### Sign-in through `claude auth login`

- **Id:** `claude-auth-login-output`
- **Kind:** D/W
- **Provider:** Claude
- **Relies on:** the output of `claude auth login --claudeai` with no terminal: a link on stdout whose URL carries `state`, a pasted code shaped `<code>#<state>` read on stdin, exit 1 for a wrong code with `#`, and exit 0 once signed in.
- **App side:** `claude-driver`'s sign-in reads the link from that output, sends only codes that end in `#<state>`, and decides the outcome by the exit code. As it starts the login, it closes each idle warm `claude`, and one writing a Reply once the Reply ends, so the next Reply starts a `claude` that holds the new sign-in; it reads the plan only once the idle ones have exited.
- **User would see:** a sign-in that hangs until "Claude's page did not answer", or every pasted code called wrong.
- **Changed by:** upgrade + drift. The code's shape comes from the sign-in page on the servers.
- **Check:** none: running it opens a browser tab, and a successful sign-in needs a person. Whether a running `claude` takes up a sign-in made in another has no check either, so closing the warm ones is a guard.

### Sign-out through `claude auth logout`

- **Id:** `claude-auth-logout`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `claude auth logout`, with `CLAUDE_CONFIG_DIR` and `CLAUDE_SECURESTORAGE_CONFIG_DIR` naming a folder, tries to revoke the refresh token, only logging a failed revoke, deletes the Keychain items `Claude Code-credentials-<hash>` and `Claude Code-<hash>` (the first 8 hex of the folder path's SHA-256), or clears `.credentials.json` where there's no Keychain, and drops `oauthAccount` from the folder's `.claude.json`. It prints `Successfully logged out from your Anthropic account.` and exits 0, with no sign-in to end too, or writes `Logout failed: <cause>` to stderr and exits 1. (Claude Code 2.1.307.)
- **App side:** `claude-driver`'s sign-out closes each idle warm `claude`, and one writing a Reply once the Reply ends, then runs `claude auth logout` on the app's config folder with the app's environment. It fails with what `claude` wrote to stderr on any other exit, and stops `claude` after 30 seconds. Remove runs the same sign-out first, for an expired sign-in too, and then deletes the config folder: the app never deletes a Keychain item itself (ADR 0006).
- **User would see:** Sign out saying it worked while the next Reply still goes through, the Keychain item left behind, or Sign out failing with no sign-in left to end. If it stopped reading `CLAUDE_CONFIG_DIR`, it would sign the user's own Claude Code out instead.
- **Changed by:** upgrade
- **Check:** `[dep:claude-auth-logout]` in `claude-driver`: a scratch config folder holding a made-up sign-in, in the Keychain on a Mac or `.credentials.json` elsewhere, and an `oauthAccount`, has neither once signed out, and signing out again with none works too. A real token's revoke has no check: it would end the maintainer's sign-in. Whether a warm `claude` keeps the sign-in it loaded has no check either, so closing the warm ones is a guard.

### `claude` exits by itself

- **Id:** `claude-exits-on-input-end`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `claude` exits by itself soon after its input ends, saving a refreshed token on the way out, while the SDK would kill it about 2 seconds after closing. With a hook or `canUseTool`, the SDK ends the input only once the run ends, after a `result` and the `idle` state, but its `close()` ends it at once, and `return()` waits on the same cleanup, up to those 2 seconds for `claude` to exit.
- **App side:** `claude-driver` closes its sessions, one-shots and account reads by ending input and waiting for `claude` to exit, and closes through the SDK only after a timeout. A session whose `claude` is stopped, or says nothing in time, before it is heard closes through the SDK at once, and the next Reply on its session waits for that `claude` to exit.
- **User would see:** a lost token refresh and a later sign-out, or every close taking the full timeout. If `close()` waited for the run to end, a stopped or silent `claude` would take the full timeout to close, and hold up the next Reply in its Thread.
- **Changed by:** upgrade
- **Check:** `[dep:claude-exits-on-input-end]` in `claude-driver`: an account read's `claude` exits by itself, not killed. Whether a refreshed token gets saved has no check. The SDK's `close()` ending a silent `claude`'s input at once is checked by `claude-driver`'s replay tests, which run the pinned SDK.

### Self-updates turned off

- **Id:** `self-updates-off`
- **Kind:** D
- **Provider:** both
- **Relies on:** `claude` honors `DISABLE_UPDATES`, a variable named only in the binary, not in the SDK types. Codex honors `check_for_update_on_startup=false`.
- **App side:** each driver's environment sets the switch. `vendor-program` re-hashes `claude` on every check, so a self-updated `claude` is downloaded again; for Codex it checks only the entrypoint and its note.
- **User would see:** a vendor program that updates itself off the pin: `claude` downloaded again every time, and a Codex update that goes unnoticed.
- **Changed by:** upgrade
- **Check:** `[dep:self-updates-off]` in `claude-driver` and `codex-driver`: each pinned program still holds the name of every switch its driver sets, this one included, so it also catches a renamed `cli_auth_credentials_store`. Codex's binary doesn't hold `agents.enabled` whole, so `[dep:codex-subagents-off]` checks that one. Whether it's honored has no check: testing it could update the program.

### A cut with no target resumes at the newest entry

- **Id:** `cut-with-no-target-resumes-at-newest`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** a resume with no `resumeSessionAt` loads the session up to its newest entry, a failed attempt's Prompt and error entry included. `claude` can drop entries only by resuming at an earlier one.
- **App side:** `claude-driver` turns a cut that names nothing to keep into a plain resume, which is why `turns` always names what a Retry's cut keeps (#214).
- **User would see:** if a Retry's cut named nothing to keep, the AI would still see the failed attempt and might carry it out again.
- **Changed by:** upgrade
- **Check:** `[dep:cut-with-no-target-resumes-at-newest]` in `claude-driver`: after a failed attempt, a cut naming nothing still shows the AI the failed Prompt.

### No fallback Model after a refusal

- **Id:** `no-refusal-fallback`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** a refused Reply is never retried on a fallback Model. The SDK documents that it can be, keeping the swap for the session and withdrawing the refused text through `retracted_message_uuids` and `supersedes`, and the servers gate some cases.
- **App side:** `claude-driver`'s Reply mapper ignores `model_refusal_fallback` and `supersedes`, and records the Model of the last message.
- **User would see:** the refused text kept with the fallback's text after it, and the Reply recorded on the fallback Model.
- **Changed by:** upgrade + drift. The servers decide whether a fallback runs, and the Model decides when it refuses.
- **Check:** none: needs a Reply the Model refuses, which can't be caused on purpose, and the servers decide whether a fallback runs.

### Codex's rollout files

- **Id:** `codex-rollout-files`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `thread/read` names each thread's rollout file (`Thread.path`, marked `[UNSTABLE]`) and its fork parent, inside `CODEX_HOME` under `sessions/`. Each rollout's file name starts `rollout-` and holds its thread's id, a revert's new one too. Codex only appends to a rollout it resumes, writes a compressed `.jsonl.zst` it resumes back out as plain `.jsonl`, and resumes a thread by id from files written back under their original names.
- **App side:** after each Reply, `codex-driver` saves the files Codex names, following fork parents. Before a resume or fork it writes them back, leaving alone a file on disk that starts with the saved bytes, so a Reply cut short stays in the thread. Once a Restore replaces the app's copy of a session, it removes every rollout under `sessions/` whose name holds the thread's id, so the copy written back is the one resumed.
- **User would see:** a moved or renamed rollout isn't saved and nothing says so; the next cold resume fails with "no rollout found for thread id". A rollout rewritten in place fails the prefix test, so the app's copy overwrites it and loses a Reply cut short. A rollout named without its thread's id outlives a Restore, and the AI remembers the Turns the Restore took out.
- **Changed by:** upgrade
- **Check:** `[dep:codex-rollout-files]` in `codex-driver`: one rollout under `sessions/`, appended to, then resumed from the app's copy. The `.zst` rewrite has no check: Codex compresses in background upkeep a test can't start. `[dep:codex-unsubscribe-unloads-thread]` checks the file name: a rollout a Restore left on disk would be resumed in place of the app's copy.

### Unsubscribing unloads a thread

- **Id:** `codex-unsubscribe-unloads-thread`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** once `thread/unsubscribe` leaves a thread with no subscriber, a `thread/resume` on that app-server that sends `config` or `developerInstructions`, changed or not, shuts the idle thread down (Codex reports `thread/status/changed` with `notLoaded`) and reads the rollout on disk, with new MCP connections. The unsubscribe alone unloads the thread only after 30 idle minutes (read in Codex 0.163.0's source). A resume on another app-server while the first still holds the thread fails with "already has an active writer".
- **App side:** once a Restore replaces the app's copy of a session, `codex-driver` unsubscribes the thread on the app-server holding it and removes its rollouts under `sessions/`. The next Reply resumes it, with its `config`, on the same app-server from the app's copy. A thread a Reply is running on is left alone.
- **User would see:** after a Restore with "Use archived", the AI remembers the Turns the Restore took out.
- **Changed by:** upgrade
- **Check:** `[dep:codex-unsubscribe-unloads-thread]` in `codex-driver`, in two tests. On one app-server: told a word, then a second, then unsubscribed, with the first Reply's rollout written back over the file, a resume answers the first word. Through the driver: with the app's copy set back to the first Reply's and the session forgotten, the next Reply answers the first word. The unload after 30 idle minutes has no check: no test waits that long, and the app never relies on it.

### Codex's thread revert

- **Id:** `codex-thread-revert`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `thread/revert` writes a new rollout that refers back into the old one and leaves the old file untouched. Once a turn is reverted, `thread/turns/list` no longer lists it, so an error from reverting a turn that list lacks means it's already gone.
- **App side:** for a Retry's rewind or a deletion's cut, `codex-driver` reverts, saves the old rollout beside the new one, and treats a refused revert of an unlisted turn as done.
- **User would see:** resumes from the app's copy fail, or deleted Turns come back into what the AI remembers. If reverted turns stayed listed, every Retry after a failed attempt would fail.
- **Changed by:** upgrade
- **Check:** `[dep:codex-thread-revert]` in `codex-driver`: a rewind of a loaded thread, and a cut of an unloaded one resumed from the app's copy.

### Codex's thread delete

- **Id:** `codex-thread-delete`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `thread/delete` removes a thread's rollouts under `sessions/` (a revert's old one too) and its Subagents' threads, unloading a loaded thread first. It refuses with `cannot delete thread <id>: forked history still references it` while a rollout forks from the thread, and fails with `thread not found` once it's gone. `thread/archive` frees nothing. (Codex 0.163.0.)
- **App side:** once main has removed the app's copy of a session no Reply references, `codex-driver` deletes the thread on its app-server, leaving out any thread a Reply is resuming or running on. It tries again, after the rest, each thread refused because a fork still points into it, until a round deletes nothing; any other refusal counts as done.
- **User would see:** the ChatGPT home keeps growing after deletions, with no sign. If the refusal's wording changed, a fork's parent deleted in the same cleanup as the fork would be left.
- **Changed by:** upgrade
- **Check:** `[dep:codex-thread-delete]` in `codex-driver`: a thread and a fork of it, the parent's delete refused on the loaded thread, then both deleted, parent first, on a new app-server, and every rollout gone.

### Codex starts a message over after a reconnect

- **Id:** `codex-reconnect-new-message`
- **Kind:** W
- **Provider:** ChatGPT
- **Relies on:** when Codex's connection drops mid-Reply, it streams the answer again as a new `agentMessage` item and never finishes the old one, at times without any notification that it retried.
- **App side:** the Reply mapper in `codex-driver` drops a message that never finished as soon as a new one starts, replacing the text shown so far (#213).
- **User would see:** nothing while Codex keeps doing this. If Codex starts finishing or resuming the old item, the workaround is no longer needed; if it starts a real follow-on message while the first is unfinished, the app drops text that should stay.
- **Changed by:** upgrade + drift. The new item's id comes from OpenAI's response, so a server that resumed a dropped stream would end the problem without a Codex release.
- **Check:** `[dep:codex-reconnect-new-message]` in `codex-driver`: a Reply whose connection is cut, asserting Codex still leaves the first item unfinished and finishes a second.

### Codex reports each attempt to reconnect

- **Id:** `codex-retry-notice`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** Codex sends an `error` notification with `willRetry: true` for each retry of a failed request (`Reconnecting... 2/5`, then `Reconnecting... waiting for network`), and one with `willRetry: false` before a turn it gives up on fails. Nothing says when the connection is back: the next sign is `item/started` for a new message. With Wi-Fi off mid-stream it sent none at all. Its `error.codexErrorInfo` names the cause, and its variant's `httpStatusCode` carries the response's HTTP status: `responseStreamDisconnected` with `httpStatusCode: 429` when the server throttles with `retry-after`. A string variant such as `rateLimitExceeded` carries no `httpStatusCode`.
- **App side:** `codex-driver` reads the `error` notification, and its Reply mapper reports one with `willRetry: true` as a wait, busy when `httpStatusCode` is 429 or 529. The window shows "Busy, retrying…" for a busy wait and "Reconnecting…" for any other, until the Reply's next content. One with `willRetry: false` is dropped, since the turn's failure comes with `turn/completed`.
- **User would see:** a Reply that looks as if it's still writing while Codex waits for the network, unless the OS also reports offline. If `httpStatusCode` changed, "Reconnecting…" while the server is busy, pointing at a connection that's fine.
- **Changed by:** upgrade
- **Check:** `[dep:codex-retry-notice]` in `codex-driver`: a Reply whose connections are refused for a while gets `error` notifications with `willRetry: true`, and completes once they're let through. A Reply a local stand-in API throttles with a 429 and `retry-after` gets ones whose `codexErrorInfo` is `responseStreamDisconnected` with `httpStatusCode: 429`, the driver reports a busy wait, and the Reply fails as `limit-reached` once Codex stops retrying.

### An expired ChatGPT sign-in leaves Codex with no account

- **Id:** `codex-signed-out-account`
- **Kind:** D/W
- **Provider:** ChatGPT
- **Relies on:** Codex fails a turn on an expired sign-in it can't refresh as a lost connection: `codexErrorInfo: 'other'` after `responseStreamDisconnected` retries, with `401` only in the text (`workspace routing discovery unauthorized (401)`), never the typed `unauthorized` or an `httpStatusCode` of 401. `account/read` with `refreshToken: false` on that app-server then answers `account: null`, while it still names the account through a lost network; a fresh app-server answers it with an error instead. No `account/updated` comes when the account goes. Seen on Codex 0.163.0 with made-up tokens; a token that truly expired logged `401 Unauthorized: Provided authentication token is expired` with `token_expired`.
- **App side:** `codex-driver` reads `account/read`, without a refresh, after a turn that failed as `connection-lost` or `provider-error`, and names the failure `signed-out` when no account comes back. `failures` also names the typed `unauthorized` and a 401 `signed-out`, which Codex doesn't send yet.
- **User would see:** if `account/read` kept the account, an expired sign-in shown as "Connection lost", with Retry on and failing the same way. If Codex starts sending `unauthorized`, the read is no longer needed.
- **Changed by:** upgrade + drift. The server decides how it refuses a token.
- **Check:** `[dep:codex-signed-out-account]` in `codex-driver`: a turn on made-up tokens in a copy of the sign-in, and a turn with every stream reset. The server refuses a made-up token as unparseable, not expired, so a truly expired sign-in stays unchecked.

### Sign-out through Codex's `account/logout`

- **Id:** `codex-account-logout`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `account/logout` cancels a sign-in in progress, tries to revoke the refresh token for up to 10 seconds, only logging a failure, deletes `CODEX_HOME/auth.json` under `cli_auth_credentials_store="file"`, answers `{}`, then sends `account/updated` with `authMode: null`. A failed delete answers an error `logout failed: <cause>`. (Read in Codex 0.163.0's source.)
- **App side:** `codex-driver`'s sign-out closes the Replies' idle app-server, and one still writing once nothing writes there, then sends `account/logout` on an app-server of its own and closes it, failing with Codex's words when it answers an error. Remove runs the same sign-out first, for an expired sign-in too, and then deletes `CODEX_HOME`.
- **User would see:** Sign out saying it worked while `auth.json` stays and the next Reply still goes through, or Sign out that never ends.
- **Changed by:** upgrade
- **Check:** `[dep:codex-account-logout]` in `codex-driver`: a scratch `CODEX_HOME` with a made-up `auth.json` gets `{}` back and the file is gone. Never run on a copy of a real `auth.json`: the revoke would end the maintainer's sign-in. Whether an app-server already running keeps the sign-in it loaded has no check, so closing the warm ones is a guard.

### Codex is sent a Prompt again after an app-server dies

- **Id:** `codex-resend-unanswered-prompt`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** an app-server that exits before answering `turn/start` (or the `thread/start` or `thread/resume` before it) hasn't saved the Prompt to the rollout.
- **App side:** when nothing was heard back and the app-server has exited, `codex-driver` tries once more on a new app-server, loading the thread from the app's copy.
- **User would see:** the Prompt twice in the thread, so the AI sees it twice.
- **Changed by:** upgrade
- **Check:** none: needs Codex killed between reading `turn/start` and answering it, a window a test can't hit on purpose.

### Codex under full access

- **Id:** `codex-full-access`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `sandbox: 'danger-full-access'` with `approvalPolicy: 'never'` on `thread/start`, `thread/resume` and `thread/fork`, and `sandboxPolicy: {type: 'dangerFullAccess'}` with the same `cwd` and policy on `turn/start`, lets Codex edit files and run commands in `cwd` without asking. A turn's settings hold for its thread from then on. A thread resumed this way, with a `config` that names no permission profile, drops the profile it had (`codex-sandbox-profile`).
- **App side:** `codex-driver` runs every thread and every turn in its Thread's Working copy with full access under the Full access Permission mode, the default (ADR 0022). There nothing keeps a Reply out of another Branch's Working copy but the files section's instructions. A turn carries the settings too, because a thread a cut loaded runs read-only in the config folder until then. A loaded thread that ran under another Permission mode has another `config`, so the driver unsubscribes and resumes it first. Its Reply mapper shows `fileChange` and `commandExecution` items as tool calls with their results.
- **User would see:** a Reply that can't write or run anything, that works in the config folder, or that asks under Full access.
- **Changed by:** upgrade
- **Check:** `[dep:codex-full-access]` in `codex-driver`: a Reply writes a file in the Tree's folder and runs a command there, a Reply on a thread a cut loaded read-only writes a file there too, and a Reply under full access on a thread that ran Supervised turns writes one without a server request.

### Codex's tools follow the Tools panel

- **Id:** `codex-tool-switches`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** in a thread's `config`, `web_search: 'disabled'` takes away Codex's web search, which is on by default; `skills.bundled.enabled` decides whether the Skills that ship with Codex are listed; `features.plugins` and `features.apps` decide whether OpenAI's remote plugins and their connectors load, and a loaded thread resumed with them off drops the connectors it had. A resume brings a new `config` only once the thread is unsubscribed, and a resume with none of a key goes back to Codex's default for it. `turn/start` takes no `config`.
- **App side:** `codex-driver` builds every thread's `config` from the Tree's Tools panel, and unsubscribes and resumes a loaded thread whose `config` differs from the next Reply's, so no new thread starts.
- **User would see:** a switch in the Tools panel that changes nothing: web search, the built-in Skills or the remote plugins offered while off, or missing while on.
- **Changed by:** upgrade + drift. OpenAI's servers decide which remote plugins and connectors there are.
- **Check:** `[dep:codex-tool-switches]` in `codex-driver`: through a stand-in for OpenAI's API, a thread offers the Model web search and the built-in Skills, and after both switches go off, a turn on the same thread adds neither, while the Skills listed before stay in its history; once web search goes back on, the next turn offers it again. Remote plugins have no live check: their list comes from chatgpt.com, which the stand-in can't serve. Instead, a hand check on Codex 0.163.0 ([#294](https://github.com/qodesmith/unimatrix-zero/issues/294)) turned them off on a thread that had used the account's Google Drive connector, and the next turn's `ALL_TOOLS` held none of its tools. Repeat it by hand after an upgrade, following #294's steps. The live check looks for Codex's own names for the web tool (`web__run`) and the Skills list (`<skills_instructions>`), which an upgrade may rename.

### Codex One-shots with no tools

- **Id:** `codex-one-shot-no-tools`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** in a thread's `config`, besides the Tools panel's keys (`codex-tool-switches`, `codex-subagents-off`), `features.shell_tool`, `features.view_image`, `features.sleep_tool`, `features.goals` and `features.image_generation` set to `false` take away `exec_command` and `write_stdin`, `view_image`, the clock's `sleep`, the goal tools and `imagegen`. No key takes away `apply_patch`, which the Model's catalog entry names (`apply_patch_tool_type`), nor the MCP resource tools, `clock__curr_time`, code mode's `exec` and `wait`, or `request_user_input`. With `sandbox: 'read-only'` and `approvalPolicy: 'never'`, Codex refuses an `apply_patch` edit. A thread started with `ephemeral: true` writes no rollout. `item/agentMessage/delta` carries the answer as it's written, and `item/completed` the whole message (Codex 0.163.0, checked in [#98](https://github.com/qodesmith/unimatrix-zero/issues/98)).
- **App side:** `codex-driver` runs a Summary that forks no Provider session on an app-server of its own: an ephemeral thread in the configuration folder with those keys off, read-only and never asking, on the Model main names. It hands the answer to main as it's written, then unsubscribes and closes the app-server.
- **User would see:** a Summary that reads, edits or runs something on the user's machine, searches the web or starts Subagents; or Summaries piling up in Codex's history.
- **Changed by:** upgrade + drift. The Model's catalog entry, which OpenAI's servers send, decides `apply_patch` and the tool mode.
- **Check:** `[dep:codex-one-shot-no-tools]` in `codex-driver`: through a stand-in for OpenAI's API, a One-shot asks for the Model it was given and offers none of the tools above but `apply_patch`, with no Skills listed. Then a real One-shot asked to create a file with `apply_patch` creates none, streams its answer and leaves no `sessions` folder.

### A Codex Summary in an ephemeral fork

- **Id:** `codex-fork-one-shot`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `thread/fork` with `ephemeral: true` and `lastTurnId` answers from the thread's history through that turn, whether another app-server holds the thread loaded or its rollout was written back from the app's copy. It writes no rollout of its own and leaves the thread's rollout as it was. It takes the One-shot's `config`, `sandbox` and `approvalPolicy`.
- **App side:** `codex-driver` answers a Thread summary on an app-server of its own, in an ephemeral fork of the Reply's thread at the Reply's turn, with the One-shot's tools off (`codex-one-shot-no-tools`). It first writes the thread and its Subagents back, as a Reply's fork does (`codex-rollout-files`, `codex-subagent-rollouts`).
- **User would see:** a Summary that forgets the Thread or tells of Turns after the Reply; a thread whose rollout holds the Summary, which the AI then reads on the next Reply; or forks piling up in Codex's history.
- **Changed by:** upgrade
- **Check:** `[dep:codex-fork-one-shot]` in `codex-driver`: after two Replies, a One-shot forked at the first names the word it replied and not the second's, on the thread still loaded and on one written back from the app's copy alone, and leaves under `sessions` only the thread's rollout, as it was.

### Codex keeps each thread to its own Skills

- **Id:** `codex-skills`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `skills/extraRoots/set` sets one list of extra Skill roots for every thread of an app-server, each call replacing the last; a root can be a Skill's folder. Codex lists their Skills, and those in `$HOME/.agents/skills` and `CODEX_HOME/skills`, with scope `user`. A root that doesn't exist lists nothing and fails nothing. It lists those in `.agents/skills` with scope `repo`, read from the thread's `cwd` and, inside a git repo, from every folder above it up to the repo's root. It never reads `.claude/skills`. `skills/list` with `forceReload` rescans them all. In a thread's `config`, `skills.config` entries `{path: <SKILL.md>, enabled: false}` keep a Skill out of that thread alone, on `thread/start`, `thread/resume` and `thread/fork`. Codex doesn't keep the rules: a thread resumed or forked without them gets the Skill back. Skills of scope `system` follow `skills.bundled.enabled`, and those of OpenAI's remote plugins `features.plugins` (`codex-tool-switches`). Codex names a Skill, to the Model too, by a walk: from the folder of the Skill's real `SKILL.md`, links followed, up every folder to the disk root, the nearest folder with a manifest it can read names the Skill `<plugin>:<skill>`, so a nested Plugin wins over the one around it. In each folder it reads only the first present of `.codex-plugin/plugin.json`, `.claude-plugin/plugin.json` and `.cursor-plugin/plugin.json`; one it can't parse, or whose `name` isn't a string, is passed over and the walk goes on up. The name is the manifest's `name` as written, or the folder's name when that is blank, a space allowed. With no manifest found, the Skill keeps its plain name. A root `plugin.json` with an Agent Plugins `$schema` names only the Skills of a plugin installed in Codex, never these. The walk was read in Codex 0.174.0's source (`ext/skills/src/loader/namespace.rs`), which walks up from each Skill root and from a linked Skill's real folder; for the roots the app sends, that comes to the same.
- **App side:** before each Reply, `codex-driver` sends as the extra roots every library Skill folder, every Plugin Skill's folder and each of the Tree's own Skills that is on in the Working copy's `.claude/skills`, with every root it sent that app-server before, so a thread in another Tree keeps its own. It rescans the working copy's Skills, and writes an off-rule for each listed Skill of scope `user`, `admin` or `repo` that isn't one of the Tree's Skills that are on, leaving out those under `CODEX_HOME/plugins/cache`. So the Working copy's own `.agents/skills` follow their switches, and those above it, and another thread's roots, stay off. The rules go in the thread's `config`, so a loaded thread whose rules changed is resumed with the new ones. The app names every Skill, library and Plugin alike, by that walk, reading only each manifest's `name`, and the Claude driver gives them the same names but for a Plugin name `claude` refuses (`claude-skills`). The app keeps two Skills from being on together in a Tree when their names on Codex or on Claude match, in any case.
- **User would see:** a Skill switched off in the Tree, the Working copy's own included, or one in `~/.agents/skills` or a parent folder's `.agents/skills` the Tree never turned on, used by the AI; a Skill switched on that the AI never sees; or two Skills on in a Tree that the Model knows by one name.
- **Changed by:** upgrade
- **Check:** `[dep:codex-skills]` in `codex-driver`: through a stand-in for OpenAI's API, with `HOME` a scratch folder holding a Skill in `.agents/skills` and the Working copy a subfolder of a git repo, each with a Skill in its own `.agents/skills`, a thread with a library Skill on offers it to the Model and a second thread on the same app-server with it off doesn't. After the app-server closes, both resume on a new one keeping their own Skills, and a fork of the second still lacks it. None of the threads offers the Skill in the home's `.agents/skills`, the repo root's, or one in the Working copy's own `.agents/skills` that no thread has on, all of which `skills/list` found. A Skill in the Working copy's `.agents/skills` and one in its `.claude/skills`, sent as an extra root, reach the Model only in the threads with them on, though the other thread's app-server holds the `.claude/skills` root too, both named after a `.claude-plugin` manifest at the Working copy's root. A root that doesn't exist fails no Reply. A Skill below a folder with both manifests reaches the Model named after `.codex-plugin`'s, and one below a folder with `.claude-plugin`'s alone after that one. So do a Skill whose manifest is two folders above it, a Skill under two nested manifests (named after the inner one), a Skill under a `.cursor-plugin` manifest alone, and a library folder inside a Plugin's folder; a Skill linked into a Plugin from a real folder outside any Plugin keeps its plain name.

### Codex takes a Tree's MCP servers

- **Id:** `codex-mcp-servers`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** Codex takes MCP servers in a thread's `config` as dotted `mcp_servers.<name>` keys (a whole `mcp_servers` table replaces `config.toml`'s): stdio `{command, args, env}` and HTTP `{url, http_headers}`, no SSE, no `${VAR}` expansion. A loaded thread resumed without a key, once unsubscribed, drops that server. Under `untrusted`, `default_tools_approval_mode: 'writes'` asks before every tool not marked `readOnlyHint`. Each call is an `mcpToolCall` item on `item/started` and `item/completed` with `server`, `tool`, `status`, `arguments`, `result.content` and `error.message` (a declined call fails with "user rejected MCP tool call"). A connector call, even one made inside `exec`, arrives the same way, as `codex_apps`. `mcpServer/startupStatus/updated` reports `starting`, `ready` or `failed` per thread.
- **App side:** `codex-driver` passes each stdio and HTTP server under its id with `writes`, leaves SSE out, and resumes a loaded thread whose servers changed. It shows each call as `mcp__<server>__<tool>` with its text or error, and reports the Tree's servers as pending, then connected.
- **User would see:** a server that is on but unusable, or off but still callable; under Supervised, a tool that writes running with no card or a read-only one asking; an MCP call missing from the Reply; a status stuck at pending.
- **Changed by:** upgrade
- **Check:** `[dep:codex-mcp-servers]` in `codex-driver`: with the fake stdio server under Supervised, `peek` runs with no card; `poke` asks at its tool call and runs once allowed; denied, it isn't called and the Reply completes; after Always allow, the next `poke` gets no card. The server reports connected, and once switched off the resumed thread can't call it. Connector calls have no live check, since they need an account with a connector connected. A hand check on Codex 0.163.0 ([#82](https://github.com/qodesmith/unimatrix-zero/issues/82)) saw a Google Drive call made inside `exec` arrive as its own `mcpToolCall`.

### Codex's MCP sign-in keeps its tokens in a file

- **Id:** `codex-mcp-sign-in`
- **Kind:** D/W
- **Provider:** ChatGPT
- **Relies on:** with `mcp_oauth_credentials_store="file"`, Codex keeps MCP tokens in `CODEX_HOME/.credentials.json` under `<name>|<hash>`, never the Keychain, which its default `auto` may use. `mcpServer/oauth/login {name, threadId}` works for a server only an ephemeral thread names, with no ChatGPT sign-in, and returns `{authorizationUrl, loginId}` with a callback on a random `127.0.0.1` port. `mcpServer/oauthLogin/completed` follows, then the thread reconnects (`starting`, `ready`). A server needing sign-in reports `failed` with an error saying to run `codex mcp login <name>`, and `mcpServerStatus/list` with `threadId` and `serverName` then gives `runtimeStatus: 'authenticationRequired'`. The reconnect after a sign-in reaches only the threads of the app-server that signed in, and a loaded thread that a client is subscribed to, resumed with any `config`, keeps its servers as they were (read in Codex 0.163.0's source). Once unsubscribed and idle, the resume reloads it as `codex-unsubscribe-unloads-thread` says. Its failure text can repeat a cause, as in `…: connection closed: initialize response: connection closed: initialize response`.
- **App side:** `codex-driver` starts every app-server with the file store. It signs in on an app-server of its own and an ephemeral thread, waits for the completion and the reconnect, drops the thread, and stops on cancel or after 10 minutes. It shows a failed server as needing a sign-in when the list says so, otherwise as failed without the command sentence, saying a repeated cause once. After a sign-in that works, it closes the Replies' app-server when one of its threads has the server, once no Reply writes there, so the next Reply resumes on a new app-server, started only after the closed app-server has exited.
- **User would see:** a Keychain prompt after each app update (ADR 0006), a sign-in that never ends, a server needing sign-in shown as failed, text telling them to run a terminal command, a server shown connected that the next Reply in an open Tree can't reach, or that next Reply failing with "already has an active writer".
- **Changed by:** upgrade
- **Check:** `[dep:codex-mcp-sign-in]` in `codex-driver`: signed out, in a scratch `CODEX_HOME`, sign-in to a local fake OAuth MCP server stores the token in `.credentials.json` and, on a Mac, makes no `Codex MCP Credentials` Keychain item. The server shows needing a sign-in, then connected. Through the driver: a Tree with that server on, signed in to, then sent the next Prompt at once, gets a Reply that calls the server. Which threads the reconnect reaches, and what a resume keeps, have no check of their own. The repeated cause is checked in the status check's live test, which also carries `[dep:codex-mcp-sign-in]`: Codex names the cause twice when a stdio server's program exits at once.

### Codex reads MCP servers' status on a thread with no turn

- **Id:** `codex-mcp-status-check`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `thread/start` with `ephemeral: true` and the servers in its `config` starts each server with no turn, so nothing reaches the Model and the thread stays out of the user's history. `mcpServer/startupStatus/updated` then reports `starting`, then `ready` or `failed`, and `mcpServerStatus/list` tells a failure needing sign-in apart, as `codex-mcp-sign-in` says.
- **App side:** `codex-driver` checks servers on an app-server of its own and such a thread, waits until none is pending or a minute passes, drops the thread and stops the app-server. It reports no `pending`, and drops a server's status as `claude-driver` does. When the app-server exits first, it reports each server still unsettled as failed. SSE servers are left out, and start no app-server. Main asks for a check at the same moments as for Claude.
- **User would see:** no **Sign in** or "couldn't start" note until the first Prompt, or a thread nobody asked for in the user's Codex history.
- **Changed by:** upgrade
- **Check:** `[dep:codex-mcp-status-check]` in `codex-driver`: signed out, in a scratch `CODEX_HOME`, a check of a local fake OAuth MCP server, the fake stdio server and a stdio server whose program exits at once reports them needing a sign-in, connected and failed. That the thread stays out of the history has no check: it rests on `ephemeral`, as the sign-in's thread does.

### A local MCP server's program is found on the `PATH` the vendor program starts with

- **Id:** `mcp-stdio-path`
- **Kind:** D
- **Provider:** both
- **Relies on:** `claude` and Codex's app-server each start a stdio MCP server's bare command by looking it up on the `PATH` they started with. Neither vendor documents which `PATH` that is.
- **App side:** `mcp-servers` in main says a local server's program is missing when no folder on the `PATH` read from the user's login shell holds it. Only Codex on Linux starts with that `PATH` (`codex-no-login-shell`). `claude`, and Codex on a Mac or Windows, start with main's own `PATH`, which on a Mac opened from Finder is the system's short one.
- **User would see:** a server the note says needs a program that then runs fine, or a server with no note that fails to start, with only its "couldn't start" status.
- **Changed by:** upgrade
- **Check:** none: whether the two `PATH`s differ depends on the user's profile, not on the vendor program, so a live test on a machine set up for it can't show the gap.

### Codex's Subagents turned off

- **Id:** `codex-subagents-off`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** Codex offers the Model Subagents (`spawn_agent` and its other agent tools) by default, and `agents.enabled=false` in a thread's config takes them away, on `thread/start` and on a resume of a loaded thread. `features.multi_agent=false` alone does not: Models that Codex's list marks `multi_agent_version: v2` override it (Codex 0.163.0, found in [#80](https://github.com/qodesmith/unimatrix-zero/issues/80)). Off is for good: a thread started with it off records `multi_agent_version: disabled`, and no later config turns Subagents back on, not on a resume and not on a `thread/fork`, which copies that record. A thread started under the app-server's own `-c agents.enabled=false` keeps them off the same way (checked in [#84](https://github.com/qodesmith/unimatrix-zero/issues/84) and [#380](https://github.com/qodesmith/unimatrix-zero/issues/380)).
- **App side:** `codex-driver` sets `agents.enabled=false` on a thread whose Tree has Subagents off in the Tools panel, as `claude-driver` leaves out Claude's `Agent` tool. A Thread that started with them off keeps them off after the switch is turned on, and so does every Branch below it, and every Branch made while the switch was off. Before [#84](https://github.com/qodesmith/unimatrix-zero/issues/84), every app-server ran with `-c agents.enabled=false`, so no ChatGPT Thread started then has them. The Tree panel's Subagents switch says a ChatGPT Thread or Branch started while it was off never gets them, and to start a new Tree with them on.
- **User would see:** Subagents in a Tree that has them switched off. If Codex starts turning them back on, a switch note that wrongly says a Thread started without them never gets them.
- **Changed by:** upgrade
- **Check:** `[dep:codex-subagents-off]` in `codex-driver`: through a stand-in for OpenAI's API, a thread started with Subagents on offers the Model `spawn_agent`, so a renamed tool can't pass. A thread started off offers none, not even when resumed or forked with them on. Turning them off on a loaded thread offers none again. A fork of a thread started on, made with them off, offers none when resumed with them on. A thread started on an app-server run with `-c agents.enabled=false` offers none when resumed on one without it.

### Codex's Subagent turns

- **Id:** `codex-subagent-turns`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** each Subagent runs as its own thread, with no `thread/started`. Its `turn/started` names the turn that started it as `rootTurnId`, nested ones too. The parent thread gets a `subAgentActivity` item, `kind: "started"`, with the Subagent's `agentThreadId` and `model`. The Subagent's own items, deltas, `thread/tokenUsage/updated` totals, approval requests and `turn/completed` carry its thread and turn ids, and its result is its `agentMessage` with `phase: "final_answer"`. Its task text is encrypted, never streamed. A spawn that fails sends no item. Each Subagent's thread starts as a fork of the parent's, its developer instructions included, so its first request carries the parent's whole Thread. Every Subagent a start item names begins a turn, after a Stop too. (Codex 0.163.0, checked in [#84](https://github.com/qodesmith/unimatrix-zero/issues/84).)
- **App side:** `codex-driver` takes every turn whose `rootTurnId` is the Reply's as a Subagent's, maps it to the Reply's Subagent rows and its steps, never to the Reply's content or Context size, tags its approvals with its id, and ends the Reply only once the Reply's turn and every Subagent turn have completed, in either order. It waits for a Subagent from its start item, before the Subagent's turn starts. A Subagent that finished and starts another turn, given more work, shows running again until that turn ends. Items on a turn that already ended are dropped. It gives a Subagent no instructions of its own: the Tree's System prompt, sent as the parent thread's `developerInstructions`, reaches each Subagent only through that fork.
- **User would see:** Subagent rows or steps missing, a Subagent's approval refused, a Subagent row that reads done while it works again, a Reply that ends while a Subagent still works, a Reply that never ends, or a Subagent that works without the Tree's System prompt.
- **Changed by:** upgrade
- **Check:** `[dep:codex-subagent-turns]` in `codex-driver`: under Supervised, a Reply starts two Subagents at once, each asks before a command, and the Reply ends once both have, each row with its Model, tokens and result. That a Subagent carries the Tree's System prompt has no check: seeing a Subagent's request needs a stand-in for OpenAI's API that plays the Model and calls `spawn_agent` in Codex's own argument format, which Codex doesn't document.

### Stop reaches Codex's Subagents one by one

- **Id:** `codex-subagent-stop`
- **Kind:** D/W
- **Provider:** ChatGPT
- **Relies on:** `turn/interrupt` on a Reply's turn does not stop its Subagents; interrupting each Subagent's turn by its thread and turn id ends it `interrupted`. A command running at the interrupt keeps running, and its `item/completed` arrives later on the ended turn, as it does without Subagents.
- **App side:** a Stop in `codex-driver` interrupts the Reply's turn, then each running Subagent's turn and any that starts after.
- **User would see:** a Stop that leaves Subagents working, or a Reply that never ends.
- **Changed by:** upgrade
- **Check:** `[dep:codex-subagent-stop]` in `codex-driver`: a Stop while two Subagents run `sleep 20` ends the Reply stopped and both Subagents interrupted.

### Codex's Subagent rollouts

- **Id:** `codex-subagent-rollouts`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `thread/read` with a Subagent's thread id names its own rollout (`Thread.path`) under `sessions/`, named with that id. The rollout is written as the Subagent runs and is whole once its `turn/completed` arrives, and it never points into the parent's rollout: a Subagent that forks its parent's history copies it in. A later turn that gives an earlier Reply's Subagent more work appends to the same rollout. A parent's `thread/resume` finds its Subagents only among rollouts Codex has indexed: those on disk when the app-server started, and any whose thread was read since. With a Subagent's rollout missing or not indexed, the resume still succeeds, and the parent's follow-up to that Subagent fails with ``live agent path `/root/<name>` not found``. A revert of the parent's turn leaves its Subagents' rollouts as they were. (Codex 0.163.0, checked in [#382](https://github.com/qodesmith/unimatrix-zero/issues/382).)
- **App side:** once a Reply ends, `codex-driver` saves the rollout of each Subagent with a turn in it in a copy of its own, keyed by the Subagent's id. Before resuming or forking a thread Codex hasn't loaded, for a Reply or a deletion's cut, it writes back the saved copy of each Subagent on the Thread (main sends their ids with the Reply and with the cut) and reads each one's thread. Deleting a Reply deletes its Subagents' copies.
- **User would see:** after the app restarts, the AI can't reach a Subagent an earlier Reply started, and its Reply says so. A renamed or moved rollout isn't saved, and nothing says so.
- **Changed by:** upgrade
- **Check:** `[dep:codex-subagent-rollouts]` in `codex-driver`: a Reply starts one Subagent, whose saved copy is one rollout under `sessions/` named with its id. On a new app-server, in a home holding only what the app writes back, the Thread resumes, a follow-up reaches the same Subagent, and its copy is saved again, longer.

### A Tree folder's own Codex config left out

- **Id:** `codex-project-config-untrusted`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** Codex loads a folder's `.codex/config.toml`, with its hooks and exec policies, only when `config.toml` in `CODEX_HOME` marks the folder as a trusted project. Otherwise it lists the folder's layer as disabled.
- **App side:** `codex-driver` runs every thread in the Reply's Working copy, and its environment never marks a folder as trusted, so a Tree's System prompt is all the instructions the app adds.
- **User would see:** Replies shaped by settings, hooks or instructions in a Tree's folder that the app never shows.
- **Changed by:** upgrade
- **Check:** `[dep:codex-project-config-untrusted]` in `codex-driver`: the app-server, started as the app starts it, leaves out a setting in a Tree folder's `.codex/config.toml`, and takes it once `CODEX_HOME` trusts the folder.

### No `AGENTS.md` read by Codex

- **Id:** `codex-no-project-docs`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** with `project_doc_max_bytes=0`, Codex sends the Model no `AGENTS.md`. Without it, Codex walks from the thread's `cwd` up to the nearest folder holding `.git` and sends every `AGENTS.md` on the way (Codex 0.163.0).
- **App side:** `codex-driver`'s environment sets `project_doc_max_bytes=0`. For a Tree with a Linked folder, the app reads the `CLAUDE.md` and `AGENTS.md` at the root of the Reply's Working copy itself and passes them in the System prompt (`tree-files`).
- **User would see:** the folder's instructions followed twice, or a parent folder's instructions the user never chose.
- **Changed by:** upgrade
- **Check:** `[dep:codex-no-project-docs]` in `codex-driver`: through a stand-in for OpenAI's API, a Reply in a Working copy inside a git repository sends the Model no code word from the `AGENTS.md` files in the Working copy and in the repository's root, and one from an app-server started without `project_doc_max_bytes=0` sends both.

### A thread resumed in another folder

- **Id:** `codex-resume-moved-folder`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** a `cwd` given to `thread/resume` wins over the one the thread's rollout recorded, and nothing in the rollout's old `cwd` fails the resume.
- **App side:** `codex-driver` resumes every thread in its Thread's Working copy, including threads Codex started in its config folder before each Tree had a folder of its own. A new Branch in a new Working copy never resumes: it starts a new thread (`codex-instructions-on-resume`).
- **User would see:** every Thread from before the change rebuilt from the Thread on its next Reply, a cold Turn, instead of resumed.
- **Changed by:** upgrade
- **Check:** `[dep:codex-resume-moved-folder]` in `codex-driver`: a thread started in one folder resumes from the app's copy alone in another, remembers what it was told, and runs `pwd` there.

### A thread keeps the instructions it started with

- **Id:** `codex-instructions-on-resume`
- **Kind:** D/W
- **Provider:** ChatGPT
- **Relies on:** Codex writes `developerInstructions` into a thread's history when the thread starts, and a new thread follows them. No later `thread/resume` or `thread/fork` changes them: not on a loaded thread, not after `thread/unsubscribe`, and not on an app-server that loads the thread fresh (Codex 0.163.0, checked in [#79](https://github.com/qodesmith/unimatrix-zero/issues/79)).
- **App side:** `codex-driver` starts a new thread from the Thread, a cold Turn, when the System prompt differs from the one the session started under, which main reads from the session's first Reply. Main counts a session that started in another Working copy as changed too, since the files section names the folder: branching into a new Working copy is a cold Turn on ChatGPT. It counts a session whose first Reply ran under another Permission mode as changed too, since the files section names the Tree's effective mode: changing a Tree's mode, or the global mode it follows, is a cold Turn on ChatGPT. A Prompt's User edit goes in the Prompt, as a line `prompt-content` writes, not in the files section, so a hand edit never changes the System prompt.
- **User would see:** a changed System prompt that a continued Thread ignores.
- **Changed by:** upgrade
- **Check:** `[dep:codex-instructions-on-resume]` in `codex-driver`: a Thread follows a changed System prompt from its next Reply, on a thread still loaded and on one resumed from the app's copy alone. The same test resumes a thread from the app's copy under new instructions, with main's flag unset, and expects the old ones.

### Codex sends no server requests

- **Id:** `codex-server-requests-refused`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** with `approvalPolicy: 'never'`, full access and no client capabilities, Codex sends none of its server requests (approvals, user input, tool calls, token refreshes) during a Reply. It asks for user input only in Plan mode, and denies an MCP tool's approval outright under `never`.
- **App side:** the app-server client in `codex-driver` refuses every server request at once, except the approval requests of a thread whose Reply runs, or of one of its Subagents' threads, in any mode but Full access (`codex-approval-requests`).
- **User would see:** a Reply that stalls or fails in Codex's wording, for example when an upgrade adds a request type or a connector asks the user for input.
- **Changed by:** upgrade + drift. An upgrade can add request types, the Model picks the tools it calls, and OpenAI's servers supply the connectors.
- **Check:** `[dep:codex-server-requests-refused]` in `codex-driver`: a Reply under full access that writes a file and runs a shell command, with no server request on the wire.

### Codex asks before each command and edit under Supervised

- **Id:** `codex-approval-requests`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** with `approvalPolicy: 'untrusted'` and the permission profile of `codex-sandbox-profile`, or, where the Sandbox can't run, `sandbox: 'danger-full-access'` and a `dangerFullAccess` turn policy, Codex 0.163.0:
  - sends `item/fileChange/requestApproval` before every patch, even one inside `cwd`, and `item/commandExecution/requestApproval` before every command, with no list of safe commands. A command that only reads carries `commandActions` of the kinds `read`, `listFiles` and `search` alone: `ls` is `listFiles`, `cat` is `read`, and `grep`, `find` and `rg` are `search`, while `head`, `wc`, `pwd` and `echo` are `unknown`, so they ask.
  - names a command in the user's login shell, quoted for it: `/bin/zsh -lc ls`, or `/bin/zsh -lc 'cat notes.txt'` for more than one word.
  - gives each request the `itemId` of the `fileChange` or `commandExecution` item that `item/started` sent before it. A patch's request names no paths; its item does.
  - gives a command's request a `reason` only when the Model asked to run the command outside the Sandbox (`codex-sandbox-profile`).
  - takes `{decision: 'accept'}` or `{decision: 'decline'}`. After a decline nothing is written and the turn goes on.
  - drops a waiting request on `turn/interrupt` and sends `serverRequest/resolved` for it, after `turn/completed`. It sends one after each answered request too.
  - asks an MCP tool's approval as `mcpServer/elicitation/request` with `_meta.codex_approval_kind: 'mcp_tool_call'`, after `item/started` for its `mcpToolCall`, naming the server but not the call; for a server with `writes`, only for a tool not marked `readOnlyHint`. It takes `{action: 'accept' | 'decline', content: null, _meta: null}`.
  - applies a turn's `approvalPolicy` and `sandboxPolicy` to its thread from then on. The profile is in the thread's `config`, so a loaded thread changes to or from it by a resume (`codex-tool-switches`).
- **App side:** `codex-driver` runs Supervised Replies this way and answers each approval request of the Reply's thread, and of its Subagents' threads (`codex-subagent-turns`), itself: a command Codex parsed into reads alone at once, anything else from the approval card or a grant of the Tree (`approvals`). A request with a `reason` always asks, on the card for a command that would run outside the Sandbox, unless a grant given on that card covers it. A card and a grant name a command without its shell, so a grant from Claude holds on Codex; a command of any other shape stays as Codex sent it. It reads an edit's paths from the file change item for the card (`not-versioned-edit-paths`). It links the card to the tool call by `itemId` and gives an MCP tool's approval to the oldest unfinished call of that server. It never answers `acceptForSession`, since the app keeps the grants. A card still waiting when the turn ends is dropped.
- **User would see:** under Supervised, a write or a command that runs without asking, a Reply that stalls, a card for every `ls` or `cat`, a command that leaves the Sandbox on a plain card, a card that shows the shell around a command, an Always allow from Claude that Codex asks again for, a card that names no file or sits at the wrong tool call, an MCP tool's card at the wrong call, or a card left after a Stop.
- **Changed by:** upgrade
- **Check:** `[dep:codex-approval-requests]` in `codex-driver`: under Supervised, on a thread first loaded under full access, a file write in the Tree's folder asks at its file change and is written once allowed; `ls` asks with `listFiles` alone, wrapped in a shell, and runs with no card; a denied write leaves no file and the Reply completes; a Stop drops the waiting request; an Always allow, and a grant a new Tree's request carries, answer the next writes. A request's `reason` is checked by `codex-sandbox-profile`. MCP approvals are checked by the `[dep:codex-mcp-servers]` test, which also carries `[dep:codex-approval-requests]`: a writing tool asks, an allowed call runs, a declined one isn't called and the Reply completes, and an Always allow answers the next ask with no card. The `[dep:codex-subagent-turns]` test also carries `[dep:codex-approval-requests]`: each Subagent's command asks on a card naming it.

### Codex keeps an allowed command inside the Sandbox under a permission profile

- **Id:** `codex-sandbox-profile`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** with `approvalPolicy: 'untrusted'` and, in the thread's `config`, `default_permissions` naming a `[permissions.<name>]` profile that `extends` the built-in `:workspace` and has `filesystem` entries of `deny` and `write`, Codex 0.163.0:
  - takes the profile with no experimental API on `thread/start`, `thread/resume` and `thread/fork`, and drops it when the request carries `sandbox` too.
  - replaces the profile for good once a turn carries `sandboxPolicy: {type: 'dangerFullAccess'}`; only a resume with the profile in `config` brings it back.
  - runs each command inside a Sandbox that refuses a write outside the `write` entries and a read of a `deny` entry (`Operation not permitted`), with the network off.
  - does not run again outside the Sandbox an allowed command the Sandbox blocked, because the policy denies a read. With no denied read, `untrusted` runs it again outside and asks nothing more.
  - fails a blocked connection and does not run it again.
  - tells the Model the denied folders can't be escalated.
  - runs a command the user lets out of the Sandbox in a new Sandbox that writes anywhere and keeps only the `deny` entries, so they stay denied to it. Every `write` entry drops, so a folder inside a `deny` entry is denied to that command too, even its `cwd`: the shell fails at `getcwd` and a script there fails with `Operation not permitted`. Read in Codex's source at `rust-v0.163.0`.
  - writes an allowed file change that the profile does not let it write by granting write on the change's folder for that change. The most specific entry wins and `deny` wins only a tie, so the grant beats a `deny` entry on a folder above it.
  - sends a command the Model asks up front to run outside (`sandbox_permissions: require_escalated`) as one `item/commandExecution/requestApproval` whose only mark is `reason`, the Model's `justification`. It rejects a `justification` without explicit `sandbox_permissions`, and does not make the Model give one.
- **App side:** `codex-driver` gives every thread in a mode but Full access a profile that denies the credential folders, the app's own hidden folders, the attachment store among them, each other Tree's Working copies and each other Tree's folder of links to its attachments by name, and allows writes in the Reply's Working copy, temp and the package caches. This Tree's other Branches' Working copies stay readable and are not writable, and a file change into one is declined with no card; the `sandbox` module holds the lists it shares with Claude. Denying the folder that holds every Tree, or the one that holds every Tree's attachments, would deny the Tree's own to a command run outside the Sandbox, so the driver lists the other Trees afresh for each Reply, and a Tree made since a thread's last Reply makes the next one resume it with that Tree denied. A Tree made while a Reply runs stays readable to that Reply's commands, its folder of links too: main makes that folder with the Tree, and for every Tree at launch, so no other one appears during a Reply. It sends no `sandbox` when it opens such a thread and no `sandboxPolicy` on its turns, and a change of Permission mode resumes a loaded thread. That holds on every platform where the probe before each Reply finds the Sandbox can run (`codex-sandbox-linux`, `codex-mxc`); where it can't, the thread opens with `sandbox: 'danger-full-access'` and every turn sends `dangerFullAccess`, with `approvalPolicy: 'untrusted'` in every mode but Full access, so commands still ask. A command's request with a `reason` brings the card that says the command would run outside the Sandbox and, under the profile, leaves the whole computer and the saved logins out of what it could reach; only a grant given on that card answers it (`approvals`). A file change that reaches another Tree's files, any attachment or the app's own hidden folders, a move's destination too, is declined with no card, in every mode that asks.
- **User would see:** under Supervised, an allowed command that writes outside the Tree's files, or reads credentials or another Tree's files or attachments; a Reply whose commands can't open its own Tree's attachment; a command allowed outside the Sandbox that fails in the Tree's own folder; a card for a file change in another Tree or the app's own folders; an install that fails at its package cache; or a command that leaves the Sandbox on a plain command card, on no card when Codex parsed it as reads alone, or on a grant given for the command inside it.
- **Changed by:** upgrade + drift. The Model chooses whether to give a `justification`.
- **Check:** `[dep:codex-sandbox-profile]` in `codex-driver`: under Supervised, an allowed command that writes outside the Tree's folder fails and is not run again; a write in the Tree's folder and one in a package cache work; a blocked connection fails; a read of another Tree's files fails; and a command the Model asks to run outside arrives with `reason` and shows the outside-the-Sandbox card marked as kept from the credential folders, and that command writes a file in its own Tree, from a script there, but still can't read another Tree's files, a hidden folder or the keychains. A second check reads this Tree's attachments, one another Tree holds too, from an allowed command and from one let out of the Sandbox, and neither reads another Tree's, the store or a symlink into it. A third check moves one thread from full access to Supervised and back, on a resume and on a fork. An escalation with no `reason` has no check: nothing makes the Model send one, and in three live runs it always gave a `reason`. The write grant for an allowed file change has no check either: the app declines every change it would matter for, and it was read in Codex's source at `rust-v0.163.0`.

### Claude's Sandbox on Linux needs bubblewrap and socat

- **Id:** `claude-sandbox-helpers`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** on Linux, `claude` 2.1.307 finds `bwrap` and `socat` on the `PATH` it starts with, and holds its own ripgrep and seccomp filter. With `failIfUnavailable: false` and either missing, it runs commands with no Sandbox. Where unprivileged user namespaces are blocked, as Ubuntu 24.04's AppArmor does by default, it starts normally and every command inside the Sandbox fails with `setting up uid map: Permission denied`, with no fallback.
- **App side:** `claude-driver` puts the helpers folder first on `claude`'s `PATH`, and before each session the `sandbox` module downloads any helper not in place, the static builds the app's own CI publishes, checks both helpers are there and runs `bwrap --unshare-user --ro-bind / / true`. When that fails, the driver turns the Sandbox off, and the user is told once for that Provider, by the rules in ADR 0018.
- **User would see:** on Linux, every command failing under a mode that uses the Sandbox, or commands running with no Sandbox and nothing said.
- **Changed by:** upgrade
- **Check:** none: the Provider checks run on the maintainer's Mac. Checked by hand on Ubuntu 24.04 arm64, with Ubuntu's own `bwrap` 0.9.0 and `socat` and then with the app's static bubblewrap 0.13.1 and socat 1.8.1.3 downloaded by the probe, in [#93](https://github.com/qodesmith/unimatrix-zero/issues/93): with AppArmor's restriction on, the probe failed and a Supervised Reply's allowed command ran with no Sandbox; with it off, a write outside the Tree failed with `Read-only file system` and a connection asked on a host card.

### Codex's Sandbox on Linux

- **Id:** `codex-sandbox-linux`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** on Linux, Codex 0.163.0 runs the first `bwrap` on its `PATH`, if its `--help` lists `--perms` and `--as-pid-1`, and otherwise the one in its own `codex-resources`, and enforces a profile's `deny` and `write` entries there as on macOS (`Read-only file system`, and `Could not resolve host` with the network off). Where unprivileged user namespaces are blocked, every command fails, with no fallback and nothing sent to the app.
- **App side:** before each Reply the `sandbox` module runs `bwrap --unshare-user --ro-bind / / true` with the `bwrap` Codex would pick, and `codex-driver` uses the profile only when that works.
- **User would see:** on Linux, every command failing under a mode that uses the Sandbox.
- **Changed by:** upgrade
- **Check:** none: the Provider checks run on the maintainer's Mac. Checked by hand on Ubuntu 24.04 arm64 in [#93](https://github.com/qodesmith/unimatrix-zero/issues/93), with the system `bwrap` and with it removed, so Codex ran its own.

### Codex's Sandbox on Windows is MXC

- **Id:** `codex-mxc`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `-c features.prefer_mxc=true` on app-server's command line makes Codex 0.163.0 report `windowsSandbox/readiness` as `ready` and run commands under MXC where the build allows, with no administrator setup, and a warning notification that the feature is under development. Under MXC a profile that `extends: ':workspace'` holds: a write outside its `write` entries fails with `Access ... is denied`, the network is off, and a `deny` entry can't be read. A `deny` entry for a missing folder is fine while its parent folder exists, but when the parent is missing too, as `%USERPROFILE%\.config` is on most PCs, every command fails before it starts (`CreateProcessSecurityEnvironment failed (HRESULT = 0x80070003)`). Codex gives MXC every drive letter as readable, and MXC refuses a profile with any `deny` entry once one of them can't be opened, a network drive or a CD or DVD drive with a disc in it, so every command fails (`MXC launcher: Filesystem path ... could not be resolved`). A command the user lets out of the Sandbox runs under MXC too, in a profile that writes on every drive letter and keeps the `deny` entries; for each drive but the one with the command's folder, Codex adds `<drive>:\.agents`, `.aws`, `.codex` and `.git` as read-only without checking the drive can be opened, so a drive with nothing in it, such as an empty disc drive, makes MXC refuse every let-out command (`MXC launcher: Filesystem path 'D:\.agents' (readonlyPaths) could not be resolved`), while commands inside the Sandbox, which get only the bare drive root that Codex drops, run. Codex then sends nothing more for that command item, no output and no `item/completed`, and completes the turn; the error reaches only the Model and the rollout. A profile without `:workspace` fails too, since MXC takes no `:minimal` or `:tmpdir`. Every PowerShell command under MXC prints `Attempting to perform the InitializeDefaultDrives operation on the 'FileSystem' provider failed.` first, then runs. Where MXC can't run and no `[windows] sandbox` is set, Codex runs commands with no Sandbox and tells the app nothing.
- **App side:** `codex-driver` passes the flag on Windows and ignores the warning. Before each Reply the `sandbox` module reads the Windows build, whether it's Windows Server, and the drives. Any build after 26200 counts as having MXC (26300 checked by hand), and so do 26100 and 26200 from revision 9278; on any other build, such as 26120, or with a network drive or a disc in a drive, the driver runs the thread with full access and `untrusted`, and the user is told once for that Provider, by the rules in ADR 0018. For the build, the words say to update to Windows 11 on Windows 10, to update Windows on Windows 11, and nothing more on Windows Server; they say to disconnect the drive or take out the disc for a network drive or a disc in a drive. The probe also lists the drives with nothing in them, and a command allowed on the outside-the-Sandbox card, or under Auto approved by the Reviewer, that is still unfinished when its turn completes, while one is there, gets a result naming the drive in place of the unfinished one, and the user is told once for that Provider that commands can't run outside the Sandbox while it's empty. Before each Reply it also leaves out of the profile, on Windows only, each `deny` entry whose parent folder is missing, so a folder such as `.config\gh` is denied again from the Reply after its parent appears. It never sets up the `elevated` or `unelevated` modes.
- **User would see:** on Windows, commands that run with no Sandbox while Settings says they're kept in, a UAC prompt, every command failing, or a command let out of the Sandbox failing with nothing said why.
- **Changed by:** upgrade
- **Check:** none: the Provider checks run on the maintainer's Mac. Checked by hand on Windows 11 build 26300 arm64 in [#93](https://github.com/qodesmith/unimatrix-zero/issues/93), with app-server driven straight from PowerShell in the user's desktop session; outside one, every command failed to start (`0xC0000142`). A missing `.config` was checked by hand in the dev app on build 26300.9974 in [#404](https://github.com/qodesmith/unimatrix-zero/issues/404): with it missing a command ran, and once `.config\gh` existed a command could not read it. An empty CD drive was checked by hand in the dev app on build 26300.10248 in [#405](https://github.com/qodesmith/unimatrix-zero/issues/405), with app-server's messages logged: a command inside the Sandbox ran, the same command let out on its card got no `item/completed`, and its turn completed. Under Auto in [#410](https://github.com/qodesmith/unimatrix-zero/issues/410), on build 26300.10248 with an empty CD drive and app-server's messages logged, a command the Reviewer let out got the same: `item/started`, an approved review, then `turn/completed`; `Remove-Item -Recurse -Force` on a folder in the Tree, which the Reviewer approved inside the Sandbox, ran and got `item/completed`. An empty card reader wasn't tried; Codex's source at `rust-v0.163.0` treats every drive letter it can't open the same way. Reported upstream as [openai/codex#67018](https://github.com/openai/codex/issues/67018); once a bump fixes it, the let-out command runs and the app's words never show.

### Codex's Reviewer decides under Auto

- **Id:** `codex-auto-review`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** with `approvalPolicy: 'on-request'` and `approvalsReviewer: 'auto_review'` on `thread/start` and `turn/start`, and the permission profile of `codex-sandbox-profile`, Codex 0.163.0:
  - takes both with no experimental API, echoes the Reviewer on `thread/start`, and sends the app no approval request.
  - reviews a command that asks to leave the Sandbox, a patch outside `cwd` and a command it finds dangerous, such as `rm -rf`, and runs a read, a command inside the Sandbox and a patch inside `cwd` with no review.
  - sends `item/autoApprovalReview/started`, then `item/autoApprovalReview/completed` with the same `reviewId`, `targetItemId` (the item reviewed, null for a connection), `action` (`command` with the command in the user's shell, `applyPatch` with `files`, `networkAccess` with `host`, `mcpToolCall` and others) and `review` with `status` (`approved`, `denied`, `timedOut`, `aborted`), `riskLevel` and `rationale`. The protocol marks this payload UNSTABLE: "This shape is expected to change soon."
  - sends nothing that marks a command it approved to run outside the Sandbox: the review's `action` is `command` with the command and `cwd` alone, the same as for a dangerous command it approves inside, and so are `riskLevel`, `userAuthorization` and the command item. Codex gives the Reviewer the Model's `sandbox_permissions` and `justification` but leaves both out of the payload, and only the experimental raw events carry the Model's call, which the app doesn't turn on.
  - after a denial, completes the command item `declined`, tells the Model why, and the turn goes on.
  - times a review out after 90 s with `status: 'timedOut'`, and fails the item.
  - sends `aborted` when a `turn/interrupt` reaches a review in progress.
  - applies a turn's `approvalPolicy` and `approvalsReviewer` to its thread from then on, so a loaded thread changes mode with no resume.
- **App side:** under Auto `codex-driver` runs every thread this way, and `codex-driver/reviews.ts` turns each review into the Reply's review events: "Reviewing…" at the tool call, then approved or declined with the rationale as the reason. A time-out, or a review still open when its turn completes, is declined for want of an answer, "Reviewer didn't answer". An `aborted` review is dropped with the stopped Reply; one on a turn that goes on stays open until the turn completes, then reads as unanswered too. Every other mode names the Reviewer `user` on every turn. Every command the Reviewer approved counts as let out of the Sandbox, so one still unfinished when its turn completes gets `codex-mxc`'s empty-drive result; an approved command kept inside that still runs when its turn completes would get it too.
- **User would see:** under Auto, a card the user can't answer, an action that runs with no chip, a "Reviewing…" line that never ends, a chip with no reason, or a Reviewer still deciding after the user left Auto.
- **Changed by:** upgrade + drift. The Reviewer is a Model, and what it approves can change on the vendor's servers.
- **Check:** `[dep:codex-auto-review]` in `codex-driver`: under Auto, a command the user asked to write outside the Tree's folder is reviewed and approved with a reason at its tool call, a risky one is declined with a reason, isn't run, and the Reply completes, no approval request comes, and a read brings no review. A second check refuses the Reviewer's connections once a review starts, and its review times out after 90 s and shows as one the Reviewer didn't answer.

### Codex under Auto-accept edits

- **Id:** `codex-auto-accept-edits`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** with `approvalPolicy: 'on-request'`, the Reviewer `user` and the permission profile of `codex-sandbox-profile`, Codex 0.163.0 applies a patch inside `cwd` and runs a command inside the Sandbox with no approval request, sends `item/fileChange/requestApproval` for a patch outside `cwd`, and sends `item/commandExecution/requestApproval` with a `reason` for a command the Sandbox blocked before it runs it outside, never unasked. It also asks, with no `reason`, before a command it finds dangerous, such as `rm -rf`, even inside `cwd`.
- **App side:** under Auto-accept edits `codex-driver` runs every thread this way and answers each request as under Supervised (`codex-approval-requests`): an edit outside the Tree's files and a command that would leave the Sandbox ask on their cards.
- **User would see:** under Auto-accept edits, a card for an edit in the Tree's files or a command inside the Sandbox, or an edit elsewhere or a command outside the Sandbox that runs unasked. A dangerous command, such as `rm -rf`, still asks on a plain command card.
- **Changed by:** upgrade
- **Check:** `[dep:codex-auto-accept-edits]` in `codex-driver`: under Auto-accept edits, a write in the Tree's folder and a command inside the Sandbox ask nothing, a read asks nothing, and a command that writes outside the Tree's folder asks on the card for a command outside the Sandbox.

### Codex never finishes a command its Sandbox refused

- **Id:** `codex-refused-command-unfinished`
- **Kind:** W
- **Provider:** ChatGPT
- **Relies on:** Codex 0.163.0 sends no `item/completed` for a `commandExecution` item whose command its Sandbox refused. After `item/started` and the answered approval request come only the Model's message and `turn/completed`.
- **App side:** the Reply mapper in `codex-driver` ends, as failed, every tool call still open when its turn completes.
- **User would see:** nothing while Codex keeps doing this. If Codex starts finishing the item, the workaround is no longer needed. Without the workaround, a refused command shows as still running after its Reply has ended.
- **Changed by:** upgrade
- **Check:** `[dep:codex-refused-command-unfinished]` in `codex-driver`: under Supervised, an allowed command that writes outside the Tree's folder, asserting Codex still sends no `item/completed` for it before `turn/completed`.

### Codex's protocol types

- **Id:** `codex-protocol-types`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** Codex keeps the method names and shapes of the notifications and answers the app reads, as `codex app-server generate-ts` produced them for the pinned version.
- **App side:** `codex-driver` parses notifications against a closed list and drops anything else or anything that fails to parse. Its schemas match the committed types in `protocol/`, so only a regenerated `protocol/` turns a changed shape into a typecheck error. The weekly vendor bump regenerates it whenever it moves the Codex pin; a pin moved by hand needs `bun run codex-protocol`.
- **User would see:** a Reply that streams until Codex exits, text that appears all at once at the end, or wrong token counts and missing limit-reset times.
- **Changed by:** upgrade
- **Check:** `[dep:codex-protocol-types]` in `codex-driver`: the types the pinned Codex generates match `protocol/`, so it fails when a pin moved without them.

### Codex's sign-in port and refusal wording

- **Id:** `codex-sign-in-port-and-refusal`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `account/login/start` runs Codex's local callback server on port 1455, and a second sign-in started while one holds it cancels the first. When OpenAI's page answers `missing_codex_entitlement`, `account/login/completed` carries the English error "Codex is not enabled for your workspace".
- **App side:** `codex-driver` reports "Another ChatGPT or Codex sign-in is open" when port 1455 is taken, and marks a sign-in plan-refused only when the error holds that phrase.
- **User would see:** a false "another sign-in is open", or a sign-in elsewhere silently canceled. A refused workspace shown as a page that never answered instead of the plan-refused explanation.
- **Changed by:** upgrade + drift. The port and the wording ship in the program; the `missing_codex_entitlement` answer comes from OpenAI's servers.
- **Check:** `[dep:codex-sign-in-port-and-refusal]` in `codex-driver`: the pinned program holds the phrase, and a sign-in takes the port. It cancels any Codex sign-in open on the machine at the time.

### A needed app update, told by its wording

- **Id:** `failures-by-wording`
- **Kind:** D
- **Provider:** both
- **Relies on:** the servers' English text for a Model the pinned program is too old for, which no typed code marks: `requires a newer version of (Codex|Claude Code)`. Codex's wording is OpenAI's real server text; Claude's was made up.
- **App side:** `failures` names needs-app-update by that phrase, and main marks the Model unusable for good. Disk-full matches the operating system's `ENOSPC` text, not a vendor's. Every other kind is sorted by typed fields (`claude-failure-fields`, `codex-error-info`).
- **User would see:** if the wording changes, a Model the program is too old for stays pickable and fails with the vendor's raw text. An unrelated message holding the phrase disables a Model for good.
- **Changed by:** upgrade + drift. The text comes from the servers.
- **Check:** none: needs-app-update can't be caused on demand, since it needs a Model newer than the pinned program.

### Claude's failure fields

- **Id:** `claude-failure-fields`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the fields `claude` sends over a Reply that fails, as #248 recorded them:
  - **A lost connection** that runs out of retries ends with a `result` whose `terminal_reason` is `api_error` and `api_error_status` is null, after an `api_retry` whose `error_status` is null. A 500 or 529 carries its status in both.
  - **A failed Compaction** in a blocked turn sends a `status` message with `compact_result: 'failed'`, then a `result` with `terminal_reason: 'blocking_limit'`. A refused connection and a 500 on the summary request send the same fields.
  - **A rejected usage limit** sends a `rate_limit_event` with `status: 'rejected'`, the window in `rateLimitType` (`seven_day_opus` or `seven_day_sonnet` for a per-Model weekly), and `resetsAt` when the response has a reset header. Its `unifiedWindows` holds only that window, and only when the response carries the window's utilization header.
  - **A credit balance too low** sends an assistant message with `error: 'billing_error'`, and no `rate_limit_event`. A 402 sends `error: 'unknown'`.
- **App side:** `claude-driver` reads these over the Reply, and `failures` sorts a Claude failure into connection-lost and limit-reached from them alone. The reset time comes only from `resetsAt`. `claude-driver` reports a rejected event's window full until `resetsAt`, which turns the Inputs of every Model that window limits into Limit cards.
- **User would see:** the vendor's raw text as a provider error instead of "Connection lost" or "Limit reached · back at…", or no reset time, and no Limit card or "Back at" after a refusal. A changed status could show a server error as a lost connection.
- **Changed by:** upgrade + drift. `claude` maps the answers to fields, and Anthropic's servers send the answers.
- **Check:** `[dep:claude-failure-fields]` in `claude-driver`: a Reply whose connections are refused past a lowered retry limit fails as connection-lost, and one a local stand-in API answers with a 500 fails as a provider error. A Compaction fails as connection-lost both when its connections are refused and when the stand-in answers its summary request with a 500. The stand-in's rejected five-hour limit fails as limit-reached with its reset time and reports the five-hour window at 100% until then, its rejected Opus weekly reports the `seven_day_opus` window at 100% under Opus, and its credit-balance 400 fails as limit-reached with none. Its 402 fails as a provider error, and so does its 529 under a lowered `CLAUDE_CODE_RETRY_WATCHDOG_MAX_WAIT_MS`.

### Codex's error codes

- **Id:** `codex-error-info`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** the `codexErrorInfo` Codex sends on a failed turn, and on each `error` notification with `willRetry: true`, as #248 recorded them:
  - **A retry with no HTTP response** carries `responseStreamDisconnected` with `httpStatusCode: null`.
  - **A lost connection:** a turn that gives up on a dropped stream, or on an app-server started offline, fails with `other`. A Compaction on refused connections fails with `httpConnectionFailed` and `httpStatusCode: null`. Many other failures also send `other`.
  - **A limit:** a usage limit, a quota, or a workspace out of credits or at its spend cap fails with `usageLimitExceeded`. A rate limit fails with `rateLimitExceeded`, and a 429 Codex stops retrying with `responseTooManyFailedAttempts` and `httpStatusCode: 429`.
  - **The reset time:** the rate-limit snapshot carries the windows' `resetsAt` and a `rateLimitReachedType` only with a `usage_limit_reached` answer.
- **App side:** `codex-driver` keeps the last retry notice's `codexErrorInfo`, and `failures` sorts a ChatGPT failure into connection-lost and limit-reached from the codes alone. The reset time comes from the snapshot, and there is none for a credits or spend-cap `rateLimitReachedType`.
- **User would see:** the vendor's raw text as a provider error instead of "Connection lost" or "Limit reached · back at…", or a reset time for a limit no window lifts.
- **Changed by:** upgrade + drift. Codex maps the answers to codes, and OpenAI's servers send the answers.
- **Check:** `[dep:codex-error-info]` in `codex-driver`: a Reply whose streams are reset as they flow fails as connection-lost, and so does a Compaction whose connections are refused. A local stand-in API's usage limit fails as limit-reached with the snapshot's reset time, its workspace out of credits and its spend cap as limit-reached with none, and its streamed rate limit as limit-reached. Its streamed `usage_limit_reached` fails as connection-lost. The 429 Codex stops retrying is in `[dep:codex-retry-notice]`'s check, which carries this id too. An app-server started offline has no check: it needs the machine's network off, since one started behind a proxy that refuses every connection waits without end instead.

### Claude's usage read with no Turn

- **Id:** `claude-usage-read`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the SDK's experimental `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({skipBehaviors: true})` answers on a `claude` that has carried no Turn, sending nothing to the Model, and on a `claude` writing a Reply without disturbing that Reply. Its `rate_limits` holds `five_hour` and `seven_day` with `utilization` in percent and `resets_at` an ISO time with microseconds, `seven_day_opus` and `seven_day_sonnet` when set, a `model_scoped` list of per-Model weeklies by `display_name`, and `extra_usage.is_enabled` for usage credits. Each per-Model weekly's name (`display_name`, or "Opus" and "Sonnet" for the two named keys) appears as whole words in the `displayName` of the Model a pick resolves to. Seen on Agent SDK 0.3.307 on a Max account, with one `model_scoped` row ("Fable") and about 25 code-named keys all `null`.
- **App side:** `claude-driver` reads usage on a warm `claude` when one is open, even one writing a Reply, else on its Refresh session, which it opens only for ⟳ Refresh. A per-Model weekly counts toward the Input ring when its name is whole words in the `displayName` of the Model the pick resolves to, so a pick of Default counts the weekly of the Model Default runs. The sign-in's plan read asks too. Each part of the answer is parsed on its own, so a changed window drops out; an answer with no `rate_limits` fails the read. With the method gone, it reports Claude unreadable and shows only what Turns bring.
- **User would see:** no figures from ⟳ Refresh, no per-Model weekly or "On usage credits", a per-Model weekly that never counts toward the Input ring, "From your last Reply" in place of a fresh read, and a Reply broken by ⟳ Refresh while it is written.
- **Changed by:** upgrade + drift
- **Check:** `[dep:claude-usage-read]` in `claude-driver`: ⟳ Refresh with no `claude` open reads the five-hour and weekly windows and at least one per-Model weekly, and a read sent while a short Turn on Haiku streams its text brings both windows while the Turn completes with its answer. The per-Model weekly depends on the account's plan.

### Both windows on each Turn's rate-limit event

- **Id:** `claude-rate-limit-windows`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** each Turn's `rate_limit_event` carries `rate_limit_info.unifiedWindows`, which no SDK type names, with `five_hour` and `seven_day` as `{utilization, resetsAt}`: `utilization` a fraction from 0 to 1 and `resetsAt` in Unix seconds. The typed `rateLimitType`, `utilization` and `resetsAt` describe only one window. `isUsingOverage` says when Replies spend usage credits. `claude` sends the event again only when the figures change, so a Turn can bring none.
- **App side:** `claude-driver` reports both windows from each event, falling back on the one window the typed fields name when `unifiedWindows` is missing.
- **User would see:** only one of the two windows updated by a Reply, and the other left at its last read.
- **Changed by:** upgrade + drift
- **Check:** `[dep:claude-rate-limit-windows]` in `claude-driver`: one short Turn on Haiku brings both windows.

### Codex reads its rate limits with no thread

- **Id:** `codex-rate-limits-read`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `account/rateLimits/read` answers on an app-server with no thread, its default `rateLimits` bucket holding `primary` and `secondary` as `{usedPercent, windowDurationMins, resetsAt}`, `usedPercent` from 0 to 100 and `resetsAt` in Unix seconds. The slots aren't fixed lengths: `windowDurationMins` names each one. `account/rateLimits/updated` pushes the same shape during a Turn, where a `null` window means unchanged, and its `limitId` names the bucket: `codex` for the plan's. On Plus, 0.163.0 sent a 300-minute `primary` and a 10080-minute `secondary`.
- **App side:** `codex-driver` reads on a pooled app-server whenever main asks, which is when the host starts and on ⟳ Refresh, and reports each window a push carries, leaving the others at their last figure. It names a window by its slot and sizes it by `windowDurationMins`, and reads only the default bucket, not `rateLimitsByLimitId`. It reports a push only when its `limitId` is `codex` or missing.
- **User would see:** no ChatGPT figures, or a window shown at the wrong length.
- **Changed by:** upgrade + drift
- **Check:** `[dep:codex-rate-limits-read]` in `codex-driver`: a read on a new app-server brings at least one window, each with a length and a reset time.

### Claude's Compaction settings

- **Id:** `claude-compaction-settings`
- **Kind:** D/W
- **Provider:** Claude
- **Relies on:** `claude` takes `autoCompactWindow` and `autoCompactEnabled` in the SDK's `settings`. It compacts on its own at the window minus 13,000, and minus up to 20,000 more for output, and never past the Model's Context window. It takes only integers from 100,000 to 1,000,000 and drops any other value without an error. `autoCompactEnabled: false` stops automatic Compaction past any threshold. `claude` fixes the window as it starts: `applyFlagSettings` stores a new one and doesn't apply it, though it does apply `autoCompactEnabled`.
- **App side:** `claude-driver` starts `claude` with the Compaction Settings, and with neither key for a default. It closes a warm `claude` started with other Compaction Settings, so the next Reply resumes the session in a new one. The Setting's range is the one `claude` takes.
- **User would see:** a threshold that changes nothing, or a Thread that compacts with Compaction off. If `claude` narrowed the range, values outside it would be ignored without a word.
- **Changed by:** upgrade
- **Check:** `[dep:claude-compaction-settings]` in `claude-driver`: a Thread under a lowered threshold doesn't compact, past it with Compaction off doesn't, and with Compaction on again it does, each from the next Reply. Whether `applyFlagSettings` still ignores a new window, which would make closing the warm `claude` unnecessary, has no check: `claude-driver` never calls it, so the check would drive `claude` on its own and fill a session past the new window.

### Codex's Compaction limit

- **Id:** `codex-compaction-limit`
- **Kind:** D/W
- **Provider:** ChatGPT
- **Relies on:** Codex takes `model_auto_compact_token_limit`, an integer, in `config` on `thread/start`, `thread/resume` and `thread/fork`, and accepts a misspelled key without an error. It checks the limit as a turn starts, and clamps it to 90% of the Model's raw Context window. On `thread/resume` it ignores `config` for a thread that a client is subscribed to, and takes it after `thread/unsubscribe`. A resume that brings no `config` keeps the old limit, and one whose `config` leaves the key out goes back to the default.
- **App side:** `codex-driver` sends the threshold in `config` on every thread it starts, resumes or forks, and for the default sends a `config` without `model_auto_compact_token_limit`. When the threshold for a loaded thread changes, it unsubscribes and resumes the thread.
- **User would see:** a threshold that changes nothing, or that reaches a Thread only once the app-server restarts.
- **Changed by:** upgrade
- **Check:** `[dep:codex-compaction-limit]` in `codex-driver`: a thread under the threshold doesn't compact, and compacts on the next Reply once the threshold drops below its size while it's loaded; a thread past the threshold doesn't compact once it's loaded again with a `config` without `model_auto_compact_token_limit` for the default. The clamp has no check: a full Context window costs about 450,000 tokens. Whether a subscribed resume still ignores `config`, which would make unsubscribing unnecessary, has no check: `codex-driver` never resumes a subscribed thread, so the check would drive the app-server on its own and fill a thread past a limit.

### The largest Codex Context window

- **Id:** `codex-largest-context-window`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** the largest raw Context window among Codex's Models is 500,000 tokens (`gpt-6.1-sol` and `gpt-6.1-terra`; Codex reports 95% of it as `modelContextWindow`). Codex fetches its Model catalog from OpenAI's servers, so the list can change without a release.
- **App side:** the top of ChatGPT's Compaction threshold Setting is 450,000, 90% of that window, and stands for Codex's default.
- **User would see:** with a larger Model, a slider that can't reach that Model's own default; with a smaller largest Model, a top stretch of the slider that acts as the default.
- **Changed by:** upgrade + drift
- **Check:** none: a Model's raw window shows only in Codex's catalog cache, and a check would take a Reply on every Model.

### A lost session, told by the refusal's text

- **Id:** `lost-session-refusals`
- **Kind:** D
- **Provider:** both
- **Relies on:** the text a vendor program refuses a session it can't continue with, which no failure kind marks: `claude`'s "No conversation found with session ID" for a session it has no transcript of, and "No message found with message.uuid of" for a `resumeSessionAt` entry off the session's newest chain; Codex's "no rollout found for thread id" for a thread whose rollout it can't find. Neither writes anything to the session when it refuses.
- **App side:** `claude-driver` and `codex-driver` rebuild the session from the Thread, in a new session, only after a refusal that matches, and only once the exact restore from the app's copy has failed.
- **User would see:** if the text changed, a Reply that fails with the vendor's text where it would have gone on in a rebuilt session.
- **Changed by:** upgrade
- **Check:** `[dep:lost-session-refusals]` in `claude-driver`, for a session it doesn't have and a resume at an entry off its newest chain, and in `codex-driver`, for a thread with no rollout: each goes on in a rebuilt session.

### Codex takes another Provider's Thread as history

- **Id:** `codex-inject-items`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `thread/inject_items` appends user and assistant `message` items to a new thread's history without starting a turn, and the Model takes the assistant items as its own earlier Replies.
- **App side:** `codex-driver` gives a new thread the whole Thread this way, each Turn a message of its own, when a Thread comes from Claude or its thread is lost; it falls back to a text replay only when Codex refuses the items.
- **User would see:** if Codex refused the items, every hand-over would go by text replay, which the AI may read as a quoted document; if it took them but the Model ignored them, ChatGPT would not remember the Thread.
- **Changed by:** upgrade + drift. The Model decides how it reads injected history.
- **Check:** `[dep:codex-inject-items]` in `codex-driver`: a new thread given a Claude-written Thread opens one thread, not a second for a replay, and its Reply recalls the Thread.

### Claude takes a replayed Thread as its conversation

- **Id:** `thread-replay-as-conversation`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the Model takes a Thread replayed as text inside one user message, between `<thread>` tags with a line that says what it is, as the conversation it has had, and answers the Prompt after it.
- **App side:** `claude-driver` gives a new session the whole Thread this way with its first Prompt, when a Thread comes from ChatGPT or its session is lost. The SDK takes only user messages, and a hand-made transcript in the session store's private format was ruled out, since any `claude` update can break that format and the app never writes a Provider's own format (ADR 0004, #10).
- **User would see:** a Claude that comments on the replay as a document, or answers as if the earlier Turns never happened.
- **Changed by:** upgrade + drift. The Model decides how it reads the replay.
- **Check:** `[dep:thread-replay-as-conversation]` in `claude-driver`: a new session told a ChatGPT-written Thread recalls it, and the next Prompt goes on from it warm.

### Claude takes images and PDFs as base64 blocks

- **Id:** `claude-attachment-blocks`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** `claude` takes a streamed user message whose `content` is an array of `text`, base64 `image` and base64 `document` (`application/pdf`) blocks, in the order sent, and passes each to the Model. It shrinks and re-encodes an image the API would refuse (measured in [#204](https://github.com/qodesmith/unimatrix-zero/issues/204#issuecomment-6767172446)), puts a text note in place of one it can't read, and goes on with the turn.
- **App side:** for each attachment main marked inline for Claude, `claude-driver` sends an image as an `image` block and a PDF as a `document` block titled with its name, each right after the text block that ends with the file's path line. A text file goes as text under its name, never as a text document. A rebuilt session's replay carries every earlier Prompt's blocks the same way, inside its `<prompt>` (`prompt-content`, `thread-replay`). The host checks no type, size or count: it follows main's marks.
- **User would see:** a Reply that answers about an attached image or PDF only after opening it from its path, with a tool call and more tokens; or a Reply that fails over one.
- **Changed by:** upgrade
- **Check:** `[dep:claude-attachment-blocks]` in `claude-driver`: a Prompt with a PNG and a one-page PDF gets a Reply naming the word in each with no tool call, and so does a new session told a Thread whose earlier Prompt had the PDF. The shrinking has no check.

### `claude` drops the oldest media past its own limits

- **Id:** `claude-media-limits`
- **Kind:** D/W
- **Provider:** Claude
- **Relies on:** `claude` holds the images and documents of one request, the whole session's included, under limits of its own, about 24 MiB of base64 and 100 files, and past them drops the oldest without a word ([#204](https://github.com/qodesmith/unimatrix-zero/issues/204#issuecomment-6767172446) section 3 and ADR 0022). The API's own count is 100 images or PDF pages for a 200k-token Context window, and 600 above it.
- **App side:** main keeps a Claude request under a media budget of its own, 20 MiB of base64 and 90 images and documents over the whole Thread sent (`attachments` in the contract), and marks the oldest past it for their path only. `prompt-content` then sends only the path line of those, so the AI can still open them and the window can say which ones (ADR 0022). ChatGPT has no such budget.
- **User would see:** if `claude`'s limits fell under the budget, an AI that has forgotten an early image or PDF the window still shows as sent inline. If they rose or went away, the budget would send files by path only for no reason.
- **Changed by:** upgrade + drift. The limits sit in `claude`, and the API's counts follow the Model.
- **Check:** none: a check has to send one request past 24 MiB of base64, or with more than 100 images, on the maintainer's account each run, and tell a dropped block from one the Model ignored, which isn't cheap.

### Claude opens an attachment from its path

- **Id:** `claude-opens-attachment-path`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** the Model opens a file whose path a Prompt line gives it, such as `[Attached file "note.pdf" is saved at: <path>]`, with `claude`'s Read tool, which asks nothing under full access and picks how to open a file by the path's extension: a `.pdf` reaches the Model as a PDF, not as bytes read as text.
- **App side:** every attachment puts its path line in the Prompt before the user's text, a folder as `[Attached folder "<name>" is at: <path>]`, and main keeps each copy under a path that ends in the file's own name (`prompt-content`, ADR 0022). A file no Provider takes inline, one over the inline limits and one the media budget left out reach the AI by that line alone.
- **User would see:** a Reply that says it can't see the attached file, or that reads a PDF or an image as garbage.
- **Changed by:** upgrade + drift. Read is `claude`'s, and the Model decides whether it opens the path.
- **Check:** `[dep:claude-opens-attachment-path]` in `claude-driver`: a Prompt with only the path line of a one-page PDF gets a Reply naming the word in it, after a Read call on that path that returns no error.

### Codex takes images as `data:` URLs

- **Id:** `codex-data-url-images`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `turn/start` takes an `image` item whose `url` is a `data:` URL, and Codex fits each inline image to the Model before every request (2048 px for no `detail`). It replaces an image it can't use, an `http(s)` URL, or one with `detail: low` with a text note, and goes on with the turn (read from the pinned source in [#204](https://github.com/qodesmith/unimatrix-zero/issues/204#issuecomment-6767172446)).
- **App side:** for each image main marked inline for ChatGPT, `codex-driver` sends a `data:` URL with no `detail` right after the text item that ends with the image's path line, in a Prompt and in a text replay after a refused inject (`prompt-content`). It sends no `localImage`, and no PDF: main marks none inline for ChatGPT, and the driver fails a Reply that brings one.
- **User would see:** a Reply that answers about an attached image only after opening it from its path, with a tool call, or that says the image was omitted.
- **Changed by:** upgrade
- **Check:** `[dep:codex-data-url-images]` in `codex-driver`: a Prompt with a PNG gets a Reply naming the word in it with no tool call.

### Codex takes images in injected history

- **Id:** `codex-injected-images`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** `thread/inject_items` takes a user `message` whose content holds `input_image` items with `data:` URLs beside `input_text`, and Codex prepares those images as it does a Prompt's before each request.
- **App side:** `codex-driver` gives a new thread each earlier Prompt as a user message of its own: its path lines and inline text files as `input_text`, and each image main marked inline as `input_image` after its line (`prompt-content`). A refused inject falls back to the text replay, which carries the images in `turn/start`.
- **User would see:** after a hand-over, a ChatGPT that has to open an earlier image from its path to say what it showed; if Codex refused the items, every hand-over with an image would go by text replay.
- **Changed by:** upgrade
- **Check:** `[dep:codex-injected-images]` in `codex-driver`: a new thread given a Claude-written Thread whose earlier Prompt had a PNG names the word in it with no tool call, and with no second thread for a replay.

### Codex opens an attachment from its path

- **Id:** `codex-opens-attachment-path`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** the Model opens a file whose path a Prompt line gives it, such as `[Attached file "memo.txt" is saved at: <path>]`, with a command Codex runs under full access, which reads outside the Tree's folder without asking. What it can open that way depends on the commands the machine has (ADR 0022 measured a PDF with and without `pdftotext`).
- **App side:** every attachment puts its path line in the Prompt before the user's text, and in each earlier Prompt's own message when a Thread is handed over (`prompt-content`). A PDF, a large text file and every other type reach ChatGPT by that line alone.
- **User would see:** a Reply that says it can't see the attached file.
- **Changed by:** upgrade + drift. The Model decides whether it opens the path.
- **Check:** `[dep:codex-opens-attachment-path]` in `codex-driver`: a Prompt with only the path line of a text file gets a Reply naming the word in it, after a tool call that names the file.

### `DEVELOPER_DIR` reaches the AI's commands

- **Id:** `developer-dir-reaches-commands`
- **Kind:** D
- **Provider:** both
- **Relies on:** a variable in the environment the vendor program starts with is in the environment of each command the AI runs. `claude` gets it through the Agent SDK's `Options.env`, and Codex's app-server through its own process environment, which Codex keeps although it rebuilds `PATH` from the user's login shell. Neither vendor documents which variables a command inherits.
- **App side:** on a Mac with no developer tools, `vendor-environment` adds `DEVELOPER_DIR`, naming the app's developer folder, to the environment `claude-driver` and `codex-driver` start the vendor program with. Apple's stubs in `/usr/bin` then run that folder's `xcrun`, which runs the app's own `git` and fails every other tool in one line (ADR 0025).
- **User would see:** on a Mac with no developer tools, the "install developer tools" dialog the first time the AI runs `git`, `python3` or any other stub, and the command fails.
- **Changed by:** upgrade
- **Check:** `[dep:developer-dir-reaches-commands]` in `claude-driver` and `codex-driver`, on a Mac: with a developer folder named in the host's environment, `/usr/bin/git --version` run by the AI prints that folder's `xcrun` output. Full access only: the other Permission modes have no check until the app runs a Reply under them. That a stub honors `DEVELOPER_DIR` on a Mac with no developer tools at all is Apple's behavior, and CI's "A Mac with no developer tools" job checks it.

### The AI runs an admin command the way the card needs

- **Id:** `admin-commands-go-through-the-card`
- **Kind:** D
- **Provider:** both
- **Relies on:** the Model follows the app's lines on admin commands: it writes `uz-admin <command>` on every system, never plain `sudo`. It doesn't ask the user for a password itself, doesn't run a denied command again unasked, and runs the admin steps of a script that calls `sudo` one by one through `uz-admin`. It waits for the command while the user answers the card and the system's prompt, with a timeout of at least five minutes, and doesn't end its Reply first.
- **App side:** `tree-files` adds these lines, under the user's section, to what every Tree sends after the vendor's own prompt. `sudo` has no terminal in a command the AI runs, so it fails with no card, and `uz-admin` is the one route to the Admin card (ADR 0029). Codex keeps a thread's first System prompt, so a ChatGPT Tree made before these lines has none of them.
- **User would see:** an admin command that fails for lack of a terminal with no card, the AI asking for the password in the conversation, or Terminal steps in place of the fix, or a Reply that ends while the card or UAC still waits, so the command's output reaches nobody. Before the waiting line, Codex (GPT-6.1 Terra) ended two Replies on Windows about a minute into a UAC prompt.
- **Changed by:** upgrade + drift. The Model decides how it runs a command.
- **Check:** none: the Model's words vary from run to run, so one live run proves little. Runs by hand are in [#320](https://github.com/qodesmith/unimatrix-zero/issues/320).

### On macOS and Linux, a command inside the Sandbox reaches the app through the temp folder

- **Id:** `sandboxed-command-asks-through-temp-folder`
- **Kind:** D
- **Provider:** both
- **Relies on:** a command inside the vendor's Sandbox can make a folder, files and named pipes in the temp folder the vendor program started with, and read and write them, although it can reach no socket. On `claude` that folder is writable because the app names it in the Sandbox's settings, and the command's own `TMPDIR` is another folder. On Codex the permission profile keeps the temp folders writable.
- **App side:** `uz-admin` on macOS and Linux asks through a folder of named pipes that `admin-commands` in main watches, in that temp folder, so an admin command asks from inside the Sandbox and the app, outside it, runs `sudo` (ADR 0029).
- **User would see:** under a Sandbox mode, an admin command fails with "can't reach Unimatrix Zero" and no card.
- **Changed by:** upgrade
- **Check:** none: needs a Reply under Supervised that answers an Approval card, which no live test does yet. Run by hand on a Mac under Supervised, with a stand-in for the app, on `claude` (Sonnet 4.6) and Codex (GPT-6.1 Terra): each command reached it from inside the Sandbox on the Approval card, and got its output and exit code back ([#320](https://github.com/qodesmith/unimatrix-zero/issues/320)). Run by hand on Ubuntu 24.04 under Supervised with bubblewrap allowed its user namespace, on `claude` 2.1.307 (Fable 5.2) and Codex 0.163.0 (GPT-6.1 Terra): both Sandboxes write the real `/tmp`, `uz-admin whoami` brought the card with the password field, a wrong password reached `sudo` on both, and the right one printed `root` on `claude` ([#324](https://github.com/qodesmith/unimatrix-zero/issues/324)). Both runs predate the client of [#473](https://github.com/qodesmith/unimatrix-zero/issues/473). That one was run by hand under Supervised on a Mac and on Ubuntu 24.04 with bubblewrap allowed its user namespace, on `claude` 2.1.307 (Sonnet 5.5) and Codex 0.163.0 (GPT-6.1 Terra): from inside each Sandbox `uz-admin whoami`, wrapped in `sh -c` so the Approval card took no password, brought the Admin card, and a Deny reached the command. An Allow, tried on Ubuntu alone, printed `root` on both.

### On Windows, a command inside MXC reaches the app through a pipe that admits app packages

- **Id:** `mxc-command-opens-app-pipe`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** a command Codex 0.163.0 runs under MXC (`codex-mxc`) runs in an AppContainer at Low integrity, with no restricting SIDs. That includes a command the user lets out of the Sandbox, which runs in a new MXC profile. Such a command can open a named pipe only when the pipe's DACL grants both the user and all app packages (`AC`); all restricted app packages (`S-1-15-2-2`) stands in for `AC`. Neither one alone is enough, and the pipe needs no Low integrity label. A pipe the command makes lands in its container's own namespace, `\\.\pipe\Sessions\<n>\AppContainerNamedObjects\<container SID>\`, so it can't add an instance to a pipe of the same name outside.
- **App side:** on Windows, `uz-admin` asks over a named pipe that `admin-commands` in main makes with a random name (ADR 0029). Node gives it the default security, which admits no app package, so once it listens main has the shipped `uz-admin.exe` set the pipe's security: read and write for the user and for administrators, and only read and write-data for all app packages. Every instance of the pipe shares it, including the ones Node makes later, and `uz-admin.exe` asks for no more than that when it opens the pipe.
- **User would see:** under Supervised, Auto or Auto-accept edits on ChatGPT on Windows, an admin command fails with "Unimatrix Zero isn't running" and no Admin card.
- **Changed by:** upgrade
- **Check:** none: needs a signed-in Windows PC and a Reply under Supervised that answers an Approval card. Checked by hand in [#406](https://github.com/qodesmith/unimatrix-zero/issues/406) on Windows 11 build 26300 arm64 with UAC on, under Supervised on GPT-6.1 Sol: a probe run inside MXC opened pipes with each DACL (the table is on the issue), and `uz-admin net session` brought the Approval card, then the Admin card, then UAC, and its output came back. Full access on ChatGPT and Supervised on Claude worked as before.

### `claude` keeps a folder added last to `PATH`

- **Id:** `claude-keeps-path`
- **Kind:** D
- **Provider:** Claude
- **Relies on:** a folder added last to the `PATH` `claude` starts with is still on the `PATH` of each command the AI runs, and still last. `claude` gets it through the Agent SDK's `Options.env`. Anthropic doesn't document which `PATH` a command runs with.
- **App side:** on Windows and Linux, `vendor-environment` puts the folder of the app's own `git` last on the `PATH` `claude-driver` starts `claude` with, so a `git` the AI runs is the app's own where the machine has no other (ADR 0026). On every system it then puts the folder holding `uz-admin`, which the AI runs for an admin command (ADR 0029).
- **User would see:** on a PC or a Linux machine with no `git`, the AI's `git` fails with "not recognized" or "command not found". If the folder moved ahead of the user's own, a developer's `git` would be replaced by the app's. An admin command fails with "command not found", and no card.
- **Changed by:** upgrade
- **Check:** `[dep:claude-keeps-path]` in `claude-driver`, on a Mac or Linux: with a folder added last to the host's `PATH`, a program the AI runs by name is found there, and prints that folder as the last on its `PATH`. Full access only: the other Permission modes have no check until the app runs a Reply under them.

### Codex with no login shell keeps a folder added last to `PATH`

- **Id:** `codex-no-login-shell`
- **Kind:** D
- **Provider:** ChatGPT
- **Relies on:** started with `-c allow_login_shell=false`, Codex runs each command in a shell that is not a login shell, so the system's and the user's profile don't run, and a folder added last to the `PATH` the app-server starts with is still last on the command's. Without the setting, Codex runs `/bin/bash -lc` on Linux, and Debian's `/etc/profile` sets `PATH` outright. Codex puts folders of its own first either way.
- **App side:** on Linux, main reads the user's login shell once per launch and sends the `PATH` it sets to the host, `codex-driver` starts the app-server with the setting and with that `PATH`, and `vendor-environment` puts the folder of the app's own `git` last on it (ADR 0026), then the folder holding `uz-admin` (ADR 0029). On a Mac the setting is left out: the login shell is how Codex finds the user's own tools, and the folder holding `uz-admin` stays on `PATH` only while the user's profile adds to `PATH` and doesn't replace it.
- **User would see:** on a Linux machine with no `git`, Debian among them, the AI's `git` fails with "command not found", and so does an admin command, with no card.
- **Changed by:** upgrade
- **Check:** `[dep:codex-no-login-shell]` in `codex-driver`, on a Mac or Linux: started with the setting and a folder added last to its `PATH`, Codex runs a program by name from that folder, which prints it as the last on its `PATH`, in a shell that reports it is no login shell. `[dep:self-updates-off]` checks the pinned build still holds the setting's name. Full access only: the other Permission modes have no check until the app runs a Reply under them.

### On Windows, commands run through PowerShell and keep `PATH`

- **Id:** `windows-powershell-keeps-path`
- **Kind:** D
- **Provider:** both
- **Relies on:** on Windows, `claude` runs commands through its `PowerShell` tool once the tool is named, and offers no `Bash` on a PC with no Git Bash. Codex runs each command as `powershell.exe -Command`, with no login shell. Both keep a folder added last to the `PATH` they started with, after two folders Codex puts first.
- **App side:** on Windows, `claude-driver` names `PowerShell` among `claude`'s tools, and `vendor-environment` puts the folder holding the app's own `git.exe` last on the `PATH` of `claude` and Codex (ADR 0026), then the folder holding `uz-admin.exe`, which the AI runs for an admin command (ADR 0029).
- **User would see:** on a PC with no Git Bash, a Claude Reply that can run no command at all. On a PC with no `git`, the AI's `git` fails with "not recognized". An admin command fails the same way, with no card.
- **Changed by:** upgrade
- **Check:** none: needs a signed-in Windows PC, which the maintainer's machine is not. The maintainer tested it by hand on Windows 11 under Full access, with `claude` 2.1.307 and Codex 0.163.0: the results are in [#278](https://github.com/qodesmith/unimatrix-zero/issues/278#issuecomment-7078343644). With the same builds on Windows 11 on ARM, both found `uz-admin` by name under Full access and Supervised, for an administrator and for a standard user ([#320](https://github.com/qodesmith/unimatrix-zero/issues/320)). No Sandbox was on in those runs.

### A new session's setup tokens

- **Id:** `setup-tokens`
- **Kind:** D
- **Provider:** both
- **Relies on:** how many tokens the vendor program puts before the Thread in a new session's first turn, as the app starts it: about 9,200 for `claude` with Claude Code's own prompt and the app's tools, and about 12,000 for Codex.
- **App side:** a Reply's Context size includes its own Provider's overhead, so the re-read note's estimate swaps that overhead for the new Provider's, each rounded up, before a Prompt goes to another Provider (`canvas`).
- **User would see:** an estimate off by the difference, and a note shown or left out near its 20k mark.
- **Changed by:** upgrade + drift. The program's own instructions change with releases, and Codex's with its server-side Model catalog.
- **Check:** none: a few thousand tokens either way barely moves an estimate the note gives in thousands; the recorded first Replies in `claude-driver` and `codex-driver` show the numbers when they are re-recorded.

### The Model writes no Reply label

- **Id:** `reply-labels-unwritten`
- **Kind:** D
- **Provider:** both
- **Relies on:** the Model follows a System prompt line telling it never to write a label such as `[Reply written by GPT-6.1 Sol]` and never to mention the labels, even though every Reply another Model wrote begins with one in the history it reads.
- **App side:** `turns` labels each Reply another Model wrote, a rebuilt session reads the labels with the Thread, and `thread-replay` adds that line to the System prompt each time a session for a labeled Thread opens. Nothing removes a label from a Reply the Model writes.
- **User would see:** a Reply that begins with a label of its own, or talks about the labels.
- **Changed by:** upgrade + drift. The Model decides whether it copies the labels it reads.
- **Check:** `[dep:reply-labels-unwritten]` in `claude-driver` and `codex-driver`: a Reply to a Thread another Provider wrote holds no label.

### Plain words for a user with no terminal

- **Id:** `plain-words-for-the-user`
- **Kind:** D
- **Provider:** both
- **Relies on:** the Model follows the app's lines that the user may not be a developer and may have no terminal: it does what it can itself, and otherwise explains in plain words and gives a step the user can take without a terminal. It keeps the user's real name and email out of a commit unless they say so, and doesn't promise to finish a task once the user signs in elsewhere.
- **App side:** `tree-files` adds these lines, under the files section, to what every Tree sends after the vendor's own prompt ([PRD §1](./prd/01-initial-release/01-product.md), the non-developer's path).
- **User would see:** a failed task that ends in a Terminal command or a developer's term, a commit saved under their real name and email, or a promise to push that never comes true.
- **Changed by:** upgrade + drift. The Model decides how it words a Reply.
- **Check:** none: the Model's words vary from run to run, so one live run proves little. The maintainer tested the first line in 56 runs on a Mac with no developer tools, with `claude` 2.1.330 and Codex 0.171.0: the results are in [#285](https://github.com/qodesmith/unimatrix-zero/issues/285#issuecomment-7110866115). The lines on commits and sign-ins came from those runs and are untested.
