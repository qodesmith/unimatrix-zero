import {spawnSync} from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {z} from 'zod'

const Report = z.array(
  z.looseObject({
    filePath: z.string(),
    messages: z.array(z.looseObject({ruleId: z.string().nullable()})),
  })
)

interface Diagnostic {
  rule: string | null
  filename: string
}

function configFor(rules: readonly string[]) {
  const plugins = [
    path.join(import.meta.dirname, 'uz/index.ts'),
    path.join(import.meta.dirname, 'anti-slop/index.ts'),
  ]

  return [
    '[lint]',
    `plugins = ${JSON.stringify(plugins)}`,
    '[lint.rules]',
    '"eslint/*" = "off"',
    '"@typescript-eslint/*" = "off"',
    ...rules.map(rule => `${JSON.stringify(rule)} = "error"`),
  ].join('\n')
}

export function lintFixture(
  rules: readonly string[],
  files: Readonly<Record<string, string>>
): Diagnostic[] {
  // Bun reports real paths, and the temp folder can be a link or a short name.
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'uz-lint-')))

  writeFileSync(path.join(dir, 'bunfig.toml'), configFor(rules))

  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), {recursive: true})
    writeFileSync(path.join(dir, file), text)
  }

  const result = spawnSync(
    'bun',
    ['lint', '-f', 'json', ...Object.keys(files)],
    {cwd: dir, encoding: 'utf8'}
  )

  rmSync(dir, {recursive: true, force: true})

  try {
    return Report.parse(JSON.parse(result.stdout)).flatMap(
      ({filePath, messages}) =>
        messages.map(({ruleId}) => ({
          rule: ruleId,
          filename: path.relative(dir, filePath).replaceAll('\\', '/'),
        }))
    )
  } catch {
    throw new Error(
      `bun lint gave no report:\n${result.stdout}${result.stderr}`
    )
  }
}

export function rulesFor(diagnostics: Diagnostic[], filename: string) {
  return diagnostics
    .values()
    .filter(diagnostic => diagnostic.filename === filename)
    .map(diagnostic => diagnostic.rule)
    .toArray()
}
