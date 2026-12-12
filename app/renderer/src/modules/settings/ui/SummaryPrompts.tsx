import type {SettingsUpdate} from '@uz/contract/settings'
import type {SummaryKind} from '@uz/contract/summaries'

import {Button} from '#shadcn/ui/button'
import {Field, FieldLabel} from '#shadcn/ui/field'
import {Textarea} from '#shadcn/ui/textarea'
import {
  SUMMARY_PROMPTS,
  summaryPrompt,
  summaryPromptSetting,
} from '@uz/contract/summaries'
import {useId, useState} from 'react'

import {useSettings, useUpdateSettings} from '../use-settings'
import {Group} from './Controls'

const LABELS: Record<SummaryKind, string> = {
  thread: 'Thread summary',
  tree: 'Tree summary',
}

/** Null keeps the app's default. */
function changeOf(kind: SummaryKind, text: string | null): SettingsUpdate {
  return kind === 'thread'
    ? {threadSummaryPrompt: text}
    : {treeSummaryPrompt: text}
}

export function SummaryPrompts() {
  const settings = useSettings()

  return (
    <Group legend="Summary prompts" reachNote="Every Summary made from now on.">
      <div className="flex flex-col gap-4">
        {(['thread', 'tree'] as const).map(kind => {
          const saved = summaryPrompt(settings, kind)

          return (
            <SummaryPromptField
              // A reset or a save elsewhere starts the draft again from it.
              key={`${kind}:${saved}`}
              kind={kind}
              saved={saved}
              isDefault={settings[summaryPromptSetting(kind)] === null}
            />
          )
        })}
      </div>
    </Group>
  )
}

interface SummaryPromptFieldProps {
  kind: SummaryKind
  saved: string
  isDefault: boolean
}

function SummaryPromptField({kind, saved, isDefault}: SummaryPromptFieldProps) {
  const id = useId()
  const update = useUpdateSettings()
  const [draft, setDraft] = useState(saved)
  const trimmed = draft.trim()

  return (
    <Field>
      <FieldLabel htmlFor={id}>{LABELS[kind]}</FieldLabel>
      <Textarea
        id={id}
        className="max-h-80"
        value={draft}
        onChange={event => setDraft(event.target.value)}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={trimmed === '' || trimmed === saved}
          onClick={() => {
            const text = trimmed === SUMMARY_PROMPTS[kind] ? null : trimmed

            void update(changeOf(kind, text))
          }}
        >
          Save
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={isDefault}
          onClick={() => void update(changeOf(kind, null))}
        >
          Reset to default
        </Button>
      </div>
    </Field>
  )
}
