import {Refusal, useCommand} from '#modules/bridge/main'
import {Group, Toggle} from '#modules/settings/main'

import {useSkillFolders} from '../use-skills'

interface TreeSkillsProps {
  treeId: string
  skillNames: string[]
}

export function TreeSkills({treeId, skillNames}: TreeSkillsProps) {
  const skills = useSkillFolders().flatMap(folder => folder.skills)
  const setSkill = useCommand()

  return (
    <Group legend="Skills">
      {skills.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No Skills yet. Add Skill folders in Settings → Tools, then turn them
          on here.
        </p>
      ) : (
        skills.map(({name, description}) => (
          <Toggle
            key={name}
            label={name}
            description={description}
            checked={skillNames.includes(name)}
            onChange={on =>
              void setSkill.run({type: 'tree.set-skill', treeId, name, on})
            }
          />
        ))
      )}
      <Refusal error={setSkill.error} />
    </Group>
  )
}
