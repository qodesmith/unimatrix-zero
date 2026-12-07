import type {PluginEntry} from '@uz/contract/skills'

import {Refusal, bridge} from '#modules/bridge/main'
import {ServerItem} from '#modules/mcp-servers/main'
import {useDialogCommand} from '#modules/system-prompts/main'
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
import {Button} from '#shadcn/ui/button'

import {acceptingIn, changesToReview, toReview} from '../words'

interface ChangesToReviewProps {
  plugin: PluginEntry
  /** The changes the badge counts; the dialog shows all of the Plugin’s. */
  count: number
}

export function ChangesToReview({plugin, count}: ChangesToReviewProps) {
  const acceptance = useDialogCommand()
  const servers = toReview(plugin)

  if (count === 0) return null

  return (
    <>
      <Button
        variant="outline"
        size="xs"
        className="rounded-4xl border-warning/40 text-warning"
        onClick={acceptance.ask}
      >
        {changesToReview(count)}
      </Button>
      <AlertDialog
        open={acceptance.open}
        onOpenChange={next => {
          if (!next) acceptance.cancel()
        }}
      >
        <AlertDialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Review the changes to “{plugin.name}”
            </AlertDialogTitle>
            <AlertDialogDescription>
              These MCP servers are new or changed since you added the Plugin. A
              server that runs on this computer can do anything you can, such as
              read and change your files.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="-mx-6 flex min-h-0 flex-col gap-3 overflow-y-auto px-6 text-sm">
            {servers.map(server => (
              <ServerItem
                key={server.id}
                server={server}
                note={acceptingIn(server.onInTrees)}
              />
            ))}
          </ul>
          <Refusal error={acceptance.error} />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={acceptance.running}
              onClick={() =>
                acceptance.confirm(async () =>
                  bridge().send({type: 'plugin.accept-changes', id: plugin.id})
                )
              }
            >
              {acceptance.running ? 'Accepting…' : 'Accept'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
