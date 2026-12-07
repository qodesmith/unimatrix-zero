import type {SkillMetadata} from './protocol/v2/SkillMetadata'

import {z} from 'zod'

export const SKILL_RESPONSES = {
  'skills/extraRoots/set': z.looseObject({}),
  'skills/list': z.looseObject({
    data: z.array(
      z.looseObject({
        skills: z.array(
          z.looseObject({
            path: z.string(),
            scope: z.enum(['user', 'repo', 'system', 'admin']),
          }) satisfies z.ZodType<Pick<SkillMetadata, 'path' | 'scope'>>
        ),
      })
    ),
  }),
}
