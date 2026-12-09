import type {Collection} from '@uz/contract/trees'
import type {HTMLAttributes, KeyboardEvent, ReactNode} from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#shadcn/ui/dropdown-menu'
import {
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuSub,
} from '#shadcn/ui/sidebar'
import {COLLECTION_NAME_MAX_LENGTH} from '@uz/contract/trees'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderOpenIcon,
  MoreHorizontalIcon,
} from 'lucide-react'
import {useRef} from 'react'

import {NameInput} from './NameInput'

interface CollectionEntryProps {
  collection: Collection
  treeCount: number
  collapsed: boolean
  renaming: boolean
  dropTarget: HTMLAttributes<HTMLLIElement>
  onToggle: () => void
  onStartRename: () => void
  onRenamed: (name: string | null) => void
  onDelete: () => void
  children: ReactNode
}

export function CollectionEntry({
  collection,
  treeCount,
  collapsed,
  renaming,
  dropTarget,
  onToggle,
  onStartRename,
  onRenamed,
  onDelete,
  children,
}: CollectionEntryProps) {
  const renameChosen = useRef(false)
  const Folder = collapsed ? FolderIcon : FolderOpenIcon

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'F2') onStartRename()
  }

  return (
    // The header holds the hover group, so hovering a Tree inside leaves it be.
    <li
      {...dropTarget}
      className="rounded-md data-drop-target:bg-sidebar-accent/60 data-drop-target:ring-1 data-drop-target:ring-sidebar-ring"
    >
      <div className="group/menu-item relative">
        {renaming ? (
          <NameInput
            label="Collection name"
            initial={collection.name}
            maxLength={COLLECTION_NAME_MAX_LENGTH}
            onDone={onRenamed}
          />
        ) : (
          <SidebarMenuButton
            aria-expanded={!collapsed}
            className="pr-12"
            onClick={onToggle}
            onDoubleClick={onStartRename}
            onKeyDown={onKeyDown}
          >
            {collapsed ? <ChevronRightIcon /> : <ChevronDownIcon />}
            <Folder />
            <span>{collection.name}</span>
          </SidebarMenuButton>
        )}
        {!renaming && (
          <span className="pointer-events-none absolute top-1.5 right-2 flex h-5 items-center text-xs text-muted-foreground tabular-nums group-focus-within/menu-item:opacity-0 group-hover/menu-item:opacity-0 group-has-[[data-sidebar=menu-action][aria-expanded=true]]/menu-item:opacity-0">
            {treeCount}
          </span>
        )}
        <DropdownMenu
          onOpenChange={open => {
            if (open) renameChosen.current = false
          }}
        >
          <DropdownMenuTrigger
            render={<SidebarMenuAction showOnHover />}
            aria-label={`Actions for the ${collection.name} Collection`}
          >
            <MoreHorizontalIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-auto"
            finalFocus={() => !renameChosen.current}
          >
            <DropdownMenuItem
              onClick={() => {
                renameChosen.current = true
                onStartRename()
              }}
            >
              Rename Collection
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onDelete}>
              Delete Collection
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!collapsed && (
        <SidebarMenuSub className="mr-0 pr-0">{children}</SidebarMenuSub>
      )}
    </li>
  )
}
