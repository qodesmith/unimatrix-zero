import path from 'node:path'
import {z} from 'zod'

import {finishCheck} from './finish-check.ts'

const root = path.resolve(import.meta.dirname, '..')

const ALLOWED_TO_OMIT = [
  {files: 'app/provider-host/**', imports: '@anthropic-ai/claude-agent-sdk'},
]

const Rule = z.tuple([
  z.literal('error'),
  z.strictObject({
    patterns: z.array(z.looseObject({group: z.array(z.string()).min(1)})),
  }),
])

const Config = z.looseObject({
  lint: z.looseObject({
    rules: z.looseObject({'no-restricted-imports': Rule}),
    overrides: z.array(
      z.looseObject({
        files: z.array(z.string()),
        rules: z
          .looseObject({'no-restricted-imports': Rule.optional()})
          .default({}),
      })
    ),
  }),
})

const {lint} = Config.parse(
  Bun.TOML.parse(await Bun.file(path.join(root, 'bunfig.toml')).text())
)

const [, {patterns: base}] = lint.rules['no-restricted-imports']

const problems: string[] = []
let checked = 0

for (const {files, rules} of lint.overrides) {
  const rule = rules['no-restricted-imports']

  if (!rule) continue

  checked += 1

  for (const pattern of base) {
    const isKept = rule[1].patterns.some(kept => Bun.deepEquals(kept, pattern))

    const mayOmit = ALLOWED_TO_OMIT.some(
      allowed =>
        files.every(file => file === allowed.files) &&
        pattern.group.includes(allowed.imports)
    )

    if (!isKept && !mayOmit) {
      problems.push(
        `  ${files.join(', ')}: copy in the entry for "${pattern.group[0]}" exactly as [lint.rules] has it`
      )
    }
  }
}

finishCheck(
  problems,
  "bunfig.toml overrides of no-restricted-imports don't repeat the base list (fix them, or add an exception to ALLOWED_TO_OMIT in scripts/check-restricted-imports.ts):",
  `All ${checked} overrides of no-restricted-imports repeat the base list.`
)
