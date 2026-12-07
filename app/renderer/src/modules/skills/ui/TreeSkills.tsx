import type {FolderSkillRef} from '@uz/contract/skills'

import {Refusal} from '#modules/bridge/main'
import {Group, Toggle} from '#modules/settings/main'

import {alsoIn} from '../clashes'
import {useTreeSwitch} from '../tree-switch'
import {useSkillLibrary} from '../use-skills'

interface TreeSkillsProps {
  treeId: string
  folderSkills: FolderSkillRef[]
}

export function TreeSkills({treeId, folderSkills}: TreeSkillsProps) {
  const library = useSkillLibrary()
  const setSkill = useTreeSwitch()

  const skills = library.folders.flatMap(entry =>
    entry.skills.map(skill => ({
      ...skill,
      entry,
      clashes: alsoIn(library, entry, skill.name).length > 0,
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
        skills.map(({name, description, entry, clashes}) => (
          <Toggle
            key={`${entry.id}/${name}`}
            label={name}
            description={
              clashes ? (
                <>
                  {description}
                  <span className="block font-mono text-xs break-all">
                    From {entry.folder}
                  </span>
                </>
              ) : (
                description
              )
            }
            checked={folderSkills.some(
              ref => ref.folderId === entry.id && ref.name === name
            )}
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
        ))
      )}
      <Refusal error={setSkill.error} />
    </Group>
  )
}
