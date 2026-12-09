import {Button} from '#shadcn/ui/button'
import {Kbd, KbdGroup} from '#shadcn/ui/kbd'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {SearchIcon} from 'lucide-react'

export function SearchTreesButton({onSearch}: {onSearch: () => void}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-xs" onClick={onSearch} />}
      >
        <SearchIcon />
        <span className="sr-only">Search all Trees</span>
      </TooltipTrigger>
      <TooltipContent side="right">
        Search all Trees
        <KbdGroup>
          <Kbd>⌘/Ctrl</Kbd>
          <Kbd>K</Kbd>
        </KbdGroup>
      </TooltipContent>
    </Tooltip>
  )
}
