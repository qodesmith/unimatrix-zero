# Unimatrix Zero

A desktop control surface for a user's existing AI subscriptions (Claude, ChatGPT) where a conversation is a branching tree rather than a single line.

## Language

### Providers

**Provider**:
An AI service the user connects through their own subscription (Claude, ChatGPT). A Tree may involve several Providers. Users _connect_ a Provider and _remove_ it, the opposite of connecting; _sign in_ refers only to the Provider's own sign-in page.
_Avoid_: Vendor (the company behind a Provider; only its downloaded build is a _vendor program_), backend, service, disconnect

**Vendor program**:
The exact, unmodified build of a program the app downloads and runs on the user's behalf: `claude` or `codex` for a Provider, each with its own configuration folder, and `git` for Snapshots. `claude` and `codex` own their Provider's sign-in; the app never sees the credentials.
_Avoid_: CLI, binary, the user's installed copy

**Model**:
A specific AI offered by a Provider (e.g. Claude Opus, GPT-5.1). Chosen per Prompt: the Input defaults to the Model of the Reply it's attached to, and each Reply records the Model that wrote it. Some Models a Provider lists, such as its "Default" and aliases like "Haiku", stand for whichever Model the Provider points them at: picking one picks the Model it points at then, and the Thread stays on that Model until the user picks another. One Thread may pass through several Models and Providers.
_Avoid_: Engine, bot, assistant

