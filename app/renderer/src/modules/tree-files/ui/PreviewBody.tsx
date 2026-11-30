import type {Drawn} from '../file-kinds'
import type {FileAt} from '../tree-files-store'
import type {TextPreviewProps, TextView} from './TextPreview'
import type {TreeFileDetails} from '@uz/contract/tree-files'
import type {ReactElement} from 'react'

import {Button} from '#shadcn/ui/button'
import {treeFileUrl} from '@uz/contract/tree-files'
import {cn} from 'cn'
import {useState} from 'react'

import {sourceLanguage} from '../code-preview'
import {baseName, drawnOf} from '../file-kinds'
import {useThumbnail} from '../preview-queries'
import {FileCard} from './FileCard'
import {PdfPreview} from './PdfPreview'
import {SourceOrPreview} from './SourceOrPreview'
import {TextPreview} from './TextPreview'
import {ViewToggle} from './ViewToggle'

type Fit = 'fit' | 'actual'

/** Only ever an `<img>`, SVG too: a script in an SVG never runs there. */
function ImagePreview({details}: {details: TreeFileDetails}) {
  const [fit, setFit] = useState<Fit>('fit')

  return (
    <div className="flex flex-col gap-2">
      <ViewToggle
        label="Image size"
        value={fit}
        options={[
          {value: 'fit', label: 'Fit'},
          {value: 'actual', label: 'Actual size'},
        ]}
        onChange={setFit}
      />
      <div className="overflow-auto">
        <img
          src={treeFileUrl(details.id)}
          alt={baseName(details.path)}
          className={cn(
            'rounded-lg border border-border',
            fit === 'fit' ? 'h-auto max-w-full' : 'max-w-none'
          )}
        />
      </div>
    </div>
  )
}

function MediaPreview({details}: {details: TreeFileDetails}) {
  const [failed, setFailed] = useState(false)
  const video = details.preview === 'video'

  if (failed) {
    return (
      <FileCard
        details={details}
        note={
          video ? 'This video can’t play here.' : 'This audio can’t play here.'
        }
      />
    )
  }

  const source = {
    src: treeFileUrl(details.id),
    controls: true,
    onError: () => setFailed(true),
  }

  return video ? (
    <video {...source} className="w-full rounded-lg bg-muted" />
  ) : (
    <audio {...source} className="w-full" />
  )
}

/** Scripts run, with no network and no access to the app (ADR 0014). */
function HtmlPreview({details}: {details: TreeFileDetails}) {
  return (
    <iframe
      sandbox="allow-scripts"
      src={treeFileUrl(details.id, 'html')}
      title={baseName(details.path)}
      className="h-[60vh] w-full rounded-lg border border-border bg-background"
    />
  )
}

interface OsCardProps {
  at: FileAt
  details: TreeFileDetails
  onQuickLook: () => void
}

function OsCard({at, details, onQuickLook}: OsCardProps) {
  const thumbnail = useThumbnail(at, details)

  return (
    <FileCard
      details={details}
      note="The app can’t show this file, but macOS can."
      media={
        thumbnail.data ? (
          <img src={thumbnail.data} alt="" className="size-full object-cover" />
        ) : undefined
      }
      actions={
        <Button variant="outline" size="xs" onClick={onQuickLook}>
          Quick Look
        </Button>
      }
    />
  )
}

export interface PreviewOpeners {
  open: TextPreviewProps['onOpen']
  quickLook: () => void
}

interface PreviewBodyProps {
  at: FileAt
  details: TreeFileDetails
  openers: PreviewOpeners
}

interface DrawnPreviewProps extends PreviewBodyProps {
  drawn: Drawn
}

function drawnView(
  drawn: Drawn,
  details: TreeFileDetails,
  text: (view: TextView) => ReactElement
): ReactElement {
  switch (drawn) {
    case 'markdown':
    case 'csv':
      return text({kind: drawn})
    case 'mermaid':
      return text({kind: 'code', language: 'mermaid'})
    case 'html':
      return <HtmlPreview details={details} />
    case 'svg':
      return <ImagePreview details={details} />
    default:
      throw new Error('Unknown drawn view.')
  }
}

function DrawnPreview({at, details, openers, drawn}: DrawnPreviewProps) {
  function text(view: TextView) {
    return (
      <TextPreview
        at={at}
        details={details}
        view={view}
        onOpen={openers.open}
      />
    )
  }

  return (
    <SourceOrPreview
      source={text({kind: 'code', language: sourceLanguage(details)})}
      preview={drawnView(drawn, details, text)}
    />
  )
}

export function PreviewBody({at, details, openers}: PreviewBodyProps) {
  if (details.link) {
    return (
      <FileCard
        details={details}
        note="This is a link to another file. The app doesn’t follow links."
      />
    )
  }

  if (details.size === 0) {
    return <FileCard details={details} note="This file is empty." />
  }

  if (details.tooLarge) {
    return <FileCard details={details} note="Too large to preview here." />
  }

  const drawn = drawnOf(details)

  if (drawn) {
    return (
      <DrawnPreview at={at} details={details} openers={openers} drawn={drawn} />
    )
  }

  switch (details.preview) {
    case 'image':
      return <ImagePreview details={details} />
    case 'audio':
    case 'video':
      return <MediaPreview details={details} />
    case 'pdf':
      return <PdfPreview file={details} />
    case 'text':
      return (
        <TextPreview
          at={at}
          details={details}
          view={{kind: 'code', language: sourceLanguage(details)}}
          onOpen={openers.open}
        />
      )
    case 'markdown':
    case 'csv':
    case 'html':
      throw new Error('A drawn file previews above.')
    case 'other':
      return details.quickLook ? (
        <OsCard at={at} details={details} onQuickLook={openers.quickLook} />
      ) : (
        <FileCard
          details={details}
          note="The app can’t preview this type of file."
        />
      )
    default:
      throw new Error('Unknown preview.')
  }
}
