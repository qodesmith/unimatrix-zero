import type {PaletteRow} from '../palette-rows'
import type {ProviderId} from '@uz/contract/providers'
import type {
  MarkedText,
  ParsedQuery,
  SearchHit,
  SearchMatch,
  SearchSort,
} from '@uz/contract/search'
import type {Collection, Tree} from '@uz/contract/trees'
import type {ReactNode} from 'react'

import {ProviderMark} from '#modules/connections/main'
import {useModelName} from '#modules/models/main'
import {useNow} from '#modules/now/main'
import {relativeTime, treeName} from '#modules/trees/main'
import {Badge} from '#shadcn/ui/badge'
import {Button} from '#shadcn/ui/button'
import {CommandItem} from '#shadcn/ui/command'
import {findMatches} from '@uz/contract/search'
import {cn} from 'cn'
import {FolderIcon, GitForkIcon, PaperclipIcon} from 'lucide-react'

import {markedText} from '../marked-text'
import {expandable} from '../palette-rows'

function Marked({text}: {text: MarkedText}) {
  return text.map((part, index) =>
    part.marked ? (
      // oxlint-disable-next-line react/no-array-index-key -- the parts never reorder
      <mark key={index} className="rounded-xs bg-primary/25 text-inherit">
        {part.text}
      </mark>
    ) : (
      // oxlint-disable-next-line react/no-array-index-key -- the parts never reorder
      <span key={index}>{part.text}</span>
    )
  )
}

function ModelPill({provider, model}: {provider: ProviderId; model: string}) {
  const name = useModelName(provider, model)

  return (
    <Badge variant="outline" className="font-normal text-muted-foreground">
      {name}
    </Badge>
  )
}

function MatchLine({match}: {match: SearchMatch}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0 font-medium text-foreground">
        {match.replyId === null ? 'You' : 'Reply'}
      </span>
      {match.provider !== null && match.model !== null && (
        <ModelPill provider={match.provider} model={match.model} />
      )}
      {match.inAttachmentName && (
        <PaperclipIcon aria-label="Attachment" className="size-3 shrink-0" />
      )}
      <span className="min-w-0 truncate">
        <Marked text={match.snippet} />
      </span>
    </span>
  )
}

function CollectionName({collection}: {collection: Collection | undefined}) {
  if (!collection) return null

  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      <FolderIcon aria-hidden className="size-3" />
      {collection.name}
    </span>
  )
}

function When({at}: {at: string}) {
  const now = useNow()

  return (
    <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
      {relativeTime(at, now)}
    </span>
  )
}

interface RowProps {
  row: PaletteRow
  id: string
  tree: Tree
  collection: Collection | undefined
  query: ParsedQuery | null
  sort: SearchSort
  expanded: boolean
  onOpen: () => void
  onToggle: (hit: SearchHit) => void
}

function Option({
  id,
  onOpen,
  className,
  children,
}: Pick<RowProps, 'id' | 'onOpen'> & {
  className?: string
  children: ReactNode
}) {
  return (
    <CommandItem
      value={id}
      onSelect={onOpen}
      // The item's own check mark marks nothing here, and would take a line.
      className={cn(
        'flex-col items-stretch gap-0.5 px-2.5 [&>svg:last-child]:hidden',
        className
      )}
    >
      {children}
    </CommandItem>
  )
}

function TreeLine({
  tree,
  collection,
  sort,
  children,
}: Pick<RowProps, 'tree' | 'collection' | 'sort'> & {children: ReactNode}) {
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm">
      <GitForkIcon aria-hidden className="size-3.5 text-muted-foreground" />
      {children}
      <CollectionName collection={collection} />
      <When at={sort === 'created' ? tree.createdAt : tree.lastActiveAt} />
    </span>
  )
}

function hideLabel(hit: SearchHit) {
  return hit.matches.length < hit.matchCount
    ? `▾ Hide matches (the first ${hit.matches.length} of ${hit.matchCount} are shown)`
    : '▾ Hide matches'
}

function HitRow(props: RowProps & {hit: SearchHit}) {
  const {hit, tree, query, expanded, onToggle} = props
  const name = treeName(tree)

  const title =
    hit.titleMatch && query
      ? markedText(name, findMatches(name, query))
      : [{text: name, marked: false}]

  return (
    <Option {...props}>
      <TreeLine {...props}>
        <span className="min-w-0 truncate font-medium">
          <Marked text={title} />
        </span>
        {hit.providers.map(provider => (
          <ProviderMark key={provider} provider={provider} />
        ))}
      </TreeLine>
      {hit.best && !expanded && <MatchLine match={hit.best} />}
      {expandable(hit) && (
        <Button
          variant="link"
          size="xs"
          tabIndex={-1}
          className="h-auto w-fit p-0 text-xs font-normal text-muted-foreground"
          onClick={event => {
            event.stopPropagation()
            onToggle(hit)
          }}
        >
          {expanded
            ? hideLabel(hit)
            : `▸ ${hit.matchCount - 1} more in this Tree`}
        </Button>
      )}
    </Option>
  )
}

export function PaletteRowView(props: RowProps) {
  const {row} = props

  if (row.kind === 'hit') return <HitRow {...props} hit={row.hit} />

  if (row.kind === 'match') {
    return (
      <Option {...props} className="pl-6">
        <MatchLine match={row.match} />
      </Option>
    )
  }

  return (
    <Option {...props}>
      <TreeLine {...props}>
        <span className="min-w-0 truncate">{treeName(props.tree)}</span>
      </TreeLine>
    </Option>
  )
}
