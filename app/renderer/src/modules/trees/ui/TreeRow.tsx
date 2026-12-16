import type {TreeSort} from '@uz/contract/layout'
import type {Collection, Tree} from '@uz/contract/trees'
import type {KeyboardEvent, MouseEvent} from 'react'

import {ArchiveDialog} from '#modules/archives/main'
import {ExportDialog} from '#modules/exports/main'
import {useNow} from '#modules/now/main'
import {useSettingsSheet} from '#modules/settings/main'
import {SummaryDialog, treeSummaryTitle} from '#modules/summaries/main'
import {
  WorkInFolderDialog,
  useShownReplyOf,
  useWorkInFolder,
} from '#modules/tree-files/main'
import {useTreeStreaming} from '#modules/turns/main'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '#shadcn/ui/dropdown-menu'
import {
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from '#shadcn/ui/sidebar'
import {TREE_TITLE_MAX_LENGTH, treeName} from '@uz/contract/trees'
import {MoreHorizontalIcon} from 'lucide-react'
import {useId, useRef, useState} from 'react'

import {relativeTime} from '../relative-time'
import {useTreeDelete} from '../tree-delete/use-tree-delete'
import {startTreeDrag} from '../use-tree-drop'
import {DeleteTreeDialog} from './DeleteTreeDialog'
import {MoveToCollectionItems} from './MoveToCollectionItems'
import {NameInput} from './NameInput'
import {TreeTitle} from './TreeTitle'

interface TreeRowProps {
  tree: Tree
  /** Sorted by name. */
  collections: readonly Collection[]
  sort: TreeSort
  isOpen: boolean
  selected: boolean
  renaming: boolean
  draggedTreeIds: () => readonly string[]
  onEscape: () => void
  onClick: (event: MouseEvent) => void
  onShowPanel: () => void
  onStartRename: () => void
  onRenamed: (title: string | null) => void
  onMove: (collectionId: string | null) => void
}

export function TreeRow({
  tree,
  collections,
  sort,
  isOpen,
  selected,
  renaming,
  draggedTreeIds,
  onEscape,
  onClick,
  onShowPanel,
  onStartRename,
  onRenamed,
  onMove,
}: TreeRowProps) {
  const detailsId = useId()
  const renameChosen = useRef(false)
  const {ask, dialog} = useTreeDelete([tree.id])
  // The Thread the Files section follows; main takes the newest otherwise.
  const shownReply = useShownReplyOf(tree.id)
  const workInFolder = useWorkInFolder(tree.id, shownReply)
  const moveFiles = useWorkInFolder(tree.id, shownReply, {move: true})
  const linking = workInFolder.linking || moveFiles.linking
  const [exporting, setExporting] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [summarizing, setSummarizing] = useState(false)
  const settingsSheet = useSettingsSheet()

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'F2') onStartRename()

    if (event.key === 'Escape') onEscape()
  }

  if (renaming) {
    return (
      <SidebarMenuItem>
        <NameInput
          label="Tree name"
          initial={tree.title ?? tree.firstLine ?? ''}
          maxLength={TREE_TITLE_MAX_LENGTH}
          onDone={onRenamed}
        />
      </SidebarMenuItem>
    )
  }

  return (
    <SidebarMenuItem
      draggable
      onDragStart={event => startTreeDrag(event, draggedTreeIds())}
    >
      <SidebarMenuButton
        isActive={isOpen}
        aria-current={isOpen ? 'page' : undefined}
        aria-describedby={detailsId}
        data-selected={selected ? 'true' : undefined}
        className="pr-16 data-selected:bg-sidebar-accent data-selected:text-sidebar-accent-foreground data-selected:ring-1 data-selected:ring-sidebar-ring"
        onClick={onClick}
        onDoubleClick={onStartRename}
        onKeyDown={onKeyDown}
      >
        <span data-slot="tree-title">
          <TreeTitle tree={tree} />
        </span>
      </SidebarMenuButton>
      <TreeDetails id={detailsId} tree={tree} sort={sort} selected={selected} />
      <DropdownMenu
        onOpenChange={open => {
          if (open) renameChosen.current = false
        }}
      >
        <DropdownMenuTrigger
          render={<SidebarMenuAction showOnHover />}
          aria-label={`Actions for ${treeName(tree)}`}
          onKeyDown={event => {
            if (event.key === 'Escape') onEscape()
          }}
        >
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-auto"
          // Rename unmounts this trigger, so Base UI would return focus to an
          // older element still on the page and blur the rename input.
          finalFocus={() => !renameChosen.current}
        >
          <DropdownMenuItem
            onClick={() => {
              renameChosen.current = true
              onStartRename()
            }}
          >
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onShowPanel}>Tree panel</DropdownMenuItem>
          {tree.linkedFolder === null && (
            <>
              <DropdownMenuItem
                disabled={linking}
                onClick={() => workInFolder.start()}
              >
                Work in a folder…
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={linking}
                onClick={() => moveFiles.start()}
              >
                Move the Tree’s files to a folder…
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Move to Collection…</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <MoveToCollectionItems
                collections={collections}
                current={tree.collectionId}
                onMove={onMove}
              />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onClick={() => settingsSheet.show('Storage')}>
            Storage…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setSummarizing(true)}>
            Summarize this Tree…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setExporting(true)}>
            Export Tree…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setArchiving(true)}>
            Archive…
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={ask}>
            Delete…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteTreeDialog {...dialog} linkedFolder={tree.linkedFolder !== null} />
      <WorkInFolderDialog {...workInFolder.dialog} />
      <WorkInFolderDialog {...moveFiles.dialog} />
      <ExportDialog
        open={exporting}
        onOpenChange={setExporting}
        treeId={tree.id}
        target={{kind: 'tree', treeName: treeName(tree)}}
      />
      <ArchiveDialog
        open={archiving}
        onOpenChange={setArchiving}
        of={{kind: 'tree', treeId: tree.id, treeName: treeName(tree)}}
      />
      <SummaryDialog
        open={summarizing}
        onOpenChange={setSummarizing}
        treeId={tree.id}
        target={{kind: 'tree'}}
        title={treeSummaryTitle(treeName(tree))}
      />
    </SidebarMenuItem>
  )
}

interface TreeDetailsProps {
  id: string
  tree: Tree
  sort: TreeSort
  selected: boolean
}

function TreeDetails({id, tree, sort, selected}: TreeDetailsProps) {
  const streaming = useTreeStreaming(tree.id)
  const now = useNow()
  const shown = sort === 'created' ? tree.createdAt : tree.lastActiveAt

  return (
    <span
      id={id}
      className="pointer-events-none absolute top-1.5 right-2 flex h-5 items-center gap-1.5 text-xs text-muted-foreground tabular-nums group-focus-within/menu-item:opacity-0 group-hover/menu-item:opacity-0 group-has-aria-expanded/menu-item:opacity-0"
    >
      <time dateTime={shown}>{relativeTime(shown, now)}</time>
      {streaming && (
        <span className="-order-1 flex">
          <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
          <span className="sr-only">Writing a Reply</span>
        </span>
      )}
      {tree.unseenFailure && (
        <span className="-order-1 flex">
          <span className="size-1.5 rounded-full bg-destructive" />
          <span className="sr-only">A Reply failed</span>
        </span>
      )}
      {selected && <span className="sr-only">Selected</span>}
    </span>
  )
}
