# Report relay

The Cloudflare Worker that files a Report as a GitHub issue ([ADR 0017](../../docs/adr/0017-reports-go-through-a-stateless-relay-into-github-issues.md)). It checks the Report with the contract's schema, files or tallies it through a GitHub App that has `issues:write` on this repo only, and keeps nothing.

## Deploy

Deploy from the maintainer's machine, never from CI:

```sh
cd shared/relay
bunx wrangler deploy
```

The GitHub App's private key and the Cloudflare API token live in Bitwarden, never in a file in the repo.

## Secrets

Set each once with `bunx wrangler secret put <NAME>`, run in `shared/relay`:

- `GITHUB_APP_ID`: the App's client id (or its App id).
- `GITHUB_INSTALLATION_ID`: the App's installation on the repo.
- `GITHUB_APP_PRIVATE_KEY`: the App's private key as PKCS#8 PEM.

GitHub hands out the key as PKCS#1 (`BEGIN RSA PRIVATE KEY`), which WebCrypto can't import. Convert it first:

```sh
openssl pkcs8 -topk8 -inform PEM -outform PEM -nocrypt -in app.private-key.pem -out app.pkcs8.pem
bunx wrangler secret put GITHUB_APP_PRIVATE_KEY < app.pkcs8.pem
```

Delete both `.pem` files once the secret is set; the copy to keep is the one in Bitwarden.

`GITHUB_REPO` and `MANIFEST_URL` are plain vars in `wrangler.jsonc`. Pointing the relay at another repo is a change there plus the manifest's `reports` entry, never a bundle release.

## Answers

- `201 {"issue": N}`: filed as a new issue, a regression of a fixed one included.
- `200 {"issue": N}`: tallied on the issue that already has the Report's fingerprint.
- `400`: not a Report. `405`: not a POST. `429`: over the per-address limit. `502`: GitHub refused.
