import type {SearchFilters, SearchSort} from '@uz/contract/search'
import type {Collection} from '@uz/contract/trees'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#shadcn/ui/select'
import {Toggle} from '#shadcn/ui/toggle'
import {PROVIDER_NAMES, ProviderIdSchema} from '@uz/contract/providers'
import {SearchFiltersSchema, SearchSortSchema} from '@uz/contract/search'
import {cn} from 'cn'

interface Choice {
  value: string
  label: string
}

interface ChipProps {
  label: string
  value: string
  choices: Choice[]
  /** The value that filters nothing, drawn unpressed. */
  idle?: string
  onChange: (value: string) => void
  className?: string
}

function Chip({label, value, choices, idle, onChange, className}: ChipProps) {
  return (
    <Select
      items={choices}
      value={value}
      onValueChange={next => {
        if (next !== null) onChange(next)
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={label}
        className={cn(
          'h-7 rounded-full px-2.5 text-xs',
          value !== idle && 'border-primary/40 bg-primary/10',
          className
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
        {choices.map(choice => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const DATE_CHOICES: Choice[] = [
  {value: 'any', label: 'Any time'},
  {value: 'today', label: 'Active today'},
  {value: 'week', label: 'Active in the past 7 days'},
  {value: 'month', label: 'Active in the past 30 days'},
]

const PROVIDER_CHOICES: Choice[] = [
  {value: 'any', label: 'Any Provider'},
  ...ProviderIdSchema.options.map(provider => ({
    value: provider,
    label: `Used ${PROVIDER_NAMES[provider]}`,
  })),
]

const SORT_CHOICES: Choice[] = [
  {value: 'best', label: 'Best match'},
  {value: 'last-active', label: 'Last active'},
  {value: 'created', label: 'Date created'},
]

interface PaletteFiltersProps {
  filters: SearchFilters
  sort: SearchSort
  collections: Collection[]
  onFilters: (changes: Partial<SearchFilters>) => void
  onSort: (sort: SearchSort) => void
}

export function PaletteFilters({
  filters,
  sort,
  collections,
  onFilters,
  onSort,
}: PaletteFiltersProps) {
  const collectionChoices: Choice[] = [
    {value: 'any', label: 'Any Collection'},
    ...collections.map(collection => ({
      value: collection.id,
      label: collection.name,
    })),
    {value: 'none', label: 'Not in a Collection'},
  ]

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
      <Toggle
        variant="outline"
        size="sm"
        pressed={filters.titlesOnly}
        onPressedChange={titlesOnly => onFilters({titlesOnly})}
        className="h-7 rounded-full px-2.5 text-xs data-pressed:border-primary/40 data-pressed:bg-primary/10"
      >
        Titles only
      </Toggle>
      <Chip
        label="Collection"
        value={filters.collection}
        idle="any"
        choices={collectionChoices}
        onChange={value => {
          const collection =
            SearchFiltersSchema.shape.collection.safeParse(value).data

          if (collection) onFilters({collection})
        }}
      />
      <Chip
        label="Provider"
        value={filters.provider ?? 'any'}
        idle="any"
        choices={PROVIDER_CHOICES}
        onChange={value =>
          onFilters({provider: ProviderIdSchema.safeParse(value).data ?? null})
        }
      />
      <Chip
        label="Date"
        value={filters.date}
        idle="any"
        choices={DATE_CHOICES}
        onChange={value => {
          const date = SearchFiltersSchema.shape.date.safeParse(value).data

          if (date) onFilters({date})
        }}
      />
      <Chip
        label="Sort by"
        value={sort}
        idle="best"
        choices={SORT_CHOICES}
        onChange={value => {
          const next = SearchSortSchema.safeParse(value).data

          if (next) onSort(next)
        }}
        className="ml-auto border-transparent bg-transparent shadow-none"
      />
    </div>
  )
}
