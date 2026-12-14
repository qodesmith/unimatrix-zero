import type {Theme, ThemeEntry, ThemeTokens} from '@uz/contract/theme'
import type {CSSProperties, DragEvent} from 'react'

import {Refusal} from '#modules/bridge/main'
import {resolveTheme, shownEntry, useThemes} from '#modules/theme/main'
import {Button} from '#shadcn/ui/button'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from '#shadcn/ui/field'
import {Input} from '#shadcn/ui/input'
import {RadioGroup, RadioGroupItem} from '#shadcn/ui/radio-group'
import {onlySet} from '@uz/contract/theme'
import {cn} from 'cn'
import {useId, useRef} from 'react'

import {useSettings, useUpdateSettings} from '../use-settings'
import {useThemeFiles} from '../use-theme-files'
import {Group} from './Controls'
import {DeleteTheme} from './DeleteTheme'

const GALLERY = 'https://qodesmith.github.io/unimatrix-zero/themes/'

type SwatchToken =
  | 'background'
  | 'foreground'
  | 'card'
  | 'card-foreground'
  | 'border'
  | 'primary'
  | 'prompt'
  | 'prompt-foreground'
  | 'radius'

/** The Theme's own tokens, scoped to its swatch, so the token classes draw it. */
function swatchStyle(tokens: ThemeTokens) {
  const style: CSSProperties & Record<`--${SwatchToken}`, string> = {
    '--background': tokens.background,
    '--foreground': tokens.foreground,
    '--card': tokens.card,
    '--card-foreground': tokens['card-foreground'],
    '--border': tokens.border,
    '--primary': tokens.primary,
    '--prompt': tokens.prompt,
    '--prompt-foreground': tokens['prompt-foreground'],
    '--radius': tokens.radius,
  }

  return style
}

function SetSwatch({
  tokens,
  className,
}: {
  tokens: ThemeTokens
  className?: string
}) {
  return (
    <div
      style={swatchStyle(tokens)}
      className={cn(
        'col-start-1 row-start-1 flex flex-col gap-1.5 bg-background p-2',
        className
      )}
    >
      <div className="flex items-center gap-1.5 rounded-sm bg-card p-1.5">
        <span className="size-2 shrink-0 rounded-full bg-primary" />
        <span className="h-1 w-10 rounded-full bg-card-foreground/50" />
      </div>
      <div className="ml-auto flex h-4 w-3/5 items-center rounded-sm bg-prompt px-1.5">
        <span className="h-1 w-full rounded-full bg-prompt-foreground/60" />
      </div>
    </div>
  )
}

/**
 * A Theme with both sets shows its light set on the left and its dark set on
 * the right, so no card depends on the Mode.
 */
function ThemeSwatch({theme}: {theme: Theme}) {
  const one = onlySet(theme)

  return (
    <div
      aria-hidden
      className="grid w-full overflow-hidden rounded-md border border-border"
    >
      {one ? (
        <SetSwatch tokens={resolveTheme(theme, one).tokens} />
      ) : (
        <>
          <SetSwatch tokens={resolveTheme(theme, 'light').tokens} />
          <SetSwatch
            tokens={resolveTheme(theme, 'dark').tokens}
            className="[clip-path:inset(0_0_0_50%)]"
          />
        </>
      )}
    </div>
  )
}

interface ThemeCardProps {
  entry: ThemeEntry
  chosen: boolean
  onExport: () => void
}

function ThemeCard({entry, chosen, onExport}: ThemeCardProps) {
  const id = useId()
  const {name} = entry.theme

  return (
    <div className="flex flex-col items-start gap-1">
      <FieldLabel htmlFor={id}>
        <Field orientation="horizontal" className="items-start">
          <FieldContent className="gap-2">
            <ThemeSwatch theme={entry.theme} />
            <span>{name}</span>
          </FieldContent>
          <RadioGroupItem id={id} value={entry.id} />
        </Field>
      </FieldLabel>
      <div className="flex gap-1">
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Export ${name}`}
          onClick={onExport}
        >
          Export
        </Button>
        {!entry.builtIn && (
          <DeleteTheme id={entry.id} name={name} chosen={chosen} />
        )}
      </div>
    </div>
  )
}

function carriesFiles(event: DragEvent) {
  return event.dataTransfer.types.includes('Files')
}

export function ThemeGroup() {
  const {themeId} = useSettings()
  const update = useUpdateSettings()
  const themes = useThemes()
  const files = useThemeFiles()
  const legendId = useId()
  const chooser = useRef<HTMLInputElement>(null)

  const shownId = shownEntry(themes, themeId).id

  function importFirst(picked: FileList | null) {
    const file = picked?.[0]

    if (file) void files.importFile(file)
  }

  return (
    <div
      data-takes-files
      onDragOver={event => {
        if (!carriesFiles(event)) return

        event.preventDefault()
        event.stopPropagation()
      }}
      onDrop={event => {
        if (!carriesFiles(event)) return

        event.preventDefault()
        event.stopPropagation()
        importFirst(event.dataTransfer.files)
      }}
    >
      <Group legend="Theme" legendId={legendId}>
        <RadioGroup
          aria-labelledby={legendId}
          className="grid grid-cols-2 gap-3 sm:grid-cols-3"
          value={shownId}
          onValueChange={next => void update({themeId: next})}
        >
          {themes.map(entry => (
            <ThemeCard
              key={entry.id}
              entry={entry}
              chosen={entry.id === shownId}
              onExport={() => void files.exportTheme(entry.id)}
            />
          ))}
        </RadioGroup>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Input
            ref={chooser}
            type="file"
            accept=".json,application/json"
            hidden
            aria-label="Theme file"
            onChange={event => {
              importFirst(event.target.files)
              event.target.value = ''
            }}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => chooser.current?.click()}
          >
            Import theme…
          </Button>
          <a
            href={GALLERY}
            target="_blank"
            rel="noreferrer"
            className="text-sm text-primary underline-offset-4 hover:underline"
          >
            Browse themes
          </a>
        </div>
        <FieldDescription>Or drop a theme file here.</FieldDescription>
        <Refusal
          error={files.message?.kind === 'error' ? files.message.text : null}
        />
        {files.message?.kind === 'note' && (
          <p role="status" className="text-sm text-muted-foreground">
            {files.message.text}
          </p>
        )}
      </Group>
    </div>
  )
}
