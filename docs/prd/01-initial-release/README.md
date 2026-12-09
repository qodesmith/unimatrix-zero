# Unimatrix Zero v1 PRD

Unimatrix Zero is a free desktop app (Electron; Mac, Windows, Linux) that drives the user's existing Claude and ChatGPT subscriptions. Every conversation is a **Tree** that branches at any Reply, shown either as a whole on a canvas or one Thread at a time as a chat.

This document is the v1 spec, assembled from the decisions on the [Unimatrix Zero v1 spec](https://github.com/qodesmith/unimatrix-zero/issues/1) map. It is an index with detail: each section states what was decided and links the ticket that holds the full reasoning. The vocabulary is [`GLOSSARY.md`](../../../GLOSSARY.md); the hard-to-reverse choices are in [`docs/adr/`](../../adr/). Where this document, a ticket and an ADR disagree, the ADR wins, then the ticket's latest resolution or amendment, then this document.

**Status:** complete. The last live check, native Windows ([#58](https://github.com/qodesmith/unimatrix-zero/issues/58)), corrected ADR 0018's Codex-on-Windows line ([PR #61](https://github.com/qodesmith/unimatrix-zero/pull/61)). [ADR 0022](../../adr/0022-one-kind-of-tree-and-permission-modes.md) later replaced plain Trees, Workspace tiers, YOLO and the attachment rule; §6, §8, §9, §10 and §17 carry it.

## Sections

Each section is its own file, sized to be read alone by whoever works one implementation issue. Sections that still rest on unverified facts end with a "Verify while building" list for that issue to inherit, each item linking the open ticket that checks it.

1. [Product](./01-product.md)
2. [Scope](./02-scope.md)
3. [Conversation model](./03-conversation-model.md)
4. [Connecting a Provider](./04-connecting-a-provider.md)
5. [Canvas mode and chat mode](./05-canvas-mode-and-chat-mode.md)
6. [The Input: Prompts, attachments, Models](./06-the-input-prompts-attachments-models.md)
7. [Replies](./07-replies.md)
8. [System prompts, the Tools panel, approvals and Permission modes](./08-system-prompts-the-tools-panel-approvals-and-permission-modes.md)
9. [The Tree's files](./09-the-trees-files.md)
10. [The Sandbox](./10-the-sandbox.md)
11. [Subagents](./11-subagents.md)
12. [Sidebar, Collections and search](./12-sidebar-collections-and-search.md)
13. [Summaries](./13-summaries.md)
14. [Export, Archive and restore](./14-export-archive-and-restore.md)
15. [Disk usage](./15-disk-usage.md)
16. [Usage and limits](./16-usage-and-limits.md)
17. [Settings and Themes](./17-settings-and-themes.md)
18. [Offline, reconnect and error states](./18-offline-reconnect-and-error-states.md)
19. [Reports and Diagnostics](./19-reports-and-diagnostics.md)
20. [Distribution, updates and vendor programs](./20-distribution-updates-and-vendor-programs.md)
21. [Architecture](./21-architecture.md)
22. [Repo, build, test and release](./22-repo-build-test-and-release.md)
23. [Visual identity](./23-visual-identity.md)

## Index of decisions, ADRs, prototypes and research

**ADRs**

| ADR                                                                               | Decision                                                                                                                                         |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| [0001](../../adr/0001-app-owns-the-tree.md)                                       | The app owns the Tree; Provider sessions are disposable copies                                                                                   |
| [0002](../../adr/0002-uuidv7-ids.md)                                              | UUIDv7 ids everywhere                                                                                                                            |
| [0003](../../adr/0003-migration-foreign-key-guard.md)                             | Migrations behind a backup and a foreign-key guard                                                                                               |
| [0004](../../adr/0004-app-keeps-provider-session-data.md)                         | The app keeps its own copy of Provider session data; deleting rewinds the session                                                                |
| [0005](../../adr/0005-no-ai-library.md)                                           | No AI library                                                                                                                                    |
| [0006](../../adr/0006-unsigned-distribution.md)                                   | Unsigned distribution; the infrastructure and secrets rules                                                                                      |
| [0007](../../adr/0007-thin-shell-signed-app-bundles.md)                           | Thin shell with signed app bundles; versioning; the manifest                                                                                     |
| [0008](../../adr/0008-app-managed-vendor-programs.md)                             | App-managed vendor programs with isolated config                                                                                                 |
| [0009](../../adr/0009-themes-are-versioned-token-only-json.md)                    | Themes are versioned, token-only JSON                                                                                                            |
| [0010](../../adr/0010-linked-folder-holds-one-thread.md)                          | A linked folder holds one Thread; one hidden store per Tree; never delete on its own                                                             |
| [0011](../../adr/0011-archives-are-their-own-versioned-format.md)                 | Archives are their own versioned format                                                                                                          |
| [0012](../../adr/0012-stable-identity-separate-from-display-name.md)              | Stored identity is separate from the display name                                                                                                |
| [0013](../../adr/0013-utility-process-per-provider-main-is-the-hub.md)            | One utility process per Provider; main is the hub                                                                                                |
| [0014](../../adr/0014-electron-security-posture.md)                               | Electron security posture                                                                                                                        |
| [0015](../../adr/0015-types-derive-from-schemas-ipc-contract.md)                  | Types derive from schemas; the IPC contract is its own source of truth                                                                           |
| [0016](../../adr/0016-releases-built-and-signed-on-the-maintainers-machine.md)    | Releases are built and signed on the maintainer's machine                                                                                        |
| [0017](../../adr/0017-reports-go-through-a-stateless-relay-into-github-issues.md) | Reports go through a stateless relay into GitHub Issues                                                                                          |
| [0018](../../adr/0018-commands-run-inside-the-vendor-sandbox.md)                  | Commands run inside the vendor Sandbox; amended by 0022: in every mode but Full access                                                           |
| [0019](../../adr/0019-canvas-is-a-display-for-the-tree.md)                        | Canvas mode is a display for the Tree, rendered with React Flow; chat mode is a slideout                                                         |
| [0020](../../adr/0020-renderer-ui-is-shadcn-on-base-ui.md)                        | Renderer UI is shadcn on Base UI                                                                                                                 |
| [0021](../../adr/0021-layout-is-kept-apart-from-settings.md)                      | Layout is kept apart from Settings                                                                                                               |
| [0022](../../adr/0022-one-kind-of-tree-and-permission-modes.md)                   | One kind of Tree under a Permission mode, Full access by default; attachments reach the AI by path; amended by 0023: a Tree may use its own mode |
| [0023](../../adr/0023-three-kinds-of-setting-and-a-trees-own-permission-mode.md)  | Three kinds of Setting, and a Tree may use its own Permission mode                                                                               |

Decisions deliberately left without an ADR, because they sit behind one function or are cheap to reverse: the replay mechanism (#10), Summaries (#28), disk usage (#29), the subscription-terms posture (#21).

**Prototypes** (each on its `prototype/<name>` branch with a `LIKES.md` verdict): canvas-mode-ux (#14, also answers #15), onboarding-sign-in (#16), workspace-file-tree (#26), export-archive-summary (#30), tree-sidebar (#34), usage-display (#36), error-states (#40), visual-identity (#42), search-palette (#44).

**Research** (each on its `research/<name>` branch under `docs/research/`): subscription-session-capabilities ([#2](https://github.com/qodesmith/unimatrix-zero/issues/2)), t3code-conversation-storage ([#3](https://github.com/qodesmith/unimatrix-zero/issues/3)), hidden-sign-in ([#4](https://github.com/qodesmith/unimatrix-zero/issues/4)), unsigned-distribution ([#5](https://github.com/qodesmith/unimatrix-zero/issues/5)), ai-library-landscape ([#6](https://github.com/qodesmith/unimatrix-zero/issues/6)), cross-provider-continuation ([#7](https://github.com/qodesmith/unimatrix-zero/issues/7)), sqlite-in-electron ([#8](https://github.com/qodesmith/unimatrix-zero/issues/8)), stop-reply-upstream ([#23](https://github.com/qodesmith/unimatrix-zero/issues/23)), workspaces-mechanics ([#25](https://github.com/qodesmith/unimatrix-zero/issues/25)), provider-session-backup ([#11](https://github.com/qodesmith/unimatrix-zero/issues/11)), subagents ([#31](https://github.com/qodesmith/unimatrix-zero/issues/31)), usage-data ([#35](https://github.com/qodesmith/unimatrix-zero/issues/35)), provider-sdk-options ([#37](https://github.com/qodesmith/unimatrix-zero/issues/37)), claude-setup-token ([#40](https://github.com/qodesmith/unimatrix-zero/issues/40)), full-text-search ([#43](https://github.com/qodesmith/unimatrix-zero/issues/43)), subscription-terms ([#21](https://github.com/qodesmith/unimatrix-zero/issues/21)), vendor-sandboxing ([#49](https://github.com/qodesmith/unimatrix-zero/issues/49)), sandbox-live-tests ([#53](https://github.com/qodesmith/unimatrix-zero/issues/53)).

**Grilling tickets:** #9, #10, #11, #12, #13, #18, #19, #20, #21, #22, #24, #27, #28, #29, #32, #33, #38, #39, #41, #47, #49, #56. **Task tickets:** #55 (macOS desktop apps), #58 (Windows desktop apps).
