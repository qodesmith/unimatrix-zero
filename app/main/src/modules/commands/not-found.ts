export class NotFoundError extends Error {
  override name = 'NotFoundError'
}

export function found<T>(value: T | null): T {
  if (value === null) throw new NotFoundError('That Tree no longer exists.')

  return value
}
