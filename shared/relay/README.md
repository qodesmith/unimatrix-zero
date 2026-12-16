# Report relay

The Cloudflare Worker that files a Report as a GitHub issue ([ADR 0017](../../docs/adr/0017-reports-go-through-a-stateless-relay-into-github-issues.md)). It checks the Report with the contract's schema, files or tallies it through a GitHub App that has `issues:write` on this repo only, and keeps nothing.

The app works without it: until the manifest's `reports` field names the relay, every Report takes the fallback (Copy, or a pre-filled GitHub issue).

## First-time setup

Do these once, in order, from the maintainer's machine. Never from CI. Every command runs in `shared/relay`.

### 1. Sign in to Cloudflare

Make a free Cloudflare account if there isn't one, then:

```sh
bunx wrangler login
```

Or set `CLOUDFLARE_API_TOKEN` from the token kept in Bitwarden.

### 2. Make the GitHub App

On GitHub, go to Settings → Developer settings → GitHub Apps → New GitHub App:

- **Homepage URL:** the repo's URL.
- **Webhook:** turn off **Active**. The relay never listens to GitHub.
- **Repository permissions:** **Issues: Read and write**. Leave everything else at No access; Metadata stays read-only, as GitHub requires.
- **Where can this GitHub App be installed?** Only on this account.

Once it's created, note its **Client ID** from the App's page. Then click **Generate a private key**, which downloads a `.pem` file.

### 3. Install the App on this repo only

From the App's page, choose **Install App**, pick the account, choose **Only select repositories**, and pick `unimatrix-zero`. The page you land on ends in `/installations/<number>`: that number is the installation id.

### 4. Make the labels it applies

The relay labels every issue `needs-triage`, and a Report with no error `no-error` too. Make any that are missing:

```sh
gh label create no-error --description "A Report with no error: only its description says what went wrong"
```

### 5. Check `wrangler.jsonc`

- `GITHUB_REPO` is the repo issues go to.
- `MANIFEST_URL` must be where the app's manifest is published, as plain JSON. The relay reads its `fixed` list to decide when a match is a regression. If the URL is wrong, every match on a fixed issue is tallied there and no regression issue opens.

### 6. Deploy

```sh
bunx wrangler deploy
```

The first deploy creates the Worker and prints its address, `https://unimatrix-zero-relay.<subdomain>.workers.dev`. It can't reach GitHub yet, but nothing sends to it until step 9.

### 7. Set the secrets

GitHub hands out the key as PKCS#1 (`BEGIN RSA PRIVATE KEY`), which WebCrypto can't import. Convert it, then set all three secrets:

```sh
openssl pkcs8 -topk8 -inform PEM -outform PEM -nocrypt -in app.private-key.pem -out app.pkcs8.pem
bunx wrangler secret put GITHUB_APP_PRIVATE_KEY < app.pkcs8.pem
bunx wrangler secret put GITHUB_APP_ID           # the Client ID from step 2
bunx wrangler secret put GITHUB_INSTALLATION_ID  # the number from step 3
```

Save the converted key in Bitwarden, then delete both `.pem` files. The key and the Cloudflare token live only in Bitwarden, never in a file in the repo.

### 8. Check it

- In the Cloudflare dashboard, open the Worker's Settings → Observability and confirm logs and traces are off. `wrangler.jsonc` turns them off, but Cloudflare's docs don't promise that config alone does.
- Send it something that isn't a Report. It should answer `400` without touching GitHub:

  ```sh
  curl -i -X POST https://unimatrix-zero-relay.<subdomain>.workers.dev -d '{}'
  ```

### 9. Turn it on

Add the `reports` field to the app's manifest:

```json
"reports": {
  "relay": "https://unimatrix-zero-relay.<subdomain>.workers.dev",
  "repo": "qodesmith/unimatrix-zero",
  "issuesOpen": true
}
```

`issuesOpen` is false while the repo is private, so "Sent as #123" never links to a page the user can't open. Removing the field turns the relay off again: that's the kill switch.

Today the app reads the manifest bundled with it, `app/main/src/modules/vendor-programs/dev-manifest.json`, so turning the relay on or off takes a release until the app reads the published manifest.

To check the whole path, run `bun run dev` with the field set, choose **Report a problem…** in Settings → Updates & About, pick **Something else**, write "Relay test" and click **Send**. The dialog should say "Sent as #N". Close that issue afterward.

## Later deploys

After changing the Worker's code or `wrangler.jsonc`:

```sh
bunx wrangler deploy
```

Secrets stay set between deploys. Pointing the relay at another repo is a change to `GITHUB_REPO` plus the manifest's `reports` entry, never a bundle release.

## Answers

- `201 {"issue": N}`: filed as a new issue, a regression of a fixed one included.
- `200 {"issue": N}`: tallied on the issue that already has the Report's fingerprint.
- `400`: not a Report. `405`: not a POST. `429`: over the per-address limit. `502`: GitHub refused.
