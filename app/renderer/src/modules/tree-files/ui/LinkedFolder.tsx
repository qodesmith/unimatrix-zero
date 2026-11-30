import {Badge} from '#shadcn/ui/badge'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {FolderIcon} from 'lucide-react'

/** Either separator, since main's paths follow its platform. */
function folderName(folder: string) {
  return folder.split(/[/\\]/u).findLast(name => name !== '') ?? folder
}

/** Marks the Reply where the Thread in the folder ends. */
export function ThreadInFolderBadge({folder}: {folder: string}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Badge variant="outline" tabIndex={0} className="min-w-0" />}
      >
        <FolderIcon />
        <span className="truncate">{folderName(folder)}</span>
      </TooltipTrigger>
      <TooltipContent>{`This Thread is the one in ${folder}`}</TooltipContent>
    </Tooltip>
  )
}

/**
 * At most 60% of the Files header, cut from the start so the folder's own
 * name stays.
 */
export function LinkedFolderPath({folder}: {folder: string}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            className="flex max-w-[60%] min-w-0 items-center gap-1 text-xs text-muted-foreground"
          />
        }
      >
        <FolderIcon className="size-3.5 shrink-0" />
        <span className="truncate [direction:rtl]">
          <bdi>{folder}</bdi>
        </span>
      </TooltipTrigger>
      <TooltipContent>{folder}</TooltipContent>
    </Tooltip>
  )
}
