import {ShellReleaseSchema} from '@uz/contract/manifest'

export type Os = 'mac' | 'windows' | 'linux'

export type MacBuild = 'universal' | 'arm64' | 'x64'

const RELEASES = 'https://github.com/qodesmith/unimatrix-zero/releases/download'

const MAC_BUILDS: readonly MacBuild[] = ['universal', 'arm64', 'x64']

const FILE_NAMES = [
  'unimatrix-zero-mac-universal.dmg',
  'unimatrix-zero-mac-arm64.dmg',
  'unimatrix-zero-mac-x64.dmg',
  'unimatrix-zero-win-x64.exe',
  'unimatrix-zero-linux-x86_64.AppImage',
]

interface Download {
  name: string
  url: string
  sha256: string
}

export type Downloads =
  | {status: 'ready'; files: Download[]}
  | {status: 'not-ready'}
  | {status: 'failed'}

export function detectOs(userAgent: string, touchPoints: number): Os | null {
  if (/Android|iPhone|iPod|CrOS/.test(userAgent)) return null

  if (userAgent.includes('Windows NT')) return 'windows'

  // An iPad says it is a Mac, and no Mac has a touch screen.
  if (userAgent.includes('Macintosh')) return touchPoints > 1 ? null : 'mac'

  return userAgent.includes('Linux') ? 'linux' : null
}

export function macBuilds(saved: string | null): MacBuild[] {
  return MAC_BUILDS.toSorted(
    (a, b) => Number(b === saved) - Number(a === saved)
  )
}

function shellIn(text: string) {
  try {
    const {shell} = JSON.parse(text)

    return ShellReleaseSchema.safeParse(shell).data ?? null
  } catch {
    return null
  }
}

interface ManifestResponse {
  status: number
  text: string
}

export function readDownloads({status, text}: ManifestResponse): Downloads {
  if (status === 404) return {status: 'not-ready'}

  const shell = status === 200 ? shellIn(text) : null

  if (!shell) return {status: 'failed'}

  const files: Download[] = []

  for (const name of FILE_NAMES) {
    const sha256 = shell.files[name]

    if (sha256 === undefined) return {status: 'not-ready'}

    files.push({name, url: `${RELEASES}/${shell.tag}/${name}`, sha256})
  }

  return {status: 'ready', files}
}
