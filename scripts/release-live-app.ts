import type {ChildProcess} from 'node:child_process'

import {spawn} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const CLOSE_MS = 10_000

let app: ChildProcess | null = null

process.on('exit', () => app?.kill('SIGKILL'))

export function fail(message: string): never {
  console.error(`Live tests failed: ${message}`)
  process.exit(1)
}

function processOf(pid: number) {
  const {stdout} = Bun.spawnSync([
    'ps',
    '-o',
    'ppid=',
    '-o',
    'command=',
    '-p',
    String(pid),
  ])

  const [, parent, command] = /^\s*(\d+)\s+(.*)/.exec(stdout.toString()) ?? []

  return parent === undefined || command === undefined
    ? null
    : {parent: Number(parent), command}
}

function runningApp(userData: string) {
  let lock: string

  try {
    lock = fs.readlinkSync(path.join(userData, 'SingletonLock'))
  } catch {
    return null
  }

  const pid = Number(lock.slice(lock.lastIndexOf('-') + 1))
  const found = processOf(pid)

  // A crash leaves the lock behind, and its pid can go to any other program.
  return found?.command.includes('/shell/out/test/')
    ? {pid, parent: found.parent}
    : null
}

function leftoverOf({pid, parent}: {pid: number; parent: number}) {
  if (parent === 1) return pid

  return processOf(parent)?.parent === 1 ? parent : null
}

export async function closeLeftoverApp(userData: string) {
  const running = runningApp(userData)

  if (!running) return

  const leftover = leftoverOf(running)

  if (leftover === null) {
    fail('another live test is running on this machine. Wait for it to end.')
  }

  process.kill(leftover, 'SIGTERM')

  const until = Date.now() + CLOSE_MS

  while (runningApp(userData)?.pid === running.pid) {
    if (Date.now() > until) {
      fail(
        `an app left open by an earlier run won’t close. Quit it (process ${running.pid}), then try again.`
      )
    }

    await Bun.sleep(200)
  }
}

export async function openApp(executable: string, userData: string) {
  const child = spawn(executable, ['--remote-debugging-port=0'], {
    env: {...process.env, UZ_TEST_USER_DATA: userData},
    stdio: ['ignore', 'inherit', 'pipe'],
  })

  app = child

  return new Promise<string>(resolve => {
    let seen = ''

    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      seen += text
      const url = /DevTools listening on (ws:\S+)/.exec(seen)?.[1]

      if (url !== undefined) resolve(url)
    })

    child.on('exit', () => {
      fail(`the app closed before the tests were done.\n${seen}`)
    })
  })
}

export async function quitApp() {
  const child = app

  if (!child) return

  child.removeAllListeners('exit')

  const gone = new Promise(resolve => {
    child.once('exit', resolve)
  })

  child.kill('SIGTERM')
  await Promise.race([gone, Bun.sleep(CLOSE_MS)])
}
