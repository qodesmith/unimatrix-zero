/** For after a rotation: `bun run deploy` sets the key only when it's missing. */
import {cloudflare, putKey} from './relay-cloudflare.ts'
import {deployFolder, run, step} from './relay-run.ts'

step('Installing the pinned Wrangler')

await run(['bun', 'install', '--frozen-lockfile'], {cwd: deployFolder})

step('Replacing the GitHub App’s key from Bitwarden')

await putKey(await cloudflare())

console.log('\nThe relay signs in to GitHub with the new key.')
