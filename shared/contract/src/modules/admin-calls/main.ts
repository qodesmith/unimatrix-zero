type Token =
  | {kind: 'word'; text: string}
  | {kind: 'redirect'}
  | {kind: 'end'}
  | {kind: 'stop'}

const ENDS_COMMAND = new Set([';', '&', '|', '(', ')', '\n'])
const SPACE = new Set([' ', '\t'])
const DOUBLE_QUOTED_ESCAPES = new Set(['$', '`', '"', '\\', '\n'])

/** Words that may come before a command and leave it a command. */
const LEADS = new Set(['{', '!'])

function breaksWord(char: string) {
  return (
    SPACE.has(char) || ENDS_COMMAND.has(char) || char === '<' || char === '>'
  )
}

/** The end of a quote that opens at `at`, or -1 if it never closes. */
function quoteEnd(command: string, at: number) {
  if (command[at] === "'") return command.indexOf("'", at + 1)

  for (let index = at + 1; index < command.length; index++) {
    if (command[index] === '\\') index++
    else if (command[index] === '"') return index
  }

  return -1
}

function unquotedDouble(text: string) {
  let out = ''

  for (let index = 0; index < text.length; index++) {
    const next = text[index + 1]

    if (text[index] === '\\' && next !== undefined) {
      if (next !== '\n') {
        out += DOUBLE_QUOTED_ESCAPES.has(next) ? next : `\\${next}`
      }

      index++
    } else {
      out += text[index] ?? ''
    }
  }

  return out
}

/** One word from `at`, or null where a quote never closes. */
function readWord(command: string, at: number) {
  let text = ''
  let index = at

  while (index < command.length && !breaksWord(command[index] ?? '')) {
    const char = command[index] ?? ''

    if (char === "'" || char === '"') {
      const end = quoteEnd(command, index)

      if (end === -1) return null

      const inside = command.slice(index + 1, end)
      text += char === "'" ? inside : unquotedDouble(inside)
      index = end + 1
    } else if (char === '\\') {
      if (command[index + 1] !== '\n') text += command[index + 1] ?? ''
      index += 2
    } else {
      text += char
      index++
    }
  }

  return {text, next: index, raw: command.slice(at, index)}
}

/** `>`, `>>`, `>&`, `<`, `<&` or `<>` from `at`. `<<` is a here-document. */
function readRedirect(command: string, at: number) {
  if (command.startsWith('<<', at)) return {heredoc: true, next: at}

  const follow = command[at + 1]
  const long = follow === '>' || follow === '&' || follow === '|'

  return {heredoc: false, next: at + (long ? 2 : 1)}
}

/**
 * Past a space, a comment or a line that goes on, or undefined at anything
 * else.
 */
function skipped(command: string, at: number) {
  const char = command[at] ?? ''

  if (SPACE.has(char)) return at + 1

  if (char === '\\' && command[at + 1] === '\n') return at + 2

  if (char !== '#') return undefined

  const newline = command.indexOf('\n', at)

  return newline === -1 ? command.length : newline
}

/** A word, left out when it is the file descriptor of a redirect, as in `2>`. */
function wordToken(command: string, at: number, tokens: Token[]) {
  const word = readWord(command, at)

  if (!word) return null

  const isFd = /^\d+$/u.test(word.raw) && /[<>]/u.test(command[word.next] ?? '')

  if (!isFd) tokens.push({kind: 'word', text: word.text})

  return word.next
}

function nextToken(
  command: string,
  at: number,
  tokens: Token[]
): number | null {
  const past = skipped(command, at)

  if (past !== undefined) return past

  const char = command[at] ?? ''

  if (ENDS_COMMAND.has(char)) {
    tokens.push({kind: 'end'})

    return at + 1
  }

  if (char !== '<' && char !== '>') return wordToken(command, at, tokens)

  const redirect = readRedirect(command, at)

  tokens.push(redirect.heredoc ? {kind: 'stop'} : {kind: 'redirect'})

  return redirect.heredoc ? null : redirect.next
}

function tokensOf(command: string) {
  const tokens: Token[] = []
  let at: number | null = 0

  while (at !== null && at < command.length) {
    at = nextToken(command, at, tokens)
  }

  if (at === null && tokens.at(-1)?.kind !== 'stop') tokens.push({kind: 'stop'})

  return tokens
}

/** The words of each command, a redirect's target left out. */
function commandsOf(tokens: Token[]) {
  const commands: string[][] = []
  let words: string[] = []
  let skipNext = false

  for (const token of tokens) {
    if (token.kind === 'stop') return commands

    if (token.kind === 'end') {
      commands.push(words)
      words = []
    } else if (token.kind === 'redirect') {
      skipNext = true
    } else if (skipNext) {
      skipNext = false
    } else {
      words.push(token.text)
    }
  }

  commands.push(words)

  return commands
}

/**
 * The arguments of each `uz-admin` call that starts a command in `command`,
 * split into words the way `sh` splits them. Anything this can't read for sure
 * (a quote left open, a here-document) holds no call past that point, so a
 * misread only ever costs an Admin card.
 */
export function adminCalls(command: string): string[][] {
  return commandsOf(tokensOf(command)).flatMap(words => {
    const start = words.findIndex(word => !LEADS.has(word))

    return start !== -1 && words[start] === 'uz-admin'
      ? [words.slice(start + 1)]
      : []
  })
}
