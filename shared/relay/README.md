# Report relay

The Cloudflare Worker that files a Report as a GitHub issue ([ADR 0017](../../docs/adr/0017-reports-go-through-a-stateless-relay-into-github-issues.md)). It checks the Report with the contract's schema, files or tallies it through a GitHub App that has `issues:write` on this repo only, and keeps nothing.

The app works without it: until the manifest's `reports` field names the relay, every Report takes the fallback: it stays in the dialog to copy.

## First-time setup

Do these once, in order, from the maintainer's machine. Never from CI. Every command runs in `shared/relay`.

Wrangler, Cloudflare's command-line tool, is pinned in `deploy/`, a package outside the workspace, so the repo's `bun install` and CI never fetch it. The scripts install that pinned copy and run it. Don't use `bunx wrangler`: it runs whatever version it fetches.

The scripts read the two secrets from Bitwarden with its CLI, `bw`, so no secret is exported, pasted into a command or written to disk. Install it (`bun add -g @bitwarden/cli`) and run `bw login` once. When the vault is locked, a script asks for your master password itself. Both items are Secure Notes, holding their secret in the notes, with exactly these names:

| Bitwarden item                                | Holds                                           |
| --------------------------------------------- | ----------------------------------------------- |
| `Unimatrix Zero relay deploy API token`       | The token from step 1                           |
| `Unimatrix Zero relay GitHub App private key` | The whole `.pem` from step 2, as GitHub gave it |

A `CLOUDFLARE_API_TOKEN` set in your shell is used instead of the Bitwarden item.

### 1. Make a Cloudflare API token

Make a free Cloudflare account if there isn't one. Then, in the dashboard:

1. Open your user settings and choose **API credentials → API tokens**. Not **API keys**: the Global API key there holds every permission on the account.
2. Click **Create token**. Name it, for example "Unimatrix Zero relay deploy", and pick **Edit Cloudflare Workers** under **Policies**. It becomes three policies: Zone, Account and User.
3. Delete the **Zone policy**. It grants Workers Routes Write on one of your domains, and the relay uses none: it answers only on its `workers.dev` address.
4. Edit the **Account policy** and choose your own account, not **All accounts**.
5. Leave the expiration and the IP filter as they are, click **Continue to summary**, then **Create token**. Cloudflare shows the token once.

This is a token for your user, not an Account API token: the template's user-level permissions only fit a user token, and it's the kind Wrangler's docs use.

Save the token in the notes of a Bitwarden **Secure Note** named exactly `Unimatrix Zero relay deploy API token`.

Your Account ID is the long hex string in the dashboard's address once you're in your account: `dash.cloudflare.com/<account id>/home`. It isn't secret: set it as `account_id` in `wrangler.jsonc`.

### 2. Make the GitHub App

On GitHub, go to Settings → Developer settings → GitHub Apps → **New GitHub App**. GitHub may ask you to confirm access first.

- **GitHub App name:** any name not taken on GitHub, such as "Unimatrix Zero Reports". Issues it files show this name as their author.
- **Homepage URL:** the repo's URL.
- **Webhook:** turn off **Active**. The relay never listens to GitHub.
- **Repository permissions:** **Issues: Read and write**. Leave everything else at No access; Metadata stays read-only, as GitHub requires.
- **Where can this GitHub App be installed?** Only on this account.

Click **Create GitHub App**. Its page shows a **Client ID**. It isn't secret: set it as `GITHUB_APP_ID` in `wrangler.jsonc`'s `vars`.

GitHub won't install the App until it has a private key. Open **Credentials → Key pairs** in the App's sidebar and click **New key**. Your browser downloads a `.pem` file. Move it into Bitwarden, then off your disk:

1. Copy it: `pbcopy < ~/Downloads/<app-name>.<date>.private-key.pem`.
2. In Bitwarden, make a **Secure Note** named exactly `Unimatrix Zero relay GitHub App private key` and paste into its notes. It runs from `-----BEGIN RSA PRIVATE KEY-----` to `-----END RSA PRIVATE KEY-----`. No conversion: the scripts convert it in memory when they set it.
3. Delete the file and clear the clipboard: `rm ~/Downloads/<app-name>.<date>.private-key.pem && pbcopy < /dev/null`.

