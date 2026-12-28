import type {DownloadProgress} from '@uz/contract/providers'

import {setTimeout as wait} from 'node:timers/promises'

declare const __UZ_DEV__: boolean

export interface DevRun {
  vitePort: number
  scriptNonce: string
  fakeProvider: boolean
}

export function readDevRun(env: NodeJS.ProcessEnv): DevRun | null {
  if (!__UZ_DEV__ || env.UZ_DEV !== '1') return null
  const vitePort = Number(env.UZ_DEV_VITE_PORT)
  const scriptNonce = env.UZ_DEV_NONCE ?? ''

  if (!vitePort || !scriptNonce) {
    throw new Error('UZ_DEV=1 needs UZ_DEV_VITE_PORT and UZ_DEV_NONCE')
  }

  return {
    vitePort,
    scriptNonce,
    fakeProvider: env.UZ_DEV_FAKE === '1',
  }
}

const FAKE_PROGRAM_BYTES = 100 * 1024 * 1024

export async function* fakeDownload(
  signal: AbortSignal
): AsyncGenerator<DownloadProgress> {
  for (let percent = 0; percent <= 100; percent += 5) {
    yield {
      receivedBytes: (FAKE_PROGRAM_BYTES / 100) * percent,
      totalBytes: FAKE_PROGRAM_BYTES,
    }
    await wait(100, undefined, {signal})
  }
}

export const fakeUpdate = {
  version: '99.0.0',
  hasPrograms: async () => true,
  async download(onPercent: (percent: number) => void) {
    for (let percent = 0; percent <= 100; percent += 5) {
      onPercent(percent)
      await wait(150)
    }
  },
}
