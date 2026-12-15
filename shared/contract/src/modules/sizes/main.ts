import {z} from 'zod'

export const MIB = 1024 * 1024

export const GIB = 1024 * MIB

export const BytesSchema = z.number().int().nonnegative()

const UNITS = ['KiB', 'MiB', 'GiB']

function rounded(value: number) {
  return value < 10 ? value.toFixed(1).replace(/\.0$/u, '') : Math.round(value)
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return bytes === 1 ? '1 byte' : `${bytes} bytes`

  let value = bytes / 1024
  let unit = 0

  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }

  return `${rounded(value)} ${UNITS[unit]}`
}

export function spaceNeededFor(bytes: number) {
  return bytes + GIB
}

export function fitsOnDisk(bytes: number, free: number) {
  return spaceNeededFor(bytes) <= free
}

/** The sentence a refused write starts with, before its next step. */
export function notEnoughSpaceFor(doing: string, bytes: number, free: number) {
  const needed = formatSize(spaceNeededFor(bytes))

  const spare =
    needed === formatSize(GIB) ? '' : `, with ${formatSize(GIB)} to spare`

  return `${doing} needs ${needed} free${spare}, and only ${formatSize(free)} is free`
}
