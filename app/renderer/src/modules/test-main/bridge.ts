import type {Bridge} from '@uz/contract/bridge'
import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'

type Answer<C extends Command> = (
  command: C
) => CommandOutcome<C['type']> | Promise<CommandOutcome<C['type']>>

/** What main says to each command, checked against that command's result. */
export type Answers = {
  [T in CommandType]?: Answer<Extract<Command, {type: T}>>
}

function answerWith(
  answers: Answers,
  otherwise: Bridge['send']
): Bridge['send'] {
  return async <C extends Command>(command: C) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the key and the command name the same type, which TypeScript can't follow through a union
    const answer = answers[command.type] as Answer<C> | undefined

    return answer ? answer(command) : otherwise(command)
  }
}

interface FakeBridgeInput {
  /** What a window gets as it subscribes, read then. Without it, nothing. */
  greeting?: () => AppEvent | null
  /** A command with no answer here throws. */
  answers?: Answers
  registerDroppedFile?: Bridge['registerDroppedFile']
}

export function fakeBridge({
  greeting,
  answers = {},
  registerDroppedFile = async () => ({ok: true, id: crypto.randomUUID()}),
}: FakeBridgeInput = {}) {
  const sent: Command[] = []
  const listeners = new Set<(event: AppEvent) => void>()

  const answer = answerWith(answers, async command => {
    throw new Error(`Not faked: ${command.type}`)
  })

  const bridge: Bridge = {
    send: async command => {
      sent.push(command)

      return answer(command)
    },
    subscribe: listener => {
      listeners.add(listener)
      const event = greeting?.()

      if (event) listener(event)

      return () => listeners.delete(listener)
    },
    registerDroppedFile,
  }

  function publish(...events: AppEvent[]) {
    for (const event of events) {
      for (const listener of listeners) listener(event)
    }
  }

  return {...bridge, sent, publish}
}

/**
 * The same fake with some answers replaced. A command a replacement answers
 * reaches the fake, and its `sent`, only when the replacement sends it on.
 */
export function withAnswers<M extends Bridge>(main: M, answers: Answers): M {
  return {
    ...main,
    send: answerWith(answers, async command => main.send(command)),
  }
}

export const GONE = {
  ok: false,
  error: {code: 'not-found', message: 'Gone'},
} as const

export function refusedWith(message: string) {
  return {ok: false, error: {code: 'handler-failed', message}} as const
}

export function refusing(types: CommandType[], message: string): Answers {
  return Object.fromEntries(
    types.map(type => [type, () => refusedWith(message)])
  )
}
