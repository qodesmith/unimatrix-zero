import {createPublicKey, generateKeyPairSync} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {fromBitwarden, toBitwarden} from './relay-bitwarden.ts'
import {stop} from './relay-run.ts'

/**
 * Makes the release signing key once (ADR 0007, ADR 0016): the private key
 * goes straight into Bitwarden, and only the public key is written, into the
 * shell's source.
 */
const ITEM = 'Unimatrix Zero release signing key'

const KEYS_FILE = path.resolve(
  import.meta.dirname,
  '../shell/src/modules/signature/keys.ts'
)

const PLACEHOLDER = "RELEASE_PUBLIC_KEY = ''"

const source = fs.readFileSync(KEYS_FILE, 'utf8')

if (!source.includes(PLACEHOLDER)) {
  stop([
    `The shell already trusts a release key (${path.relative(process.cwd(), KEYS_FILE)}).`,
    'A new one means every user reinstalls once; nothing was changed.',
  ])
}

const {publicKey, privateKey} = generateKeyPairSync('ed25519')

function base64Of(key: ReturnType<typeof createPublicKey>) {
  return key.export({type: 'spki', format: 'der'}).toString('base64')
}

await toBitwarden(
  ITEM,
  privateKey.export({type: 'pkcs8', format: 'pem'}).toString()
)

// Read back, so the public key is written only once Bitwarden holds its pair.
if (
  base64Of(createPublicKey(await fromBitwarden(ITEM))) !== base64Of(publicKey)
) {
  stop([
    `Bitwarden's "${ITEM}" doesn't hold the key just made. Delete it and run this again.`,
  ])
}

fs.writeFileSync(
  KEYS_FILE,
  source.replace(
    PLACEHOLDER,
    `RELEASE_PUBLIC_KEY =\n  '${base64Of(publicKey)}'`
  )
)

console.log(
  [
    `Saved the private key in Bitwarden as "${ITEM}".`,
    `Wrote the public key to ${path.relative(process.cwd(), KEYS_FILE)}.`,
  ].join('\n')
)
