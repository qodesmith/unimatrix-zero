import type {TreeSkillSwitches} from '../clashes'

import {Refusal} from '#modules/bridge/main'
import {Group, Toggle} from '#modules/settings/main'
import {calledAs} from '@uz/contract/skills'

import {onWithItsName} from '../clashes'
import {useOwnSkills} from '../own-skills'
import {useTreeSwitch} from '../tree-switch'
import {useSkillLibrary} from '../use-skills'
import {OnInsteadNote} from './OnInsteadNote'

interface TreeOwnSkillsProps {
  treeId: string
  linked: boolean
  /**
   * The Reply the Files section follows; null lists the newest Reply’s Working
   * copy, or the Linked folder before the first Reply.
   */
  replyId: string | null
  switches: TreeSkillSwitches
}

export function TreeOwnSkills({
  treeId,
  linked,
  replyId,
  switches,
}: TreeOwnSkillsProps) {
  const library = useSkillLibrary()
  const scan = useOwnSkills(treeId, replyId)
  const setSkill = useTreeSwitch()
  const skills = scan.data ?? []

  if (skills.length === 0 && scan.error === null) return null

  return (
    <Group legend={linked ? 'From this folder' : 'From the Tree’s files'}>
      {skills.map(skill => {
        const on = switches.ownSkills.some(
          own => own.path === skill.path && own.on
        )

        const other = on ? null : onWithItsName(library, switches, skill)

        return (
          <Toggle
            key={skill.path}
            label={calledAs(skill)}
            description={
              <>
                {skill.description}
                <span className="block font-mono text-xs break-all">
                  {skill.path}
                </span>
                <OnInsteadNote other={other} />
              </>
            }
            checked={on}
            onChange={turnOn =>
              void setSkill.run({
                type: 'tree.set-own-skill',
                treeId,
                path: skill.path,
                on: turnOn,
              })
            }
          />
        )
      })}
      <Refusal error={scan.error?.message ?? setSkill.error} />
    </Group>
  )
}
