import type {ReactNode} from 'react'

import {useSettings} from '#modules/settings/main'
import {useState} from 'react'

import {ViewToggle} from './ViewToggle'

interface SourceOrPreviewProps {
  source: ReactNode
  preview: ReactNode
}

/** Opens on the Setting's choice; a flip lasts only while the file is open. */
export function SourceOrPreview({source, preview}: SourceOrPreviewProps) {
  const {openFilesAs} = useSettings()
  const [shown, setShown] = useState(openFilesAs)

  return (
    <div className="flex flex-col gap-3">
      <ViewToggle
        label="Show the file as"
        value={shown}
        options={[
          {value: 'source', label: 'Source'},
          {value: 'preview', label: 'Preview'},
        ]}
        onChange={setShown}
      />
      {shown === 'source' ? source : preview}
    </div>
  )
}
