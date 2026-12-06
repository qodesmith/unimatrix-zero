import type {CodexCommand, CodexProcess, SpawnCodex} from './app-server'
import type {RecordedLine} from './replay'

import {
  HOME_STAND_IN,
  buildOf,
  claimRecordings,
  tempFolderNames,
} from '#modules/test-recordings/main'
import {otherTreeFolders} from '#modules/tree-folder/main'
import {spawn} from 'node:child_process'
import {EventEmitter} from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createInterface} from 'node:readline'
import {PassThrough} from 'node:stream'

import {
  CODEX_HOME_STAND_IN,
  RecordedMessageSchema,
  TREES_FOLDER_STAND_IN,
  TREE_FOLDER_STAND_IN,
} from './replay'

const EMAIL = /"email":"[^"]*"/g

const ID =
  /"(chatgptAccountId|accountId|userId|chatgpt_user_id|installationId)":"[^"]*"/g

const USER_AGENT = /"userAgent":"[^"]*"/g

/** The computer's name, as Codex's remote control reports it. */
const HOST_NAME = JSON.stringify(os.hostname())

function escaped(folder: string) {
  return [fs.realpathSync(folder), folder].map(name =>
    JSON.stringify(name).slice(1, -1)
  )
}

interface Recorded {
  workingCopy?: string
  treesFolder?: string
  hiddenFolders?: string[]
  /** Machine-specific paths, each with what the recording holds instead. */
  standIns?: [string, string][]
}

function sandboxOf({workingCopy, treesFolder, hiddenFolders = []}: Recorded) {
  if (workingCopy === undefined || treesFolder === undefined) return {}

  return {
    sandbox: {
      otherTrees: otherTreeFolders({own: workingCopy, all: treesFolder}).map(
        other => path.relative(treesFolder, other)
      ),
      hiddenFolders,
    },
  }
}

function scrub(
  lines: RecordedLine[],
  codexHome: string,
  {workingCopy, treesFolder, standIns = []}: Recorded
) {
  const homes = escaped(codexHome)
  const trees = workingCopy === undefined ? [] : escaped(workingCopy)
  const roots = treesFolder === undefined ? [] : escaped(treesFolder)

  return lines
    .map(line => {
      let text = JSON.stringify(line)

      for (const [real, standIn] of standIns) {
        for (const name of escaped(real)) text = text.replaceAll(name, standIn)
      }

      for (const home of homes)
        text = text.replaceAll(home, CODEX_HOME_STAND_IN)

      for (const tree of trees)
        text = text.replaceAll(tree, TREE_FOLDER_STAND_IN)

      for (const root of roots)
        text = text.replaceAll(root, TREES_FOLDER_STAND_IN)

      for (const [temp, standIn] of tempFolderNames().paths)
        text = text.replaceAll(temp, standIn)

      for (const home of escaped(os.homedir()))
        text = text.replaceAll(home, HOME_STAND_IN)

      return text
        .replaceAll(os.userInfo().username, 'sam')
        .replaceAll(EMAIL, '"email":"user@example.com"')
        .replaceAll(ID, '"$1":"00000000-0000-4000-8000-000000000000"')
        .replaceAll(USER_AGENT, '"userAgent":"stand-in"')
        .replaceAll(HOST_NAME, '"stand-in"')
    })
    .map(text => `${text}\n`)
    .join('')
}

export function createRecorder(files: string[], folders: Recorded = {}) {
  let run = 0
  const write = claimRecordings(files)

  function record(
    {command, args}: CodexCommand,
    {cwd, env}: Parameters<SpawnCodex>[1]
  ): CodexProcess {
    const file = files[run++]

    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
    })

    const lines: RecordedLine[] = [
      {kind: 'start', build: buildOf('codex', command), ...sandboxOf(folders)},
    ]

    const stdin = new PassThrough()
    const stdout = new PassThrough()

    function push(kind: 'in' | 'out', line: string) {
      const message = RecordedMessageSchema.safeParse(JSON.parse(line))

      if (message.success) lines.push({kind, message: message.data})
    }

    createInterface({input: stdin}).on('line', line => push('in', line))
    createInterface({input: child.stdout}).on('line', line => push('out', line))
    stdin.pipe(child.stdin)
    child.stdout.pipe(stdout)
    stdin.on('end', () => lines.push({kind: 'end'}))

    const recorded: CodexProcess = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      kill: () => child.kill(),
    })

    child.on('error', error => recorded.emit('error', error))
    child.on('exit', (code, signal) => {
      if (file) write(file, scrub(lines, env.CODEX_HOME ?? cwd, folders))

      recorded.emit('exit', code, signal)
    })

    return recorded
  }

  return {spawn: record satisfies SpawnCodex}
}
