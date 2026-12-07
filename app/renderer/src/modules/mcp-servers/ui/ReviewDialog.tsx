import type {McpDropped, McpServerDraft} from '@uz/contract/mcp-servers'

import {Refusal} from '#modules/bridge/main'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#shadcn/ui/alert-dialog'

import {ServerItem} from './ServerItem'

interface ReviewDialogProps {
  open: boolean
  servers: McpServerDraft[]
  dropped: McpDropped[]
  running: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}

export function ReviewDialog({
  open,
  servers,
  dropped,
  running,
  error,
  onCancel,
  onConfirm,
}: ReviewDialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={next => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {servers.length === 1
              ? 'Add this MCP server?'
              : `Add these ${servers.length} MCP servers?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            A server that runs on this computer can do anything you can, such as
            read and change your files. Add it only if you trust where it came
            from.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* Only the servers scroll, so Add stays in view in a short window. */}
        <div className="-mx-6 flex min-h-0 flex-col gap-6 overflow-y-auto px-6">
          <ul className="flex flex-col gap-3 text-sm">
            {servers.map((server, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- two imported servers can share a name, and the list never changes
              <ServerItem key={index} server={server} />
            ))}
          </ul>
          {dropped.length > 0 && (
            <section aria-label="Left out" className="flex flex-col gap-1">
              <p className="text-sm font-medium">
                Left out, as Unimatrix Zero can’t use them:
              </p>
              <ul className="list-disc pl-5 text-sm text-muted-foreground">
                {dropped.map(({server, what}) => (
                  <li key={`${server}: ${what}`}>
                    {server}: {what}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <Refusal error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={running} onClick={onConfirm}>
            {running ? 'Adding…' : 'Add'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
