/** Red, green and blue from 0 to 255, alpha from 0 to 1. */
interface Rgba {
  red: number
  green: number
  blue: number
  alpha: number
}

/** Reads `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, the forms a Theme allows. */
function parse(hex: string): Rgba {
  const digits = hex.slice(1)

  const pairs =
    digits.length <= 4
      ? Array.from(digits, digit => digit + digit)
      : (digits.match(/../gu) ?? [])

  const [red = 0, green = 0, blue = 0, alpha = 255] = pairs.map(pair =>
    Number.parseInt(pair, 16)
  )

  return {red, green, blue, alpha: alpha / 255}
}

function toHex(value: number) {
  return Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, '0')
}

function format({red, green, blue, alpha}: Rgba) {
  const opaque = `#${toHex(red)}${toHex(green)}${toHex(blue)}`

  return alpha >= 1 ? opaque : `${opaque}${toHex(alpha * 255)}`
}

/** `amount` of the way from `from` to `to`, opaque. */
export function mix(from: string, to: string, amount: number) {
  const a = parse(from)
  const b = parse(to)

  return format({
    red: a.red + (b.red - a.red) * amount,
    green: a.green + (b.green - a.green) * amount,
    blue: a.blue + (b.blue - a.blue) * amount,
    alpha: 1,
  })
}

/** `color` made see-through, so it suits any surface beneath it. */
export function tint(color: string, alpha: number) {
  return format({...parse(color), alpha})
}

/** What a see-through `color` looks like drawn on `background`. */
export function flatten(color: string, background: string) {
  const {alpha} = parse(color)

  return mix(background, format({...parse(color), alpha: 1}), alpha)
}

function linear(channel: number) {
  const value = channel / 255

  return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string) {
  const {red, green, blue} = parse(hex)

  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

/** The WCAG contrast ratio of two opaque colors. */
export function contrast(a: string, b: string) {
  const [lighter, darker] = [luminance(a), luminance(b)].toSorted(
    (x, y) => y - x
  )

  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05)
}

export function isDarker(a: string, b: string) {
  return luminance(a) < luminance(b)
}
