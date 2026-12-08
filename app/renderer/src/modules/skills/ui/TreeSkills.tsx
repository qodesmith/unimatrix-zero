import type {FolderSkillRef, OwnSkillSwitch} from '@uz/contract/skills'

import {Refusal} from '#modules/bridge/main'
import {Group, Toggle} from '#modules/settings/main'

import {alsoIn, ownOnWithItsName} from '../clashes'
import {useTreeSwitch} from '../tree-switch'
import {useSkillLibrary} from '../use-skills'
import {OnInsteadNote} from './OnInsteadNote'

interface TreeSkillsProps {
  treeId: string
  folderSkills: FolderSkillRef[]
  ownSkills: OwnSkillSwitch[]
}

export function TreeSkills({treeId, folderSkills, ownSkills}: TreeSkillsProps) {
  const library = useSkillLibrary()
  const setSkill = useTreeSwitch()

  const skills = library.folders.flatMap(entry =>
    entry.skills.map(skill => ({
      ...skill,
      entry,
      clashes: alsoIn(library, entry, skill).length > 0,
    }))
  )

  return (
    <Group legend="Skills">
      {skills.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No Skills yet. Add Skill folders in Settings → Tools, then turn them
          on here.
        </p>
      ) : (
        skills.map(skill => {
          const {name, description, entry, clashes} = skill

          const checked = folderSkills.some(
            ref => ref.folderId === entry.id && ref.name === name
          )

          return (
            <Toggle
              key={`${entry.id}/${name}`}
              label={name}
              description={
                <>
                  {description}
                  {clashes && (
                    <span className="block font-mono text-xs break-all">
                      From {entry.folder}
                    </span>
                  )}
                  <OnInsteadNote
                    other={checked ? null : ownOnWithItsName(ownSkills, skill)}
                  />
                </>
              }
              checked={checked}
              onChange={on =>
                void setSkill.run({
                  type: 'tree.set-skill',
                  treeId,
                  folderId: entry.id,
                  name,
                  on,
                })
              }
            />
          )
        })
      )}
      <Refusal error={setSkill.error} />
    </Group>
  )
}
