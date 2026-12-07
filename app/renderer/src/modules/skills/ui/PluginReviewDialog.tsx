import type {PluginFound} from '@uz/contract/skills'

import {Refusal} from '#modules/bridge/main'
import {ServerItem} from '#modules/mcp-servers/main'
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

import {skillsLine} from '../words'

interface PluginReviewDialogProps {
  found: PluginFound | null
  running: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}

export function PluginReviewDialog({
  found,
  running,
  error,
  onCancel,
  onConfirm,
}: PluginReviewDialogProps) {
  return (
    <AlertDialog
      open={found !== null}
      onOpenChange={next => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <AlertDialogHeader>
          <AlertDialogTitle>Add the Plugin “{found?.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            It has an MCP server that runs on this computer, which can do
            anything you can, such as read and change your files. Add it only if
            you trust where it came from.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* Only the contents scroll, so Add stays in view in a short window. */}
        <div className="-mx-6 flex min-h-0 flex-col gap-6 overflow-y-auto px-6">
          <ul className="flex flex-col gap-3 text-sm">
            {found?.mcpServers.map(server => (
              <ServerItem key={server.name} server={server} />
            ))}
          </ul>
          {found && found.skills.length > 0 && (
            <p className="text-sm">{skillsLine(found.skills)}</p>
          )}
          <Listed
            label="Not used"
            intro="Not used, as Unimatrix Zero doesn’t support them:"
            items={found?.unsupported ?? []}
          />
          <Listed
            label="Left out"
            intro="Left out, as Unimatrix Zero can’t use them:"
            items={found?.dropped ?? []}
          />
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

interface ListedProps {
  label: string
  intro: string
  items: string[]
}

function Listed({label, intro, items}: ListedProps) {
  if (items.length === 0) return null

  return (
    <section aria-label={label} className="flex flex-col gap-1">
      <p className="text-sm font-medium">{intro}</p>
      <ul className="list-disc pl-5 text-sm text-muted-foreground">
        {items.map(item => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  )
}
