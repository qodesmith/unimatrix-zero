import type {PartsRead} from './summary-panel/machine'

export function partsLine({read, parts, atOnce, combining}: PartsRead) {
  if (combining) return 'Combining parts…'

  const together = atOnce > 1 ? `, ${atOnce} at a time` : ''

  return `${read} of ${parts} parts read${together}`
}
