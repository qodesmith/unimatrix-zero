import type {SkillOn} from '../clashes'

import {onInsteadLine} from '../words'

export function OnInsteadNote({other}: {other: SkillOn | null}) {
  if (other === null) return null

  return <span className="block">{onInsteadLine(other)}</span>
}
