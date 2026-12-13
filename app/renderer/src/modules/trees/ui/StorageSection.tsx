import type {StorageOverview, TreeStorage} from '@uz/contract/storage'

import {Refusal, useCommand} from '#modules/bridge/main'
import {Toggle} from '#modules/settings/main'
import {CATEGORY_LABELS, useStorageOverview} from '#modules/storage/main'
import {REVEAL} from '#modules/tree-files/main'
import {Button} from '#shadcn/ui/button'
import {Spinner} from '#shadcn/ui/spinner'
import {formatSize} from '@uz/contract/sizes'
import {STORAGE_CATEGORIES} from '@uz/contract/storage'
import {treeName} from '@uz/contract/trees'
import {cn} from 'cn'
import {useState} from 'react'

import {useTreeDelete} from '../tree-delete/use-tree-delete'
import {useTree} from '../trees-context'
import {DeleteTreeDialog} from './DeleteTreeDialog'

export function StorageSection() {
  const overview = useStorageOverview()

  if (overview.isPending) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm">
        <Spinner aria-hidden />
        Adding up what each Tree uses…
      </p>
    )
  }

  if (overview.isError) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Refusal
          error={`Couldn’t add up what Unimatrix Zero uses. ${overview.error.message}`}
        />
        <Button
          variant="outline"
          size="sm"
          onClick={() => void overview.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  }

  return <Overview overview={overview.data} />
}

function Overview({overview}: {overview: StorageOverview}) {
  const [breakdown, setBreakdown] = useState(false)

  return (
    <>
      <div className="flex flex-col gap-1 text-sm">
        <p>Unimatrix Zero uses {formatSize(overview.total)}.</p>
        <p className="text-muted-foreground">
          {formatSize(overview.free)} free on this disk.
        </p>
      </div>
      {overview.trees.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No Trees yet. Each one you make shows here with its size.
        </p>
      ) : (
        <>
          <Toggle
            label="Show breakdown"
            description="What each Tree’s space holds, such as its messages and its file history."
            checked={breakdown}
            onChange={setBreakdown}
          />
          <ul
            aria-label="Trees by size"
            className="flex flex-col divide-y rounded-lg border"
          >
            {overview.trees.map(tree => (
              <StorageRow
                key={tree.treeId}
                storage={tree}
                breakdown={breakdown}
                reveal={REVEAL[overview.fileManager]}
              />
            ))}
          </ul>
        </>
      )}
    </>
  )
}

interface StorageRowProps {
  storage: TreeStorage
  breakdown: boolean
  reveal: string
}

function StorageRow({
  storage,
  breakdown,
  reveal: revealLabel,
}: StorageRowProps) {
  const tree = useTree(storage.treeId)
  const name = tree ? treeName(tree) : (storage.title ?? 'Untitled Tree')
  const {ask, dialog} = useTreeDelete([storage.treeId])
  const reveal = useCommand()

  return (
    <li aria-label={name} className="flex flex-col gap-2 p-3">
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-sm',
            tree?.title === null && 'italic'
          )}
        >
          {name}
        </span>
        <span className="text-sm text-muted-foreground tabular-nums">
          {formatSize(storage.bytes)}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void reveal.run({type: 'storage.reveal', treeId: storage.treeId})
          }
        >
          {revealLabel}
        </Button>
        <Button variant="outline" size="sm" onClick={ask}>
          Delete…
        </Button>
      </div>
      {breakdown && (
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
          {STORAGE_CATEGORIES.map(category => (
            <div key={category} className="contents">
              <dt>{CATEGORY_LABELS[category]}</dt>
              <dd className="text-right tabular-nums">
                {formatSize(storage.breakdown[category])}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <Refusal error={reveal.error} />
      <DeleteTreeDialog
        {...dialog}
        linkedFolder={tree !== null && tree.linkedFolder !== null}
      />
    </li>
  )
}
