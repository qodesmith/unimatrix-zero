import type {PartsRead} from './summary-panel/machine'
import type {SummaryPlan} from '@uz/contract/commands'

import {formatTokens} from '#modules/turns/main'

export function readsLine({
  tokens,
  parts,
}: Pick<SummaryPlan, 'tokens' | 'parts'>) {
  const split = parts > 1 ? `, in ${parts} parts` : ''

  return `Reads ~${formatTokens(tokens)} tokens${split}.`
}

export function partsShown({parts}: PartsRead) {
  return parts > 1
}

export function partsLine({read, parts, atOnce, combining}: PartsRead) {
  if (combining) return 'Combining parts…'

  const together = atOnce > 1 ? `, ${atOnce} at a time` : ''

  return `${read} of ${parts} parts read${together}`
}
