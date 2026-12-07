import type {PluginEntry, SkillFolderEntry} from '@uz/contract/skills'

import {leftOutSentences} from '../words'

interface LeftOutNotesProps {
  entry: SkillFolderEntry | PluginEntry
}

export function LeftOutNotes({entry}: LeftOutNotesProps) {
  return leftOutSentences(entry).map(sentence => (
    <p key={sentence} className="text-sm text-muted-foreground">
      {sentence}
    </p>
  ))
}
