import type {Environment} from '#modules/login-shell/main'
import type {McpTransport} from '@uz/contract/mcp-servers'

import {readVariable} from '#modules/login-shell/main'
import fs from 'node:fs'
import path from 'node:path'

const WINDOWS_EXTENSIONS = '.COM;.EXE;.BAT;.CMD'

function isProgram(file: string, platform: NodeJS.Platform) {
  try {
    if (!fs.statSync(file).isFile()) return false

    if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK)

    return true
  } catch {
    return false
  }
}

function namesToTry(
  command: string,
  env: Environment,
  platform: NodeJS.Platform
) {
  if (platform !== 'win32') return [command]

  const extensions = readVariable(env, 'PATHEXT') ?? WINDOWS_EXTENSIONS

  return [
    command,
    ...extensions
      .split(';')
      .filter(Boolean)
      .map(extension => command + extension),
  ]
}

/**
 * A command naming a path is the user's to get right, so only a bare name is
 * checked.
 */
export function missingProgram(
  transport: McpTransport,
  env: Environment,
  platform: NodeJS.Platform
): string | null {
  if (transport.type !== 'stdio') return null

  const {command} = transport
  const separators = platform === 'win32' ? /[/\\]/u : /\//u

  if (separators.test(command)) return null

  const delimiter = platform === 'win32' ? ';' : ':'

  const folders = (readVariable(env, 'PATH') ?? '')
    .split(delimiter)
    .filter(Boolean)

  const names = namesToTry(command, env, platform)

  const found = folders.some(folder =>
    names.some(name => isProgram(path.join(folder, name), platform))
  )

  return found ? null : command
}
