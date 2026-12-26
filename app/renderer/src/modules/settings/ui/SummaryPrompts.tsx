import type {SettingsUpdate} from '@uz/contract/settings'
import type {SummaryKind} from '@uz/contract/summaries'

import {Refusal} from '#modules/bridge/main'
import {Button} from '#shadcn/ui/button'
import {Field, FieldLabel} from '#shadcn/ui/field'
import {Textarea} from '#shadcn/ui/textarea'
import {
  SUMMARY_PROMPTS,
  summaryPrompt,
  summaryPromptSetting,
} from '@uz/contract/summaries'
import {useId, useRef, useState} from 'react'

import {useSettings, useUpdateSettings} from '../use-settings'
import {Group} from './Controls'

const LABELS: Record<SummaryKind, string> = {
  thread: 'Thread summary',
  tree: 'Tree summary',
}

function changeOf(kind: SummaryKind, text: string | null): SettingsUpdate {
  return {[summaryPromptSetting(kind)]: text}
}

export function SummaryPrompts() {
  const settings = useSettings(all => all)

  return (
    <Group legend="Summary prompts" reachNote="Every Summary made from now on.">
      <div className="flex flex-col gap-4">
        {(['thread', 'tree'] as const).map(kind => {
          const saved = summaryPrompt(settings, kind)

          return (
            <SummaryPromptField
              key={kind}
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
  // Null while the field shows what is saved.
  const [typed, setTyped] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const newestSave = useRef(0)
  const trimmed = (typed ?? saved).trim()

  async function save(text: string | null) {
    const before = typed
    const sequence = ++newestSave.current
    setRefusal(null)

    if (text === null) setTyped(null)

    const outcome = await update(changeOf(kind, text))

    if (sequence !== newestSave.current) return

    if (outcome.ok) {
      setTyped(current => (current === before ? null : current))

      return
    }

    setTyped(current => current ?? before)
    setRefusal(
      `Your change wasn’t saved, so Summaries still use the prompt from before. ${outcome.error.message} Try again.`
    )
  }

  return (
    <Field>
      <FieldLabel htmlFor={id}>{LABELS[kind]}</FieldLabel>
      <Textarea
        id={id}
        className="max-h-80"
        value={typed ?? saved}
        onChange={event => setTyped(event.target.value)}
      />
      <Refusal error={refusal} />
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={trimmed === '' || trimmed === saved}
          onClick={() =>
            void save(trimmed === SUMMARY_PROMPTS[kind] ? null : trimmed)
          }
        >
          Save
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={isDefault}
          onClick={() => void save(null)}
        >
          Reset to default
        </Button>
      </div>
    </Field>
  )
}
