import {spawn} from 'node:child_process'
import {onTestFinished} from 'vitest'

import {unixClientFile} from './client'

export function runUnixClient(
  folder: string,
  args: string[],
  options: {cwd?: string; env?: NodeJS.ProcessEnv} = {}
) {
  // Its own process group, so the cleanup reaches the programs the script starts.
  const child = spawn('/bin/sh', [unixClientFile(folder), ...args], {
    ...options,
    detached: true,
  })

  let closed = false
  let stdout = ''
  let stderr = ''

  child.stdout.on('data', chunk => {
    stdout += String(chunk)
  })
  child.stderr.on('data', chunk => {
    stderr += String(chunk)
  })

  const ended = new Promise<{code: number | null}>(resolve => {
    child.on('close', code => {
      closed = true
      resolve({code})
    })
  })

  onTestFinished(() => {
    if (closed || child.pid === undefined) return

    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // The group ended before its `close` event arrived.
    }
  })

  return {
    child,
    async result() {
      return {...(await ended), stdout, stderr}
    },
  }
}
