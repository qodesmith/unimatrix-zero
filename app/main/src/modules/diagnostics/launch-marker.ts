import {DiagnosticEntrySchema} from '@uz/contract/diagnostics'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

const MarkerSchema = z.strictObject({
  launchedAt: z.iso.datetime(),
  appVersion: DiagnosticEntrySchema.shape.appVersion,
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

/**
 * Marks this launch, and answers the launch before it when that one never
 * quit cleanly: a quit removes its marker.
 */
export function replaceMarker(folder: string, launch: Launch): Launch | null {
  const file = markerOf(folder)
  const unclean = readMarker(file)

  fs.writeFileSync(file, JSON.stringify(launch))

  return unclean
}

export function removeMarker(folder: string) {
  fs.rmSync(markerOf(folder), {force: true})
}