**Provider session**:
The Provider's own record of one Thread, which it uses to continue the conversation. It is a disposable copy: the Tree is the truth, and a Provider session can be rebuilt from its Thread.
_Avoid_: Thread (Codex's word for it), conversation

**One-shot**:
A single question the app itself puts to a Provider outside any Tree, to get back one piece of text, such as a Tree's title or a Summary. It adds no Turn and keeps no Provider session, and the AI answers it with no tools and no Tree's System prompt.
_Avoid_: Prompt (that is a user's Turn), side query, background request

**Compaction**:
A Provider replacing the early part of a Provider session with a summary, on its own once the Context size nears the Context window or the threshold set in Settings, or when asked. The Thread still shows every Turn in full, but the AI now remembers the Turns before the Compaction only from that summary. The Thread marks the Reply a Compaction happened in. A Compaction that was blocked or failed changed nothing and isn't one.
_Avoid_: Compression, summarization, Summary (that is prose made for the user)

**System prompt**:
The standing instructions the AI follows in a Tree. Each Tree has one, filled in from a global default and changeable at any time. A change applies to Replies generated afterward, and each Reply records the System prompt it ran under. A _preset_ is a read-only System prompt that ships with the app; presets and the user's own System prompts make up the _library_. A Tree holds its own copy, so editing a library entry never changes an existing Tree.
_Avoid_: Instructions, persona, custom instructions

**Skill**:
A folder of instructions (and sometimes files or scripts) the AI can load when a task calls for it. The app reads skills from folders the user adds in Settings, and from a Tree's files, whose Skills belong to that Tree alone; each Tree chooses which of them are on. Claude Code and Codex also ship their own, the built-in Skills, which a Tree switches on or off as one group per Provider.
_Avoid_: Command, prompt, ability

**MCP server**:
An outside program or service that gives the AI extra tools, such as reading a calendar. The app keeps one list of them in Settings; each Tree chooses which are on. Some need the user to sign in to the service first.
_Avoid_: Integration, extension, connector (reserved for the connectors on the user's Claude or ChatGPT account)

**Plugin**:
A folder bundling Skills and MCP servers, added in Settings. The app uses only those parts: its Skills and MCP servers appear under the Plugin and can be switched on and off together or one by one, and anything else it contains is not supported. A Plugin switched on together is on whole in that Tree: what it gains later comes on there too, though a new MCP server that runs on this computer waits for the user to accept it. Codex's remote plugins, which OpenAI's servers supply, are not Plugins in this sense: a Tree switches them on or off as one group, with the connectors on the user's ChatGPT account.
_Avoid_: Extension, add-on, package

**Tree's files**:
The files the AI creates and edits in a Tree, kept as they stood at every Reply, so each Branch has its own. Every Tree has them, though they start empty: a Tree that "has no files yet" is one whose files are empty. They live in each Thread's Working copy in the app, or in a Linked folder; a file anywhere else on disk is outside them.
_Avoid_: Workspace, project, plain Tree (every Tree has files, empty or not)

**Linked folder**:
A folder of the user's that a Tree works in, chosen with "Work in a folder…" or reached with "Move the Tree's files to a folder…": the Tree's files live there and the AI works there. It holds one Thread at a time, "the Thread in the folder"; the other Threads have Working copies in the app, and "Put this Thread in the folder" swaps one in. A Tree can stop working in its Linked folder, which leaves the folder as it is. A _folder_, on its own, always means a real folder on disk; the sidebar's groups of Trees are Collections.
_Avoid_: Project, workspace, repo

**Snapshot**:
The Tree's files as they stood when one Reply finished, when a User edit was recorded, when the Tree began working in a Linked folder, or when a Thread left or entered it.
_Avoid_: Checkpoint, commit, version

**Working copy**:
A folder on disk holding one Thread's current files, where the AI works for that Thread. A Linked folder is the Working copy of at most one Thread, called "the Thread in the folder": none until the first Prompt of a Tree linked with no Replies, and none once that Thread is deleted.
_Avoid_: Worktree, sandbox

**Setup command**:
A Tree's own command, the user's and never the AI's, that gives a new Working copy what the Tree's files leave out, such as `node_modules`.
_Avoid_: Install script, hook

**User edit**:
Changes the user made by hand to the Tree's files between Replies, recorded as their own Snapshot.
_Avoid_: Manual change, local change

**Not versioned**:
Said of an edit the AI makes to a file outside the Tree's files, such as `~/.zshrc`: every Branch shares the one real file and no Snapshot holds the edit. The Reply marks an edit _not versioned_ only when the AI made it by editing that file; a command's writes are not marked, and the Reply shows the command instead.
_Avoid_: External edit, side effect

**Sandbox**:
The boundary the Provider's program puts around every command the AI runs in every Permission mode but Full access: it can write only in the Working copy, cannot read the user's credentials, and cannot reach the internet unless it is approved. It holds whether or not the command was approved; the Approval card or the Reviewer decides if a command runs, the Sandbox decides what it can reach. Full access has none.
_Avoid_: Fence, jail, container, VM, working copy

### Conversation structure

**Tree**:
The whole branching structure of one conversation, grown from a single root Prompt. One canvas holds exactly one Tree. Deleting the root Prompt deletes the Tree.
_Avoid_: Canvas (as a noun for the data), chat, session

**Turn**:
One box in the Tree: either a Prompt or a Reply.
_Avoid_: Node, box, message

**Prompt**:
A user's Turn: exactly one message. A Prompt always follows a Reply (except the root) and is followed by at most one Reply.
_Avoid_: User message, question

**Attachment**:
A file of any type, or a folder, the user sends with a Prompt. The Tree keeps a copy of a file as it was when sent, and the AI gets its path, plus the file itself where the Model takes that type directly. A folder is never copied: the AI gets the folder's own path. Naming a path in a Prompt instead points the AI at the live file.
_Avoid_: Upload

**Media budget**:
How much of a Thread's images and PDFs go to Claude as the files themselves, by total size and by count. Past it, the oldest Attachments go by path only: the AI can still open them. Only Claude has one.
_Avoid_: Media cap, attachment limit

**Extraction**:
The text, and for a PDF the page images, the app takes from an Attachment when it is attached, kept beside it so a Model that can't read the original can read these. A failed one records only that the app couldn't read the file, which then goes by path alone.
_Avoid_: Conversion, preview

**Reply**:
The AI's Turn in response to one Prompt, however many internal messages, tool calls, or thinking blocks it contains.
_Avoid_: Response, answer, completion

**Stop**:
Ending a streaming Reply early, by its button or Esc; a Setting turns Esc's part off. The Provider is asked to end the turn and keeps its session; the app keeps the text shown so far and tags the Reply _stopped_. A stopped Reply can be continued or branched from. The app stops a Provider's Replies itself when the user signs out of it or removes it, and each says why. A Reply the app itself left streaming, because it quit, is tagged _interrupted_ at the next launch. Like a stopped one, it can be continued or branched from, but the AI remembers only its Prompt: the text shown so far never reached the Provider session.
_Avoid_: Cancel, abort, interrupt (the Providers' word for what Stop asks of them)

**Retry**:
Running a failed Reply's Prompt again in the same place, from its Failed chip: the chip gives way to the Prompt and its Reply, which streams again from nothing in the Provider session as it was at the Reply its Prompt answers. It is a recovery, never a Fork, and the app never retries on its own. Until a reached limit resets, the chip offers _Retry with_ a Model on the other Provider instead, and the Thread goes on there.
_Avoid_: Regenerate, resend, re-run

**Failed chip**:
All the Thread shows of a failed Reply, which is an Exchange that didn't happen: the AI never remembers it, so the chip holds only "Failed", what went wrong, and Retry, while its Prompt goes back to the Input it was sent from. A failure that a Retry would only repeat, such as a Prompt too long for the Provider, offers no Retry. The next Prompt sent from that Input takes the failed Exchange's place.
_Avoid_: Error card, failed box, error state

**Thinking block**:
One contiguous run of the Model's reasoning, streamed by the Provider before a content part of a Reply: before the first word, and again between tool calls, so a Reply may hold several. Shown live and collapsed while the window is open, with how long it took. A Thinking block sits beside the Reply, not in its content: it is not a part, is never stored, and a reload loses it.
_Avoid_: Reasoning, chain of thought, thinking summary, round

**Subagent**:
A helper the AI starts during a Reply to work on part of the task; several can run at once. A Subagent can do exactly what its Tree allows, no more. Its work belongs to the Reply that started it and is not a Turn. On ChatGPT a later Reply in the same Thread can give it more work, which stays the Subagent's and not that later Reply's.
_Avoid_: Helper, agent, worker, child thread

**Thread**:
One path from the Tree's root to a Reply: the complete, linear conversation the AI sees when answering a Prompt sent into that Reply. Said of a whole Tree, its Threads are the paths to its leaves, so a Tree with no Forks has exactly one Thread; there is no "main" Thread.
_Avoid_: Conversation (ambiguous between Tree and Thread), main thread, trunk

**Fork**:
A Reply with two or more Prompts responding to it. Forks only ever happen at Replies.
_Avoid_: Split, fork point

**Branch**:
One of the directions taken from a Fork: a child Prompt of the Fork and everything below it. As a verb, _to branch_ is to respond to a Reply that already has a response, turning it into a Fork.
_Avoid_: Using "branch" for a Reply with only one response; that's just the conversation continuing.

**Exchange**:
A Prompt together with its Reply. In horizontal canvas mode, each Exchange is drawn as one card (Prompt as header, Reply as body); in vertical mode they're separate boxes.
_Avoid_: Card, pair, round

**Context size**:
The cumulative tokens along a Thread up to a given Reply: what the AI carries if the conversation continues from there. A Subagent's own tokens are not part of it.
_Avoid_: Token count (ambiguous with the Turn's own size)

**Context window**:
The most tokens the Model can carry in one Thread, which the Context size meter fills toward. Neither vendor lists it per Model, so each Reply keeps the window its Provider reported for it, and a Reply whose Provider reported none has no meter.
_Avoid_: The Model's limit, the Model's window, max tokens (that is output)

**Usage window**:
One of the plan limits a Provider reports for the account: how much of it is used and when it resets, named by its length (5-hour, Daily, Weekly, Monthly). Most limit every Model on the Provider; a per-Model weekly limits only the one Model it names.
_Avoid_: Quota, rate limit, the Model's limit, Context window (that is tokens in one Thread)

**Limit card**:
What an Input becomes while a full Usage window limits its picked Model: it names the limit and when it resets, keeps the draft, and offers to continue with a Model on the other Provider.
_Avoid_: Limit banner, blocked Input, limit screen

**Refresh session**:
The `claude` the app opens to read Claude's Usage windows when the user presses ⟳ Refresh and no other `claude` is open. It carries no Prompt.
_Avoid_: Usage session, background read, poll

### Views

**Canvas mode**:
The app's main view: a whole Tree laid out spatially on an infinite canvas, in one of two orientations, vertical (top-down, the default) or horizontal (left-to-right). Orientation is a global preference, not per Tree.

**Zoom**:
How far the canvas is scaled, changed by pinch, ⌘-scroll or the canvas's zoom buttons. Only the canvas zooms; the window never does, and zoom never changes the Font size.
_Avoid_: Zoom for the Font size or the window

**Chat mode**:
One Thread of a Tree shown as a conventional vertical chat, in a slideout over canvas mode that opens from any Reply, or on the Active Thread from the canvas's right edge, and can expand to full screen. It is not a separate view; to switch Threads, open it from another Reply on the canvas.
_Avoid_: Drawer, chat view

**Input**:
The place the user types the next Prompt, always attached to a Reply, except on an empty Tree or one whose root Prompt failed, where a single Input creates the root Prompt. Chat mode has exactly one, at the end of the shown Thread. In canvas mode every Reply can have one: it is always shown on the Active Thread and revealed on hover elsewhere, and submitting into a Reply that already has a response branches.
_Avoid_: Composer, prompt box, head

**Active Thread**:
The Thread ending at the Reply whose Input the user last focused, or at the newest Reply until then. Canvas mode highlights it and always shows its Input.
_Avoid_: Current thread, selected thread, focused thread

### App

**Collection**:
A named group of Trees in the sidebar, made by the user. A Tree is in at most one Collection, Collections don't nest, and deleting a Collection never deletes its Trees. Drawn with a folder icon, because people expect it to expand and collapse, but never called a folder.
_Avoid_: Folder, project, group

**Band**:
A strip across the top of the main area, over the canvas, or over the empty view when no Tree is open, so nothing moves, for a problem that affects the whole app or a whole Provider rather than one Reply, such as being offline, a Provider signed out, its host restarting or the app having crashed. Only the worst one shows, with at most one action; a low disk or crash one can also be dismissed.
_Avoid_: Banner, alert, toast

**Settings**:
The single place for the user's global preferences, each of one kind: _look and behavior_, which never reaches the AI; _defaults for new Trees_, copied into a Tree when it is created and never changing an existing one; or _live AI Settings_, which reach every Tree from the next AI call unless a Tree uses its own value, where the Setting allows one. The libraries of System prompts, MCP servers, Skills and Plugins are content kept in Settings, not Settings themselves.
_Avoid_: Preferences, options, config

**Compaction Settings**:
The live AI Settings, one set for each Provider, that decide when it makes a Compaction on its own: a threshold, the Context size it compacts at, and for Claude a switch that turns automatic Compaction off. They reach every Thread from its next Reply; an unset threshold leaves it to the Provider's default.
_Avoid_: Compaction (that is the event), auto-compact settings

**Font size**:
The base size of all text in the app, a Setting. Text grows with it, and so do the widths that cap a line of it; spacing and the canvas's Zoom stay as they are.
_Avoid_: Text size, zoom

**Layout**:
How the window is arranged and what it last showed, such as whether the sidebar is open, how the Trees are sorted, which Trees were last opened from search or which Providers' Sandbox notices it already showed, which the app remembers and restores on its own. It is never a Setting: the user changes it by using the window, not on the Settings page.
_Avoid_: Window state, UI state, view state

**Tools panel**:
A Tree's own list of what the AI may use there: web search, Subagents, each MCP server, Skill and Plugin, and the Provider's own built-in tools and account connectors. It is part of the Tree panel. New Trees start from the defaults in Settings; changing the panel changes only that Tree.
_Avoid_: Tool settings, capabilities, permissions panel

**Tree panel**:
The one place where a Tree's own values are shown and changed: its System prompt, its Tools panel, its own Permission mode, its "Always allow in this Tree" grants and its Setup command.
_Avoid_: Tree settings, Tree properties, Tree's panel

**Approval card**:
The question a Reply pauses on when the AI wants to do something the Permission mode or the Tree does not let it do on its own, such as run a command, edit a file, or reach a host; for a command that asks for admin rights on macOS and Linux, it also takes the password the **Admin card** would. Once answered (Allow once, Always allow in this Tree, or Deny) it collapses into a chip with the outcome; approval history is not stored, and an Always allow holds for every Branch of the Tree.
_Avoid_: Permission prompt, confirmation dialog, tool approval

**Admin card**:
The question a Reply pauses on when a command the AI runs asks for admin rights, which give it full control of the computer: it names the command and has no Always allow, and on macOS and Linux it takes the computer's password for that one command, never kept, while on Windows, Windows' own prompt follows it. It comes up in every **Permission mode** except where that command's **Approval card** has already taken the password, under Supervised on macOS and Linux, and once answered (Allow or Deny) it collapses into a chip with the outcome.
_Avoid_: Password prompt, sudo dialog, elevation prompt

**Admin ask**:
One `uz-admin` call waiting for the user's answer: an **Admin card** shows it, again after a wrong password, unless the password that call's **Approval card** took answers it first. It ends when the user allows or denies it, or when the command that asked is gone.
_Avoid_: Admin request, elevation request

**Reviewer**:
The Provider's own AI that, under the Auto Permission mode, decides in the user's place whether the AI may do something that would otherwise need an Approval card. Claude's also decides on commands that stay inside the Sandbox. Its decision shows in the Reply as a chip, with its reason when it gives one, and the user cannot overrule it there.
_Avoid_: Guardian, classifier, auto-review

**Permission mode**:
The live AI Setting that decides what the AI may do without asking, from the next Reply. A Tree may use its own mode; every other Tree follows the global one. The modes are _Full access_ (the default: nothing asks but an **Admin card**, and there is no Sandbox), _Auto_ (the Reviewer decides instead of the user), _Auto-accept edits_ (edits to the Tree's files go ahead and other edits ask; commands run inside the Sandbox without asking, and leaving it asks) and _Supervised_ (every edit asks, and so does every command except read-only ones). Reading a file never asks.
_Avoid_: YOLO, bypass permissions, permission level, capability tier

**Export**:
A one-way, human-readable copy of a Thread or a Tree, written as Markdown. An Export can never be restored.
_Avoid_: Backup, save

**Summary**:
AI-written prose about a conversation, made on request outside the Tree: it adds no Turn and the AI never sees it in later Replies. A _Thread summary_ covers the path from the root to one Reply; a _Tree summary_ covers the whole Tree, including how its Threads relate. A Summary is not kept; the user copies or saves it.
_Avoid_: Recap, digest, Export

**Summary prompt**:
The app-owned instructions used to write a Summary, one for Thread summaries and one for Tree summaries. The user can read and edit both, and reset either to its default.
_Avoid_: System prompt (that is standing instructions inside a Tree)

**Archive**:
A single file that the app can _restore_, on the same computer or another one, holding one or more complete Trees, or everything: every Tree the user has, plus Settings, the System prompt library and Themes. With no sync, it is the user's only backup and only way to move computers. Always made by the user; the app never archives on its own.
_Avoid_: Backup (reserved for the app's own pre-migration database copies), project file, export

**Theme**:
A named set of visual values (colors, radius, code highlighting, font) with a light version, a dark version, or both. The _mode_ (light, dark or system) picks which version of the current Theme is shown; it is not itself a Theme.
_Avoid_: Skin, color scheme, palette

**Report**:
What the user previews and sends about a problem in the app. It becomes a GitHub issue and holds only versions, choices from fixed lists, counts and stack frames from the app's own code, plus an optional description the user writes. Nothing from a conversation or a file, and no Setting the user wrote or named, is ever in it.
_Avoid_: Crash report, bug report, telemetry, feedback

**Diagnostics**:
The app's own record, on the user's computer, of recent errors, kept in the same form as a Report and trimmed after a while. The user can copy it, export it or clear it; Reports are built from it.
_Avoid_: Logs, debug log
