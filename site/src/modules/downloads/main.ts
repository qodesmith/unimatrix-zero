import {BundleInfoSchema, SignedManifestSchema} from '@uz/contract/manifest'
import {z} from 'zod'

const PageManifestSchema = z.object({
  shell: SignedManifestSchema.shape.shell,
  bundles: z.array(BundleInfoSchema.pick({version: true})).min(1),
})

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
  | {status: 'ready'; version: string; files: Download[]}
  | {status: 'not-ready'}
  | {status: 'failed'}

export function detectOs(userAgent: string, touchPoints: number): Os | null {
  if (/Android|CrOS/.test(userAgent)) return null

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

function manifestIn(text: string) {
  try {
    return PageManifestSchema.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

function newestVersion(versions: string[]) {
  const order = new Intl.Collator('en', {numeric: true})

  return versions.toSorted(order.compare).at(-1) ?? ''
}

interface ManifestResponse {
  status: number
  text: string
}

export function readDownloads({status, text}: ManifestResponse): Downloads {
  if (status === 404) return {status: 'not-ready'}

  const manifest = status === 200 ? manifestIn(text) : null

  if (!manifest) return {status: 'failed'}

  const {shell, bundles} = manifest

  const files: Download[] = []

  for (const name of FILE_NAMES) {
    const sha256 = shell.files[name]

    if (sha256 === undefined) return {status: 'not-ready'}

    files.push({name, url: `${RELEASES}/${shell.tag}/${name}`, sha256})
  }

  return {
    status: 'ready',
    version: newestVersion(bundles.map(({version}) => version)),
    files,
  }
}

const STATUS_TEXT = {
  failed:
    'Couldn’t find the downloads. Check your internet connection, then reload this page. If that doesn’t help, come back later.',
  'not-ready':
    'Unimatrix Zero isn’t ready to download yet. Please come back soon.',
}

const OTHER_DEVICE =
  'Unimatrix Zero runs on Mac, Windows and Linux computers. Open this page on one of them to install it.'

export function statusText({status}: Downloads, os: Os | null) {
  if (status !== 'ready') return STATUS_TEXT[status]

  return os === null ? OTHER_DEVICE : ''
}
