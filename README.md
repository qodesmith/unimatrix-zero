# Unimatrix Zero

A canvas where one collective conversation splits into individual threads.

**[Download it for Mac, Windows or Linux](https://unimatrixzero.dev)**. The page also shows how to open it the first time, and what to do when [Windows won’t open it](https://unimatrixzero.dev/#windows-wont-open-it).

## Working on it

Needs [Bun](https://bun.sh) at the version in `.bun-version` and Node at the version in `.node-version` (the Node that the pinned Electron ships). Building the Windows `git.exe` (`bun run build:git-exe` in `shell/`, ADR 0028) or `uz-admin.exe` (`bun run build:admin-exe`, ADR 0029) also needs [Go](https://go.dev/dl/) at the version in `shell/git-exe/go.mod`, which `shell/admin-exe/go.mod` matches; nothing else does.

```sh
bun install          # isolated installs: a package can import only what it declares
bun run dev          # the window, served through app-dev://, rebuilding on change
bun run check        # format, lint, typecheck, knip and tests: what CI runs
```

Each worktree gets its own ports and data folder (`unimatrix-zero-dev-<hash>` under the OS app-data folder), so two checkouts run side by side and sign in separately. One of those ports is a Chrome DevTools Protocol port, printed at startup, so an agent can attach to the window and inspect it. `bun run dev --fake` connects every Provider through the fake driver and keeps its data in `unimatrix-zero-dev-<hash>-fake`. Its **Check now** in Settings → Updates & About finds a made-up update.

`UZ_CLAUDE_PROGRAM` (the `claude` file) and `UZ_CODEX_PROGRAM` (the folder that holds `bin/codex-app-server`) make the app run your own copy of a vendor program, which it neither checks nor deletes (ADR 0008).

To try a real update, `UZ_TEST_UPDATES=<origin>` points a `bun run package --test` build at a server of your own, with `/manifest.json` and `/releases/v<version>/unimatrix-zero.asar` signed with the test key.

On Ubuntu 24.04, `bun run dev` aborts with "The SUID sandbox helper binary was found, but is not configured correctly" until Electron's helper is root's. Ubuntu restricts the user namespaces Electron would use otherwise. Run this once after `bun install`, and again when the Electron version changes:

```sh
sudo chown root:root node_modules/.bun/electron@*/node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/.bun/electron@*/node_modules/electron/dist/chrome-sandbox
```

## Layout

A Bun-workspaces monorepo, one private package per process plus the contract:

```text
shell/              the installed app: a loader that checks and runs a signed app bundle from userData (ADR 0007), and its packaging
shell/git-exe/      the Windows `git.exe` that runs the app's own `git`, in Go (ADR 0028)
shell/admin-exe/    the Windows `uz-admin.exe` that runs a command with admin rights once the user allows it, in Go (ADR 0029)
site/               unimatrixzero.dev: the download page, `install.sh`, `install.ps1` and the Themes gallery
app/main/           the hub: SQLite, Provider hosts, the window and the hidden extraction window
app/preload/        two self-contained CJS files: window.uz = { send, subscribe, registerDroppedFile }, and the extraction window's port
app/renderer/       React, Tailwind and shadcn, styled only by Theme tokens
app/extractor/      the extraction window's page: office files and PDFs to text, PDF pages to JPEGs
app/provider-host/  one utility process per Provider: claude and chatgpt entries
shared/contract/    Zod schemas for commands and events; every type derives from them. Also `machine()`, the state machine helper every process shares
shared/relay/       the Cloudflare Worker that files Reports as GitHub issues, validating them with the contract's schema (ADR 0017)
shared/app-bundle/  checks, finds and downloads signed app bundles and their manifest (ADR 0007); the shell, main and the release script share it
shared/vendor-program/  downloads a manifest build, checks it and unpacks it, and holds the settings that keep the app's `git` from asking for a login; main and the Provider hosts share it
tooling/            the shared Vite build helper and the repo's own lint rules
scripts/            dev loop, test runner, runtime pinning
```

Main's SQLite schema lives in `app/main/src/modules/database/schema.ts`, with the tables for Skill folders, Plugins and MCP servers beside it in `tools-schema.ts`. After changing it, run `bun run --filter @uz/main db:generate` and commit the new folder under `app/main/drizzle/`; the app applies it on the next start, behind a backup and the foreign-key guard (ADR 0003).

The search index's table lives beside it in `search-schema.ts`. Drizzle can't describe the FTS5 index itself, so its migration is hand-written (`db:generate --custom`), and `database/search-index.ts` recreates the index's triggers each time the database opens, since a Drizzle migration that rebuilds `search_docs` drops them.

`tsc -b` project references keep main, the Provider hosts, the renderer and the extractor from importing each other: only `@uz/contract` is shared, plus `@uz/app-bundle` between main and the shell, and `@uz/vendor-program` between main and the Provider hosts, which both download programs and keep the app's `git` from asking for a login.

### Modules

Inside a package, code lives in deep modules: `src/modules/<name>/main.ts` is the only file another module may import, written as `#modules/<name>/main`. Everything else in the folder is private, tests sit beside their unit, and `.tsx` files live under a `ui/` folder. The `uz/module-boundaries` and `uz/tsx-under-ui` lint rules in `tooling/lint/uz/` enforce this.

The renderer's shadcn components are the exception: they sit outside `src/modules/` in `app/renderer/src/shadcn/`, with no `main.ts`, and code imports each file directly (`#shadcn/ui/button`). The folder holds every shadcn component, used or not (see `docs/code-style/styling-and-color.md`), so `knip.json` makes each file an entry: an unused component, and a package only components import, never fail `bun run knip`.

### Colors

Every color, radius and font in the UI is a Theme token (ADR 0009): the Hearth light and dark sets in `app/renderer/src/modules/theme/hearth.ts`, applied as CSS variables and mapped into Tailwind in `styles.css`. `uz/no-hardcoded-colors` fails the build on a palette class or a color literal anywhere under `app/renderer/src` except the `theme` module, which is where the token values live; `scripts/check-css-tokens.ts` does the same for CSS.

## Linting

`bun lint` reads `[lint]` in `bunfig.toml`. On top of Bun's default rules, it turns on the `correctness`, `suspicious` and `perf` categories and sets the other rules one by one, some of them type-aware. A warning fails the run. Beside Bun's built-in plugins it loads two JS plugins: `uz` (`tooling/lint/uz/`: module boundaries, `.tsx` under `ui/`, Theme-token colors, controls from shadcn on Base UI, the shadcn components we keep out, no React Server Components directives (`'use client'`, `'use server'`), and tests that assert on their own fixtures) and `anti-slop` (`tooling/lint/anti-slop/`, a copy of [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop) installed by the `install-anti-slop` skill; its `UPSTREAM.md` names the source commit). Where a `uz` rule has a test, it sits beside the rule and runs the real `bun lint` over fixtures.

A disable comment carries its reason after `--`, and one that no longer suppresses anything fails the run, if its rule is on for that file. The `lint-fixing` skill has the fixes for the rules whose obvious fix is wrong.

The rules come with Bun, so a Bun upgrade can add or change them. When you move `.bun-version`, read the release's lint changes and turn on what fits. A new default rule is on until `bunfig.toml` turns it off; `bun lint --no-script --doctor` counts the rules that are on. `bun run lint:code` runs the linter alone, and takes files and flags. The custom rules take their types and helpers from `@oxlint/plugins`. Nothing ties its pin to Bun's version: move it when a custom rule or an anti-slop update needs a newer one.

## Releases

The maintainer makes every release on their Mac (ADR 0016), from a clean checkout of a commit on `origin/main`:

```sh
bun run release:notes 1.8.2            # draft what's new in v1.8.2, to edit and merge first
bun run release 1.8.2                  # a new version of the app, v1.8.2
bun run release 1.0.0 --first-release  # the very first one, when no manifest exists
bun run release shell                  # new installers, shell-N, N being the major version in shell/package.json
bun run release --resume v1.8.2        # finish one that stopped after its tag was pushed
```

Every new version needs `release-notes/v<version>.md`, merged before the release: plain words that tell a non-developer what changed since the last one. The app's **What's new** links open them. Write the file by hand, or let `bun run release:notes` draft it from the PRs merged since the last bundle, with your own `claude`. Edit the draft and run `bun run fmt` before you merge it. The command commits nothing, and replaces a file that exists only with `--force`. The first release and a shell need no file.

The release shows the commits, the full diff since the last bundle and the notes, and builds only once you confirm them. The live tests (`scripts/release-live.ts`) then run the exact `.asar` in a test build and get a Reply from Claude and from ChatGPT. It uploads a draft, has `.github/workflows/smoke.yml` check that draft on all four targets, and only then reads the release key from Bitwarden. The manifest goes to the `gh-pages` branch last, which is when apps see the release.

- It needs `gh` and `bw` logged in. A shell also needs Go, at the version in `shell/git-exe/go.mod`, for its two Windows programs.
- The live tests have their own sign-ins, in `unimatrix-zero-live-tests` in the app-data folder, shared by every checkout; they never touch a checkout's dev data. When Claude or ChatGPT isn't connected there, the script says so and waits up to 15 minutes for you to connect it in the app window it opened. Later releases reuse the sign-ins. It asks again when one has expired, or when they were saved by a newer version than the bundle under test.
- `minShell` in `shell/package.json` is the oldest shell a bundle runs on. Raise it in the PR that starts using something only a newer shell has, and release that shell first.
- Each release's files and its bundle's source maps are kept in `unimatrix-zero-releases` in the app-data folder (`~/Library/Application Support` on a Mac). `--resume` needs them, and the source maps read a Report's stack frames. The folder also remembers which versions reached GitHub, so none is built twice: back it up.
- A release that stops before its tag is pushed deletes its draft and its local tag. After a hard kill, the next run does.

## The site

`https://unimatrixzero.dev` is the `gh-pages` branch, served by GitHub Pages. The site's source is `site/`, and the maintainer publishes it from a clean checkout of a commit on `origin/main`:

```sh
bun run publish-site
```

- It replaces every file on `gh-pages` except `manifest.json`, which only a release writes. Never deploy the site another way: without the manifest, installed apps stop finding updates and the next release stops.
- `site/public/CNAME` holds the domain. GitHub Pages drops the custom domain when that file leaves the branch.
- The download page and both install scripts read the current `shell-N` tag and hashes from `manifest.json`, so a release needs no site change.
- A Theme joins the gallery as a `.json` file in `site/src/modules/gallery/themes/`.
- To see the page with downloads, run `bun run build` in `site/`, put a `manifest.json` in `site/dist/`, and run `bun run preview`.

## Tests

Vitest runs in three projects: `node` (contract, main, hosts, shell, site, scripts, tooling, and each renderer and extractor `.test.ts` except a `.browser.test.ts`), and `renderer` and `extractor` (each in browser mode in Chromium, for a renderer `.test.tsx` and a `.browser.test.ts`). `bun run test` runs all three under Electron's own Node, and `scripts/runtime-match.test.ts` fails if the Node version differs from `electron-runtime.json`. After bumping Electron, run `bun run electron-runtime` to regenerate that file and `.node-version`. The Node and Chromium build targets in `tooling/vite.ts` read it, and `bun run lint` fails when it describes a different Electron than the installed one, or when `@types/node` is for a newer Node than Electron ships.

Before the `node` tests, Vitest downloads the `git` the manifest names for the machine into `node_modules/.cache/uz-test` (once; later runs check it), and the Snapshot tests run that build, the one the app runs (ADR 0024).

CI runs the checks on Linux and the `node` tests on Mac arm64, Mac x64, Windows x64 and Linux x64. Its "A Mac with no developer tools" job moves Xcode and the Command Line Tools out of the way and runs the `developer-folder` and `vendor-environment` tests there, with `UZ_NO_DEVELOPER_TOOLS=1` (ADR 0025). Its "Linux with no git" job runs the `git-wrapper` tests in a bare Ubuntu container, and its "Windows with no git" job runs them with Git for Windows taken off `PATH`, both with `UZ_NO_GIT=1` (ADR 0026). The Windows job first runs `go test` and the build for each Go program: `bun run build:git-exe` (ADR 0028) and `bun run build:admin-exe` (ADR 0029). The `renderer` and `extractor` tests run on Linux only, in Playwright's Chromium headless shell. Its "Packaged smoke" job runs on all four: `bun run package --test` builds the fused installer with a bundle signed with the checked-in test key (`shell/test-key/`), and `bun run smoke` installs it, waits for the bundle to be marked good and checks an older one is deleted; then `bun run package` builds a shell that trusts only the release key, and `bun run smoke --release` checks it refuses that bundle. There are no git hooks.
