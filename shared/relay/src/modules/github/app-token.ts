/** GitHub takes a JWT that ends no more than 10 minutes after it starts. */
const JWT_LIFETIME_SECONDS = 9 * 60

/** Started a minute back, in case GitHub's clock is behind ours. */
const CLOCK_DRIFT_SECONDS = 60

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

function encodedJson(value: Record<string, string | number>): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)))
}

async function privateKeyOf(pem: string): Promise<CryptoKey> {
  const base64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replaceAll(/\s/g, '')

  const der = Uint8Array.from(atob(base64), char => char.codePointAt(0) ?? 0)

  return crypto.subtle.importKey(
    'pkcs8',
    der,
    {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'},
    false,
    ['sign']
  )
}

/**
 * The GitHub App's JWT, signed RS256 with its PKCS#8 private key, that
 * GitHub exchanges for an installation token.
 */
export async function appJwt(
  issuer: string,
  privatePem: string,
  nowMs: number
): Promise<string> {
  const now = Math.floor(nowMs / 1000)

  const unsigned = `${encodedJson({alg: 'RS256', typ: 'JWT'})}.${encodedJson({
    iat: now - CLOCK_DRIFT_SECONDS,
    exp: now - CLOCK_DRIFT_SECONDS + JWT_LIFETIME_SECONDS,
    iss: issuer,
  })}`

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    await privateKeyOf(privatePem),
    new TextEncoder().encode(unsigned)
  )

  return `${unsigned}.${base64Url(new Uint8Array(signature))}`
}
