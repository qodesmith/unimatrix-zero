/** The maintainer's own sign-in, never an API key from their shell. */
export function claudeEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith('ANTHROPIC_') && name !== 'CLAUDECODE'
    )
  )
}
