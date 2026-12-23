import {DiagnosticEntrySchema} from '@uz/contract/diagnostics'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

const MarkerSchema = z.strictObject({
  launchedAt: z.iso.datetime(),
  appVersion: DiagnosticEntrySchema.shape.appVersion,
  settings: DiagnosticEntrySchema.shape.settings,
})

export type Launch = z.infer<typeof MarkerSchema>

function markerOf(folder: string) {
  return path.join(folder, 'launch.json')
}

function readMarker(file: string): Launch | null {
  try {
    return (
      MarkerSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8'))).data ??
      null
    )
  } catch {
    return null
  }
}

export function replaceMarker(folder: string, launch: Launch): Launch | null {
  const file = markerOf(folder)
  const unclean = readMarker(file)

  writeMarker(folder, launch)

  return unclean
}

export function writeMarker(folder: string, launch: Launch) {
  const file = markerOf(folder)
  const temporary = `${file}.tmp`

  fs.writeFileSync(temporary, JSON.stringify(launch))
  fs.renameSync(temporary, file)
}

export function removeMarker(folder: string) {
  fs.rmSync(markerOf(folder), {force: true})
}
