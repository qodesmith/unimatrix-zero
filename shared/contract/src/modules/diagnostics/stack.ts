/* oxlint-disable anti-slop/no-unknown-parameters -- anything can be thrown: these functions read only its class and frames */
import {z} from 'zod'

/** A path relative to the app's own code, never one that names the user. */
const ModulePathSchema = z
  .string()
  .max(200)
  .regex(/^[\w.@-]+(?:\/[\w.@-]+)*$/)

const FunctionNameSchema = z
  .string()
  .max(100)
  .regex(/^[\w$.<>]+$/)

export const StackFrameSchema = z.strictObject({
  module: ModulePathSchema,
  function: FunctionNameSchema,
  line: z.number().int().nonnegative(),
  column: z.number().int().nonnegative(),
})

export type StackFrame = z.infer<typeof StackFrameSchema>

/** A class name from code, such as `TypeError`, never a message. */
export const ErrorClassSchema = z
  .string()
  .max(64)
  .regex(/^[A-Za-z_$][\w$]*$/)

export type ErrorClass = z.infer<typeof ErrorClassSchema>

const MAX_FRAMES = 30

const MAX_CAUSES = 10

export const DescribedErrorSchema = z.strictObject({
  errorClass: ErrorClassSchema,
  causes: z.array(ErrorClassSchema).max(MAX_CAUSES),
  frames: z.array(StackFrameSchema).max(MAX_FRAMES),
})

export type DescribedError = z.infer<typeof DescribedErrorSchema>

const FRAME_LINE =
  /^\s*at (?:async )?(?:new )?(?:(?<name>.+?) \()?(?<location>.+?):(?<line>\d+):(?<column>\d+)\)?$/

function moduleOf(location: string, roots: string[]): string | null {
  const root = roots.find(prefix => location.startsWith(prefix))

  if (root === undefined) return null

  const module = location.slice(root.length).replace(/[?#].*$/, '')

  if (module.split('/').includes('node_modules')) return null

  const parsed = ModulePathSchema.safeParse(module)

  return parsed.success ? parsed.data : null
}

function functionOf(name: string | undefined): string {
  const parsed = FunctionNameSchema.safeParse(
    name?.replace(/ \[as [^\]]+\]$/, '')
  )

  return parsed.success ? parsed.data : '<anonymous>'
}

function frameOf(line: string, roots: string[]): StackFrame | null {
  const groups = FRAME_LINE.exec(line)?.groups

  if (!groups?.location || !groups.line || !groups.column) return null

  const module = moduleOf(groups.location, roots)

  if (module === null) return null

  return {
    module,
    function: functionOf(groups.name),
    line: Number(groups.line),
    column: Number(groups.column),
  }
}

/**
 * The frames from the app's own code, top first: each frame's location starts
 * with one of `roots` and lies outside `node_modules`, and keeps only the part
 * after the root. The message lines are dropped, since only frame lines parse.
 */
export function framesOf(stack: string, roots: string[]): StackFrame[] {
  return stack
    .split('\n')
    .map(line => frameOf(line, roots))
    .filter(frame => frame !== null)
    .slice(0, MAX_FRAMES)
}

function classOf(error: unknown): ErrorClass {
  const name =
    error instanceof Error ? error.constructor.name || error.name : 'NonError'

  const parsed = ErrorClassSchema.safeParse(name)

  return parsed.success ? parsed.data : 'Error'
}

/** `AggregateError` members first, then the `cause` chain. */
function causesOf(error: unknown): unknown[] {
  if (!(error instanceof Error)) return []

  const members = error instanceof AggregateError ? [...error.errors] : []

  return error.cause === undefined ? members : [...members, error.cause]
}

function causeClassesOf(error: unknown): ErrorClass[] {
  const classes: ErrorClass[] = []
  const seen = new Set<unknown>([error])
  let waiting = causesOf(error)

  while (waiting.length > 0 && classes.length < MAX_CAUSES) {
    const [next, ...rest] = waiting

    waiting = rest

    if (seen.has(next)) continue

    seen.add(next)
    classes.push(classOf(next))
    waiting = [...waiting, ...causesOf(next)]
  }

  return classes
}

/**
 * What a Report may keep of an error: its class, its causes' classes and the
 * app's own frames. Never its message.
 */
export function describeError(error: unknown, roots: string[]): DescribedError {
  return {
    errorClass: classOf(error),
    causes: causeClassesOf(error),
    frames:
      error instanceof Error && error.stack ? framesOf(error.stack, roots) : [],
  }
}