Bitwarden then holds the only copy: GitHub keeps only a fingerprint. If it's lost, make a new key and follow [Replacing the GitHub App's key](#replacing-the-github-apps-key).

### 3. Install the App on this repo only

In the App's sidebar, choose **Install App**, then **Install** beside your account. The page defaults to **All repositories**: choose **Only select repositories** instead, pick `unimatrix-zero`, and click **Install**. The page you land on ends in `/installations/<number>`: that number is the installation id. Set it as `GITHUB_INSTALLATION_ID` in `wrangler.jsonc`'s `vars`.

### 4. Make the labels it applies

The relay labels every issue `needs-triage`, and a Report with no error `no-error` too. Make any that are missing:

```sh
gh label create no-error --description "A Report with no error: only its description says what went wrong"
```

### 5. Check `wrangler.jsonc`

- `account_id`, `GITHUB_APP_ID` and `GITHUB_INSTALLATION_ID` hold the values from steps 1 to 3.
- `GITHUB_REPO` is the repo issues go to.
- `MANIFEST_URL` must be where the app's manifest is published, as plain JSON. The relay reads its `fixed` list to decide when a match is a regression. If the URL is wrong, every match on a fixed issue is tallied there and no regression issue opens. It points at `https://unimatrixzero.dev/manifest.json`, which answers 404 until the site and its first release exist ([#110](https://github.com/qodesmith/unimatrix-zero/issues/110)); until then nothing has been fixed, so nothing is lost.

### 6. Deploy

Check out `main` with no changes to tracked files, then:

```sh
git pull
bun run deploy
```

Once the tests and the pin check pass, it asks for your Bitwarden master password, once.

The first deploy creates the Worker, prints its address, `https://unimatrix-zero-relay.<subdomain>.workers.dev`, and sets the GitHub App's key from Bitwarden, since the Worker doesn't hold it yet. What `bun run deploy` checks is under [Deploying](#deploying).

If your Cloudflare account has never had a Worker, Wrangler may first ask you to pick a `workers.dev` subdomain in the dashboard under **Workers & Pages**. A brand-new address can take a minute or two to answer: the check right after deploying waits up to two minutes for it.

### 7. Turn it on

Add the `reports` field to the app's manifest:

```json
"reports": {
  "relay": "https://unimatrix-zero-relay.<subdomain>.workers.dev",
  "repo": "qodesmith/unimatrix-zero",
  "issuesOpen": true
}
```

`issuesOpen` is false while the repo is private, so "Sent as #123" never links to a page the user can't open. Removing the field turns the relay off again: that's the kill switch.

An installed app reads `reports` from the newest signed manifest its loader has checked, so the field on the project site turns the relay on or off with no release: the app fetches the manifest when it checks for updates, and follows it from its next launch. A dev run reads `app/main/src/modules/vendor-programs/dev-manifest.json`.

To check the whole path, run `bun run dev` with the field set, choose **Report a problem…** in Settings → Updates & About, pick **Something else**, write "Relay test" and click **Send**. The dialog should say "Sent as #N". Close that issue afterward.

## Deploying

After the relay's code or `wrangler.jsonc` changes on `main`, check out `main`, run `git pull`, then `bun run deploy`. It stops, saying why, unless:

1. The checkout is `origin/main` with no changes to tracked files, so only merged code ships. Untracked files, such as a scratch file, don't stop it.
2. The relay's tests pass.
3. Wrangler's pin is current (below).
4. The Cloudflare token comes out of Bitwarden, or your shell.

Then it deploys and checks the live Worker:

- A GET gets `405` and an empty POST gets `400`. Neither reaches GitHub. While either request gets 404 or no answer, it waits up to two minutes.
- Cloudflare's API reports Logpush, observability, Workers Logs, traces and Tail Workers all off. Invocation logs count only while observability or Workers Logs is on: Cloudflare reports them on even when both are off, and they keep nothing then. New Workers turn logs on by default, and those logs keep client addresses (ADR 0017).

Last, it sets the GitHub App's key from Bitwarden if the Worker doesn't hold it. A key already set stays.

## Replacing the GitHub App's key

After making a new key on GitHub (**Credentials → Key pairs → New key**), put it in the Bitwarden item's notes in place of the old one, then:

```sh
bun run set-key
```

Once the relay files a Report with it, delete the old key on GitHub.

Pointing the relay at another repo is a change to `GITHUB_REPO` plus the manifest's `reports` entry. That takes no release once the app reads the published manifest.

## Keeping Wrangler current

Dependabot watches `deploy/` and opens a PR for each new Wrangler release once it's old enough: 3 days for a patch, 7 for a minor, 14 for a major. That cooldown waits out a bad release before the machine holding the GitHub App's key runs it. Merge those PRs like any other.

`bun run deploy` stops while one of those PRs is open, and asks you to merge it first. It also stops when the pin has sat behind a newer release for over 60 days, since that means Dependabot has stopped proposing them.

## Answers

- `201 {"issue": N}`: filed as a new issue, a regression of a fixed one included.
- `200 {"issue": N}`: tallied on the issue that already has the Report's fingerprint.
- `400`: not a Report. `405`: not a POST. `429`: over the per-address limit. `502`: GitHub refused.
