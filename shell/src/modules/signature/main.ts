import type {KeyObject} from 'node:crypto'

import {createPrivateKey, createPublicKey, sign, verify} from 'node:crypto'
import {z} from 'zod'

const JsonSchema = z.json()

type Json = z.infer<typeof JsonSchema>

const FieldsSchema = z.record(z.string(), JsonSchema)

/**
 * A manifest's fields: anything JSON, so an older shell checks a newer
 * manifest.
 */
export type ManifestFields = z.infer<typeof FieldsSchema>

/**
 * Sorted keys and no spaces, so the manifest's bytes on the site may be laid
 * out any way and still check.
 */
function canonicalJson(fields: ManifestFields) {
  return JSON.stringify(fields, (_key, value: Json) =>
    value instanceof Object && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1))
        )
      : value
  )
}

/** A base64 SPKI key, as the shell embeds it. */
export function publicKeyOf(base64: string): KeyObject {
  return createPublicKey({
    key: Buffer.from(base64, 'base64'),
    format: 'der',
    type: 'spki',
  })
}

/** For the release script and test builds; the shell itself never signs. */
export function signBytes(bytes: Uint8Array, privateKeyPem: string) {
  return sign(null, bytes, createPrivateKey(privateKeyPem)).toString('base64')
}

export function verifyBytes(
  bytes: Uint8Array,
  signature: string,
  key: KeyObject
) {
  try {
    return verify(null, bytes, key, Buffer.from(signature, 'base64'))
  } catch {
    return false
  }
}

/** The manifest file: its fields, and `signature` over the rest. */
export function signManifest(fields: ManifestFields, privateKeyPem: string) {
  const signature = signBytes(Buffer.from(canonicalJson(fields)), privateKeyPem)

  return `${JSON.stringify({...fields, signature}, null, 2)}\n`
}

/** The manifest's fields without `signature`, or null when it doesn't check. */
export function verifiedManifest(
  text: string,
  key: KeyObject
): ManifestFields | null {
  let parsed: ManifestFields

  try {
    parsed = FieldsSchema.parse(JSON.parse(text))
  } catch {
    return null
  }

  const {signature, ...fields} = parsed
  const checked = z.string().safeParse(signature)

  return checked.success &&
    verifyBytes(Buffer.from(canonicalJson(fields)), checked.data, key)
    ? fields
    : null
}

export {RELEASE_PUBLIC_KEY, TEST_PUBLIC_KEY} from './keys'
