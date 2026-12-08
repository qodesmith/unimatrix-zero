import type {Command} from '@uz/contract/commands'
import type {TreeFileDetails} from '@uz/contract/tree-files'

import {Button} from '#shadcn/ui/button'

import {fileActionsOf, notOpenedNote} from './file-actions'

interface FileActionsProps {
  details: TreeFileDetails
  run: (command: Command) => void
}

export function FileActions({details, run}: FileActionsProps) {
  const note = notOpenedNote(details)

  return (
    <div className="flex flex-col gap-2">
      {note !== null && <p className="text-xs text-muted-foreground">{note}</p>}
      <div className="flex flex-wrap gap-2">
        {fileActionsOf(details).map(({label, command}) => (
          <Button
            key={label}
            variant="outline"
            size="sm"
            onClick={() => run(command)}
          >
            {label}
          </Button>
        ))}
      </div>
    </div>
  )
}
