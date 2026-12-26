import {themeFor, useThemes} from '#modules/theme/main'
import {Button} from '#shadcn/ui/button'
import {Kbd, KbdGroup} from '#shadcn/ui/kbd'
import {DEFAULT_SETTINGS, FONT_SIZE} from '@uz/contract/settings'
import {onlySet} from '@uz/contract/theme'
import {useId} from 'react'

import {useSettings, useUpdateSettings} from '../use-settings'
import {Choice, ChoiceOptions, Group, Toggle} from './Controls'
import {SummaryPrompts} from './SummaryPrompts'
import {ThemeGroup} from './ThemeGroup'

const FONT_SIZES = Array.from(
  {length: (FONT_SIZE.max - FONT_SIZE.min) / FONT_SIZE.step + 1},
  (_, index) => FONT_SIZE.min + index * FONT_SIZE.step
)

function ModShortcut({keyName}: {keyName: string}) {
  return (
    <KbdGroup>
      <Kbd>⌘/Ctrl</Kbd>
      <Kbd>{keyName}</Kbd>
    </KbdGroup>
  )
}

export function AppearanceSection() {
  const settings = useSettings(all => all)
  const update = useUpdateSettings()
  const fontSizeId = useId()
  const onlyOne = onlySet(themeFor(useThemes(), settings.themeId))

  return (
    <>
      <ThemeGroup />
      <Choice
        legend="Mode"
        disabled={onlyOne !== null}
        note={
          onlyOne === null
            ? undefined
            : `This theme has a ${onlyOne} version only.`
        }
        value={settings.themeMode}
        options={[
          {value: 'system', label: 'System'},
          {value: 'light', label: 'Light'},
          {value: 'dark', label: 'Dark'},
        ]}
        onChange={themeMode => void update({themeMode})}
      />
      <Group legend="Font size" legendId={fontSizeId}>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <ChoiceOptions
            inline
            legendId={fontSizeId}
            value={settings.fontSize}
            options={FONT_SIZES.map(size => ({
              value: size,
              label: `${size}px`,
            }))}
            onChange={fontSize => void update({fontSize})}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={settings.fontSize === DEFAULT_SETTINGS.fontSize}
            onClick={() => void update({fontSize: DEFAULT_SETTINGS.fontSize})}
          >
            Reset
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          <ModShortcut keyName="+" /> and <ModShortcut keyName="−" /> change it
          too, and <ModShortcut keyName="0" /> resets it.
        </p>
      </Group>
      <Choice
        legend="Canvas orientation"
        value={settings.canvasOrientation}
        options={[
          {value: 'vertical', label: 'Vertical'},
          {value: 'horizontal', label: 'Horizontal'},
        ]}
        onChange={canvasOrientation => void update({canvasOrientation})}
      />
      <Toggle
        label="Context size meter"
        description="A thin bar on each Reply showing how full its Context window is."
        checked={settings.contextSizeMeter}
        onChange={contextSizeMeter => void update({contextSizeMeter})}
      />
      <Toggle
        label="Limit height of long messages"
        description="Long Prompts and Replies scroll inside a shorter box."
        checked={settings.limitTurnHeight}
        onChange={limitTurnHeight => void update({limitTurnHeight})}
      />
      <Choice
        legend="Open files as"
        value={settings.openFilesAs}
        options={[
          {value: 'source', label: 'Source'},
          {value: 'preview', label: 'Preview'},
        ]}
        onChange={openFilesAs => void update({openFilesAs})}
      />
    </>
  )
}

export function ChatSection() {
  const settings = useSettings(all => all)
  const update = useUpdateSettings()

  return (
    <>
      <Choice
        legend="Send key"
        value={settings.sendKey}
        options={[
          {value: 'enter', label: 'Enter sends · Shift+Enter adds a new line'},
          {
            value: 'mod-enter',
            label: 'Enter adds a new line · ⌘/Ctrl+Enter sends',
          },
        ]}
        onChange={sendKey => void update({sendKey})}
      />
      <Toggle
        label="Re-read note"
        description="A note above the Input when a change, such as switching Provider, makes the AI read the whole Thread again."
        checked={settings.reReadNote}
        onChange={reReadNote => void update({reReadNote})}
      />
      <Toggle
        label="Esc stops a Reply"
        description="Pressing Esc while a Reply streams stops it."
        checked={settings.escStopsReply}
        onChange={escStopsReply => void update({escStopsReply})}
      />
      <SummaryPrompts />
    </>
  )
}
