import type {Command} from '@uz/contract/commands'

import {bridge} from '#modules/bridge/main'
import {useState} from 'react'
import {toast} from 'sonner'

import {clashLine} from './words'

export type SkillSwitch = Extract<
  Command,
  {
    type:
      | 'tree.set-skill'
      | 'tree.set-plugin'
      | 'tree.set-plugin-skill'
      | 'tree.set-own-skill'
  }
>

type TreeSwitch = SkillSwitch | Extract<Command, {type: 'tree.set-mcp-server'}>

/** Says, in a toast of its own, each Skill it switched or left off. */
export async function switchSkills(command: SkillSwitch) {
  const outcome = await bridge().send(command)

  if (outcome.ok) {
    for (const clash of outcome.value.clashes) toast(clashLine(clash))
  }

  return outcome
}

export function useTreeSwitch() {
  const [error, setError] = useState<string | null>(null)

  async function run(command: TreeSwitch) {
    setError(null)

    const outcome =
      command.type === 'tree.set-mcp-server'
        ? await bridge().send(command)
        : await switchSkills(command)

    setError(outcome.ok ? null : outcome.error.message)
  }

  return {error, run}
}
