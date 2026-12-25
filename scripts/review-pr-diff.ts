import path from 'node:path'

export interface LineRange {
  start: number
  end: number
}

export interface ChangedFile {
  path: string
  /** The lines the PR adds or changes, numbered in its head. */
  ranges: LineRange[]
  deleted: boolean
}

const UNREVIEWED = [
  '**/bun.lock',
  'bun.lock',
  'skills-lock.json',
  'app/main/drizzle/**/snapshot.json',
  'app/provider-host/src/modules/codex-driver/protocol/**',
  'app/provider-host/src/modules/*/recordings/**',
  'tooling/oxlint/anti-slop/**',
]

/** Whether a tool or an upstream writes the file, so a finding can't fix it. */
export function isGenerated(file: string) {
  return UNREVIEWED.some(pattern => path.matchesGlob(file, pattern))
}

const HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/

function rangeOf(line: string): LineRange | null {
  const [, start, count = '1'] = HUNK.exec(line) ?? []

  if (start === undefined || count === '0') return null

  const first = Number(start)

  return {start: first, end: first + Number(count) - 1}
}

function pathAfter(header: string[], mark: string) {
  const line = header.find(text => text.startsWith(mark))

  // git ends a path that holds a space with a tab.
  return line?.slice(mark.length).replace(/\t$/, '')
}

function changedFile(section: string): ChangedFile | null {
  const lines = section.split('\n')
  const firstHunk = lines.findIndex(line => line.startsWith('@@ '))
  const header = firstHunk === -1 ? lines : lines.slice(0, firstHunk)
  const added = pathAfter(header, '+++ b/')
  const removed = pathAfter(header, '--- a/')

  if (added === undefined) {
    return removed === undefined
      ? null
      : {path: removed, ranges: [], deleted: true}
  }

  return {
    path: added,
    ranges: lines.flatMap(line => rangeOf(line) ?? []),
    deleted: false,
  }
}

/** Reads a `git diff --unified=0` whose paths carry the `a/` and `b/` marks. */
export function changedFiles(diff: string) {
  return diff
    .split(/^diff --git /m)
    .slice(1)
    .flatMap(section => changedFile(section) ?? [])
}

/**
 * The changed range that holds the line. GitHub takes an inline comment only
 * inside one.
 */
export function changedRange(
  files: readonly ChangedFile[],
  file: string,
  line: number
) {
  return files
    .find(changed => changed.path === file)
    ?.ranges.find(({start, end}) => line >= start && line <= end)
}
