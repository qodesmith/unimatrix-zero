/**
 * Replaces the relay's GitHub App key with the one in Bitwarden, for after
 * rotating it on GitHub. `bun run deploy` sets it only when it's missing.
 * Run it as `bun run set-key` in `shared/relay`.
 */
import {cloudflare, putKey} from './relay-cloudflare.ts'
import {deployFolder, run, step} from './relay-run.ts'

step('Installing the pinned Wrangler')

await run(['bun', 'install', '--frozen-lockfile'], {cwd: deployFolder})

step('Replacing the GitHub App’s key from Bitwarden')

await putKey(await cloudflare())

console.log('\nThe relay signs in to GitHub with the new key.')
