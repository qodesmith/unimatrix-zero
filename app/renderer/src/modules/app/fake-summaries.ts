import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {ModelChoice} from '@uz/contract/providers'

export type SummaryCommand = Extract<Command, {type: `summary.${string}`}>

export function isSummaryCommand(command: Command): command is SummaryCommand {
  return command.type.startsWith('summary.')
}

export interface FakeSummaryPlan {
  model?: ModelChoice
  /** By the Model's id, so a test can plan each picked Model its own way. */
  tokens?: Record<string, number>
  parts?: number
  forksSession?: boolean
  refusal?: string
}

export interface FakeSummaries {
  plan: FakeSummaryPlan
  startRefusal: string | null
  /** What Save as Markdown… answers: false when the picker was canceled. */
  saved: CommandOutcome<'summary.save'>
}

export function fakeSummaries(plan: FakeSummaryPlan = {}) {
  const fake: FakeSummaries = {
    plan,
    startRefusal: null,
    saved: {ok: true, value: {saved: true}},
  }

  function answer(command: SummaryCommand): CommandOutcome<CommandType> {
    switch (command.type) {
      case 'summary.plan': {
        const {plan: planned} = fake

        if (planned.refusal !== undefined) {
          return {
            ok: false,
            error: {code: 'handler-failed', message: planned.refusal},
          }
        }

        const model = command.model ??
          planned.model ?? {provider: 'claude', model: 'fake'}

        return {
          ok: true,
          value: {
            model,
            tokens: planned.tokens?.[model.model] ?? 12_000,
            parts: planned.parts ?? 1,
            forksSession: planned.forksSession ?? true,
          },
        }
      }

      case 'summary.start':
        return fake.startRefusal === null
          ? {ok: true, value: {}}
          : {
              ok: false,
              error: {code: 'handler-failed', message: fake.startRefusal},
            }
      case 'summary.save':
        return fake.saved
      case 'summary.stop':
      case 'summary.close':
        return {ok: true, value: {}}
      default:
        throw new Error('Unknown summary command.')
    }
  }

  return {summaries: fake, answerSummary: answer}
}
