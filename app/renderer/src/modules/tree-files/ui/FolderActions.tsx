import type {Command} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'

import {bridge} from '#modules/bridge/main'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#shadcn/ui/alert-dialog'
import {Button} from '#shadcn/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#shadcn/ui/dropdown-menu'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {EllipsisVerticalIcon, FolderXIcon} from 'lucide-react'
import {useState} from 'react'

import {useStopWorkingInFolder} from '../stop-working-in-folder/use-stop-working-in-folder'
import {useShownReplyOf} from '../use-tree-files'
import {StopWorkingDialog} from './StopWorkingDialog'

interface FolderActionsProps {
  treeId: string
  linkedFolder: NonNullable<Tree['linkedFolder']>
}

/** The Linked folder's menu in the Files header. */
export function FolderActions({treeId, linkedFolder}: FolderActionsProps) {
  const shownReply = useShownReplyOf(treeId)
  const stop = useStopWorkingInFolder(treeId)
  const [refusal, setRefusal] = useState<string | null>(null)

  async function run(command: Command) {
    const outcome = await bridge().send(command)

    if (!outcome.ok) setRefusal(outcome.error.message)
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-xs" className="shrink-0" />
          }
          aria-label="Folder actions"
        >
          <EllipsisVerticalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuItem
            disabled={
              shownReply === null || shownReply === linkedFolder.replyId
            }
            onClick={() => {
              if (shownReply === null) return

              void run({
                type: 'tree.put-thread-in-folder',
                treeId,
                replyId: shownReply,
              })
            }}
          >
            Put this Thread in the folder
          </DropdownMenuItem>
          <DropdownMenuCheckboxItem
            checked={linkedFolder.sync}
            onCheckedChange={sync =>
              void run({type: 'tree.set-folder-sync', treeId, sync})
            }
          >
            Keep the folder in sync with the selected Thread
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              className="shrink-0"
              aria-label="Stop working in this folder…"
              onClick={stop.ask}
            />
          }
        >
          <FolderXIcon />
        </TooltipTrigger>
        <TooltipContent>Stop working in this folder…</TooltipContent>
      </Tooltip>
      <StopWorkingDialog {...stop.dialog} />
      <AlertDialog
        open={refusal !== null}
        onOpenChange={next => {
          if (!next) setRefusal(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Can’t change the folder</AlertDialogTitle>
            <AlertDialogDescription>{refusal}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setRefusal(null)}>
              OK
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
