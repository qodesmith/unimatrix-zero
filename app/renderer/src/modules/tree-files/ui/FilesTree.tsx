import type {GitStatusEntry} from '@pierre/trees'
import type {TreeFile} from '@uz/contract/tree-files'
import type {MouseEvent} from 'react'

import {FileTree, useFileTree} from '@pierre/trees/react'
import {cn} from 'cn'
import {useEffect, useLayoutEffect, useRef} from 'react'

const GIT_STATUS = {
  created: 'added',
  edited: 'modified',
  deleted: 'deleted',
} as const

function gitStatusOf(files: readonly TreeFile[]): GitStatusEntry[] {
  return files.flatMap(({path, change}) =>
    change === null ? [] : [{path, status: GIT_STATUS[change]}]
  )
}

function foldersOf(files: readonly TreeFile[]) {
  const folders = new Set<string>()

  for (const {path} of files) {
    const parts = path.split('/')

    for (let depth = 1; depth < parts.length; depth++) {
      folders.add(`${parts.slice(0, depth).join('/')}/`)
    }
  }

  return [...folders]
}

function clickedFile(event: Event) {
  for (const target of event.composedPath()) {
    if (
      target instanceof HTMLElement &&
      target.dataset.itemPath !== undefined
    ) {
      return target.dataset.itemType === 'file' ? target.dataset.itemPath : null
    }
  }

  return null
}

interface FilesTreeProps {
  files: readonly TreeFile[]
  onOpen: (path: string) => void
}

export function FilesTree({files, onOpen}: FilesTreeProps) {
  const opener = useRef(onOpen)

  useLayoutEffect(() => {
    opener.current = onOpen
  }, [onOpen])

  const {model} = useFileTree({
    paths: files.map(file => file.path),
    gitStatus: gitStatusOf(files),
    initialExpansion: 'closed',
    density: 'compact',
    onSelectionChange: paths => {
      const path = paths.find(one => !one.endsWith('/'))

      if (path !== undefined) opener.current(path)
    },
  })

  const shown = useRef(files)
  // Kept across Snapshots that lack a folder, so it is open again when it comes back.
  const opened = useRef(new Set<string>())

  useEffect(() => {
    if (shown.current === files) return

    for (const folder of foldersOf(shown.current)) {
      const item = model.getItem(folder)

      if (item && 'isExpanded' in item && item.isExpanded()) {
        opened.current.add(folder)
      } else {
        opened.current.delete(folder)
      }
    }

    shown.current = files
    model.resetPaths(
      files.map(file => file.path),
      {
        initialExpandedPaths: foldersOf(files).filter(folder =>
          opened.current.has(folder)
        ),
      }
    )
    model.setGitStatus(gitStatusOf(files))
  }, [model, files])

  return (
    <FileTree
      model={model}
      // The selected row isn't selected again, so a click reopens a closed preview.
      onClick={(event: MouseEvent<HTMLElement>) => {
        const path = clickedFile(event.nativeEvent)

        if (path !== null) opener.current(path)
      }}
      className={cn(
        'block h-full [color-scheme:inherit]',
        '[--trees-bg-override:var(--sidebar)] [--trees-fg-muted-override:var(--muted-foreground)] [--trees-fg-override:var(--sidebar-foreground)]',
        '[--trees-bg-muted-override:var(--sidebar-accent)] [--trees-selected-bg-override:var(--sidebar-accent)] [--trees-selected-fg-override:var(--sidebar-accent-foreground)]',
        '[--trees-accent-override:var(--sidebar-primary)] [--trees-focus-ring-color-override:var(--sidebar-ring)] [--trees-selected-focused-border-color-override:var(--sidebar-ring)]',
        '[--trees-border-color-override:var(--sidebar-border)] [--trees-font-family-override:var(--font)]',
        '[--trees-git-added-color-override:var(--success)] [--trees-git-deleted-color-override:var(--destructive)] [--trees-git-modified-color-override:var(--warning)]'
      )}
    />
  )
}
