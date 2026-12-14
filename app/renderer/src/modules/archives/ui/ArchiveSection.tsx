import type {ReactNode} from 'react'

import {Button} from '#shadcn/ui/button'
import {ARCHIVE_EXTENSION} from '@uz/contract/archives'
import {use, useState, useTransition} from 'react'

import {RestoreContext} from '../restore-context'
import {ArchiveDialog} from './ArchiveDialog'

export function ArchiveSection() {
  const [archiving, setArchiving] = useState(false)
  const restore = use(RestoreContext)
  const [picking, startPicking] = useTransition()

  return (
    <div className="flex flex-col gap-3">
      <Block
        title="Archive everything"
        action={
          <Button onClick={() => setArchiving(true)}>
            Archive everything…
          </Button>
        }
      >
        Every Tree, with its files and history, plus these Settings, your System
        prompt library and Themes, in one file. Sign-ins are never included. To
        archive one Tree, use its menu.
      </Block>
      <Block
        title="Restore from an Archive"
        action={
          <Button
            variant="outline"
            disabled={restore === null || picking}
            onClick={() => {
              startPicking(async () => restore?.pick())
            }}
          >
            Restore…
          </Button>
        }
      >
        You’ll see what’s inside first. New Trees are added; for ones you
        already have, you choose. You can also drag an Archive onto the window,
        or double-click a{' '}
        <span className="font-mono text-xs">{ARCHIVE_EXTENSION}</span> file.
      </Block>
      <ArchiveDialog
        open={archiving}
        onOpenChange={setArchiving}
        of={{kind: 'everything'}}
      />
    </div>
  )
}

interface BlockProps {
  title: string
  action: ReactNode
  children: ReactNode
}

function Block({title, action, children}: BlockProps) {
  return (
    <section
      aria-label={title}
      className="flex flex-col items-start gap-3 rounded-lg border p-4"
    >
      <div className="flex flex-col gap-0.5">
        <h3 className="font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{children}</p>
      </div>
      {action}
    </section>
  )
}
