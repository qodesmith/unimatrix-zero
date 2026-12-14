import type {SessionStoreClient} from '#modules/session-store/main'
import type {AppServer} from './app-server'
import type {ResponseOf} from './wire'
import type {SessionFile, SessionFolder} from '@uz/contract/host'

import fs from 'node:fs'
import path from 'node:path'

export function folderOf(threadId: string): SessionFolder {
  return {projectKey: 'codex', sessionId: threadId}
}

function relativeIn(home: string, file: string) {
  const relative = path.relative(home, fs.realpathSync(file))

  if (relative.startsWith('..') || path.isAbsolute(relative)) return null

  return relative.split(path.sep).join('/')
}

export function rolloutAt(
  codexHome: string,
  file: string | null
): SessionFile | null {
  if (file === null) return null

  const home = fs.realpathSync(codexHome)
  const relative = relativeIn(home, file)

  if (relative === null) return null

  return {
    path: relative,
    base64: fs.readFileSync(path.join(home, relative)).toString('base64'),
  }
}

export async function readRollouts(
  server: Pick<AppServer, 'request'>,
  codexHome: string,
  threadId: string
): Promise<SessionFile[]> {
  const files: SessionFile[] = []
  const seen = new Set<string>()
  let next: string | null = threadId

  while (next !== null && !seen.has(next)) {
    seen.add(next)

    const {thread}: ResponseOf<'thread/read'> = await server.request(
      'thread/read',
      {threadId: next}
    )

    const file = rolloutAt(codexHome, thread.path)

    if (file !== null) files.push(file)

    next = thread.forkedFromId
  }

  return files
}

function startsWithSaved(target: string, saved: Buffer) {
  if (!fs.existsSync(target)) return false

  return fs.readFileSync(target).subarray(0, saved.length).equals(saved)
}

// Codex rewrites a compressed rollout it resumes as plain `.jsonl`, so a `.zst` beside one is
// older. A rollout Codex carried past the saved copy is kept, unless a rewind drops it.
export function writeRolloutsBack(
  codexHome: string,
  files: SessionFile[],
  {rewind}: {rewind: boolean}
) {
  const names = new Set(files.map(file => file.path))

  for (const file of files) {
    if (file.path.endsWith('.zst') && names.has(file.path.slice(0, -4))) {
      continue
    }

    const target = path.resolve(codexHome, ...file.path.split('/'))

    if (!target.startsWith(`${path.resolve(codexHome)}${path.sep}`)) continue

    const saved = Buffer.from(file.base64, 'base64')

    if (!rewind && startsWithSaved(target, saved)) continue

    fs.mkdirSync(path.dirname(target), {recursive: true, mode: 0o700})
    fs.writeFileSync(target, saved, {mode: 0o600})
  }
}

/** A revert's rollout carries the thread's id too, before its own. */
export function removeRollouts(codexHome: string, threadId: string) {
  const sessions = path.join(codexHome, 'sessions')

  if (!fs.existsSync(sessions)) return

  for (const entry of fs.readdirSync(sessions, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (
      entry.isFile() &&
      entry.name.startsWith('rollout-') &&
      entry.name.includes(threadId)
    ) {
      fs.rmSync(path.join(entry.parentPath, entry.name), {force: true})
    }
  }
}

type Store = Pick<SessionStoreClient, 'saveFiles' | 'loadFiles'>

interface SessionCopy {
  codexHome: string
  threadId: string
  subagentIds: string[]
}

/**
 * Each Subagent's rollout holds its whole history, even one that forked its
 * parent's.
 */
export async function saveSession(
  server: Pick<AppServer, 'request'>,
  store: Store,
  {codexHome, threadId, subagentIds}: SessionCopy
) {
  const files = await readRollouts(server, codexHome, threadId)
  await store.saveFiles(folderOf(threadId), files)

  for (const id of subagentIds) {
    const {thread} = await server.request('thread/read', {threadId: id})
    const file = rolloutAt(codexHome, thread.path)

    if (file) await store.saveFiles(folderOf(id), [file])
  }
}

/**
 * Codex finds a parent's Subagents from rollouts it has indexed: those on disk
 * when it started, and any thread read since.
 */
export async function writeSessionBack(
  server: Pick<AppServer, 'request'>,
  store: Store,
  {codexHome, threadId, subagentIds}: SessionCopy,
  {rewind}: {rewind: boolean}
) {
  writeRolloutsBack(codexHome, await store.loadFiles(folderOf(threadId)), {
    rewind,
  })

  for (const id of subagentIds) {
    const files = await store.loadFiles(folderOf(id))

    if (files.length === 0) continue

    writeRolloutsBack(codexHome, files, {rewind: false})
    await server.request('thread/read', {threadId: id})
  }
}
