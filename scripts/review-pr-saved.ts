import type {z} from 'zod'

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

type Outcome<Answer> =
  | {kind: 'answered'; answer: Answer}
  | {kind: 'failed'; reason: string}

function read<Answer>(file: string, schema: z.ZodType<Answer>) {
  try {
    return schema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8'))).data
  } catch {
    return undefined
  }
}

/**
 * Asks only when no earlier run got an answer to the same material, so a run
 * that stopped halfway pays for what it lacks. A failure is never saved.
 */
export async function savedAnswer<Answer>(input: {
  folder: string
  name: string
  /** Everything the answer depends on. */
  material: readonly string[]
  schema: z.ZodType<Answer>
  ask: () => Promise<Outcome<Answer>>
}): Promise<Outcome<Answer>> {
  const {folder, name, material, schema, ask} = input

  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify(material))
    .digest('hex')
    .slice(0, 16)

  const file = path.join(folder, `${name}-${hash}.json`)
  const saved = read(file, schema)

  if (saved !== undefined) return {kind: 'answered', answer: saved}

  const outcome = await ask()

  if (outcome.kind === 'answered') {
    fs.mkdirSync(folder, {recursive: true})
    fs.writeFileSync(file, JSON.stringify(outcome.answer, null, 2))
  }

  return outcome
}
