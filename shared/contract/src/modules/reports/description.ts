import {z} from 'zod'

export const DESCRIPTION_MAX_LENGTH = 2000

// oxlint-disable-next-line no-control-regex -- control characters are what it removes
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g

// oxlint-disable-next-line no-control-regex -- a line break and a tab are the control characters a description keeps
const NOT_KEPT = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/

/** What the user wrote, with line breaks and tabs the only control characters. */
export const DescriptionSchema = z
  .string()
  .min(1)
  .max(DESCRIPTION_MAX_LENGTH)
  .refine(text => !NOT_KEPT.test(text), {
    message: 'A description holds no control characters.',
  })

/**
 * The description a Report carries, or null when the user wrote nothing:
 * line breaks made `\n`, control characters dropped, the ends trimmed.
 */
export function cleanDescription(text: string): string | null {
  const cleaned = text
    .replaceAll(/\r\n?/g, '\n')
    .replaceAll(CONTROL, '')
    .trim()
    .slice(0, DESCRIPTION_MAX_LENGTH)
    .trim()

  return cleaned === '' ? null : cleaned
}

/**
 * A fenced block whose fence is one backtick longer than the longest run of
 * backticks inside, so nothing in `text` can close it early.
 */
export function fenced(text: string, info: string): string {
  const longest = Math.max(
    0,
    ...[...text.matchAll(/`+/g)].map(([run]) => run.length)
  )

  const fence = '`'.repeat(Math.max(3, longest + 1))

  return `${fence}${info}\n${text}\n${fence}`
}
