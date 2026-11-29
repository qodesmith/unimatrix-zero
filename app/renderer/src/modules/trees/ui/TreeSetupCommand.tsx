import {Refusal, useCommand} from '#modules/bridge/main'
import {Button} from '#shadcn/ui/button'
import {Input} from '#shadcn/ui/input'
import {SETUP_COMMAND_MAX_LENGTH} from '@uz/contract/trees'
import {useId, useState} from 'react'

interface TreeSetupCommandProps {
  treeId: string
  setupCommand: string | null
}

export function TreeSetupCommand({
  treeId,
  setupCommand,
}: TreeSetupCommandProps) {
  const headingId = useId()
  const [command, setCommand] = useState(setupCommand ?? '')
  const save = useCommand()

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 id={headingId} className="text-sm font-medium">
        Setup command
      </h3>
      <Input
        aria-labelledby={headingId}
        className="font-mono"
        maxLength={SETUP_COMMAND_MAX_LENGTH}
        spellCheck={false}
        value={command}
        onChange={event => setCommand(event.target.value)}
      />
      <p className="text-sm text-muted-foreground">
        Runs in a new copy of this Tree’s files each time you branch, before the
        AI starts, outside the Sandbox. Use it to install what the copy needs,
        such as npm install.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={command.trim() === (setupCommand ?? '')}
          onClick={() =>
            void save.run({type: 'tree.set-setup-command', treeId, command})
          }
        >
          Save
        </Button>
      </div>
      <Refusal error={save.error} />
    </section>
  )
}
