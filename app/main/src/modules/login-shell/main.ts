import {execFile} from 'node:child_process'

export type Environment = Record<string, string>

const MARK = '__UZ_LOGIN_ENV__'

function definedOnly(base: NodeJS.ProcessEnv): Environment {
  return Object.fromEntries(
    Object.entries(base).filter(
      (entry): entry is [string, string] => entry[1] !== undefined
    )
  )
}

/** `env -0` ends each variable with a NUL, which no value can hold. */
function parseEnv(text: string) {
  return Object.fromEntries(
    text
      .split('\0')
      .filter(entry => entry.includes('='))
      .map(entry => {
        const at = entry.indexOf('=')

        return [entry.slice(0, at), entry.slice(at + 1)]
      })
  )
}

/**
 * The marks skip what a profile prints before `env`, and what a logout file
 * or exit trap prints after it. Windows runs no login shell.
 */
export async function readLoginEnvironment(
  base: NodeJS.ProcessEnv,
  platform: NodeJS.Platform
): Promise<Environment> {
  const own = definedOnly(base)

  if (platform === 'win32') return own

  const shell = base.SHELL ?? '/bin/sh'

  return new Promise(resolve => {
    execFile(
      shell,
      ['-l', '-c', `echo ${MARK}; env -0; echo; echo ${MARK}`],
      {env: base, timeout: 10_000},
      (error, stdout) => {
        const parts = stdout.split(`${MARK}\n`)
        const block = parts.length >= 3 ? parts.at(-2) : undefined

        resolve(error || block === undefined ? own : parseEnv(block))
      }
    )
  })
}

/** Windows names its variables in any case, such as `Path`. */
export function readVariable(env: Environment, name: string): string | null {
  const key =
    name in env
      ? name
      : Object.keys(env).find(each => each.toUpperCase() === name)

  const value = key === undefined ? undefined : env[key]

  return value === undefined || value === '' ? null : value
}
