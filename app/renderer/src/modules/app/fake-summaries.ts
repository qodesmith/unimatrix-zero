import type {Answers} from '#modules/test-main/main'
import type {CommandOutcome, SummaryPlan} from '@uz/contract/commands'

import {refusedWith} from '#modules/test-main/main'

export type FakeSummaryPlan = Partial<
  Pick<SummaryPlan, 'model' | 'parts' | 'forksSession'>
> & {
  tokens?: Record<string, number>
  refusal?: string
}

export interface FakeSummaries {
  plan: FakeSummaryPlan
  startRefusal: string | null
  saved: CommandOutcome<'summary.save'>
}

export function fakeSummaries(plan: FakeSummaryPlan = {}) {
  const fake: FakeSummaries = {
    plan,
    startRefusal: null,
    saved: {ok: true, value: {saved: true}},
  }

  const answers: Answers = {
    'summary.plan': command => {
      const {plan: planned} = fake

      if (planned.refusal !== undefined) return refusedWith(planned.refusal)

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
    },
    'summary.start': () =>
      fake.startRefusal === null
        ? {ok: true, value: {}}
        : refusedWith(fake.startRefusal),
    'summary.save': () => fake.saved,
    'summary.stop': () => ({ok: true, value: {}}),
    'summary.close': () => ({ok: true, value: {}}),
  }

  return {summaries: fake, answers}
}
