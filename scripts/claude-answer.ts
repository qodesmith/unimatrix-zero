import {z} from 'zod'

interface Question<Answer> {
  prompt: string
  schema: z.ZodType<Answer>
  /** The tools, permissions and folders of the run, as `claude` flags. */
  flags: string[]
  cwd: string
  limitMs: number
}

type Outcome<Answer> =
  | {kind: 'answered'; answer: Answer}
  | {kind: 'failed'; reason: string}

const Output = z.looseObject({
  subtype: z.string(),
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  structured_output: z.json().optional(),
})

function subscriptionEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith('ANTHROPIC_') && name !== 'CLAUDECODE'
    )
  )
}

function outputOf(stdout: string) {
  try {
    return Output.parse(JSON.parse(stdout))
  } catch {
    return null
  }
}

function whyNot(output: z.infer<typeof Output> | null) {
  if (!output) return ''

  // A usage limit ends the run as a `success` whose result is the error.
  if (output.is_error && output.result) return output.result

  return output.subtype === 'success'
    ? 'its answer didn’t fit the format'
    : output.subtype
}

/** Asks `claude` one question on the maintainer's own login. */
export async function claudeAnswer<Answer>(
  question: Question<Answer>
): Promise<Outcome<Answer>> {
  const {prompt, schema, flags, cwd, limitMs} = question

  const child = Bun.spawn(
    [
      'claude',
      '-p',
      '--output-format',
      'json',
      '--json-schema',
      // claude rejects Zod's default $schema, draft 2020-12.
      JSON.stringify(z.toJSONSchema(schema, {target: 'draft-07'})),
      '--permission-mode',
      'dontAsk',
      '--no-session-persistence',
      ...flags,
    ],
    {
      cwd,
      env: subscriptionEnvironment(),
      stdin: new Blob([prompt]),
      stdout: 'pipe',
      stderr: 'pipe',
      detached: true,
    }
  )

  // The whole group, so a command the agent started dies too; the question
  // ends only once the group's pipes close, so a retry never runs beside it.
  function killGroup() {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // The group had already exited.
    }
  }

  const limit = setTimeout(killGroup, limitMs)

  // Detached, so Ctrl-C in the terminal never reaches it.
  process.once('exit', killGroup)

  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])

  clearTimeout(limit)
  process.off('exit', killGroup)

  if (child.signalCode === 'SIGKILL') {
    return {kind: 'failed', reason: `ran past ${limitMs / 60_000} minutes`}
  }

  const output = outputOf(stdout)
  const answer = schema.safeParse(output?.structured_output)

  if (answer.success) return {kind: 'answered', answer: answer.data}

  return {
    kind: 'failed',
    reason: whyNot(output) || stderr.trim() || 'no answer',
  }
}
