export class GitMissingError extends Error {
  override message =
    'The Tree’s files can’t be read until the app’s git is in place.'
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- what a `catch` gives
export function errorOf(caught: unknown) {
  return caught instanceof Error ? caught : new Error(String(caught))
}

/** What the user reads when a new Working copy can't be filled. */
export function fillFailure(error: Error) {
  return error instanceof GitMissingError
    ? error
    : new Error('This Branch’s files couldn’t be set up. Retry to try again.')
}
