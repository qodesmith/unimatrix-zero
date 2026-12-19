/** Base64 SPKI. Only a test build trusts it (ADR 0016). */
export const TEST_PUBLIC_KEY =
  'MCowBQYDK2VwAyEADb3EtMoeqqtjOapStJwY+kgeQ0cuyVNuQ/g3KbsVeB8='

/**
 * Its private key is kept only in Bitwarden (ADR 0007), where
 * `bun run release-key` put it.
 */
export const RELEASE_PUBLIC_KEY =
  'MCowBQYDK2VwAyEAmuocupAo4dqBxRRPmQSfRG5f1is7ELFx98tRxXgPn3w='
