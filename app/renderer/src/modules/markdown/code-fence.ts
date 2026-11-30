import {isCodeLanguage} from './plugins'

function fenceFor(text: string) {
  const runs = text.match(/`+/gu) ?? []
  const longest = Math.max(0, ...runs.map(run => run.length))

  return '`'.repeat(Math.max(3, longest + 1))
}

/** `null` for a language the code plugin can't highlight. */
export function codeFence(language: string, text: string): string | null {
  if (!isCodeLanguage(language)) return null

  const fence = fenceFor(text)

  return `${fence}${language}\n${text}\n${fence}`
}
