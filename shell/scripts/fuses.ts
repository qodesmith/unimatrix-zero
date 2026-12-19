import type {FuseConfig} from '@electron/fuses'

import {FuseV1Options, FuseVersion, flipFuses} from '@electron/fuses'

/**
 * Every fuse Electron has, set on purpose (ADR 0014). `strictlyRequireAllFuses`
 * fails the build when an Electron upgrade adds one this list doesn't set.
 */
export const FUSES = {
  version: FuseVersion.V1,
  strictlyRequireAllFuses: true,
  // Nothing may run code as the app and inherit its macOS privacy grants.
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  // The shell's own `app.asar` must match the hash the build embedded.
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  // Off: it keeps its key in the macOS Keychain, and the app keeps no
  // secrets and uses no Keychain (ADR 0006).
  [FuseV1Options.EnableCookieEncryption]: false,
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
  // The window never loads `file://` (ADR 0014).
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  // Electron's default, which WebAssembly's speed relies on.
  [FuseV1Options.WasmTrapHandlers]: true,
} satisfies FuseConfig

/**
 * `electron` is the `.app` on macOS and the executable elsewhere. Flipped
 * before electron-builder signs, so the ad-hoc signature covers the change.
 */
export async function flipAllFuses(electron: string) {
  await flipFuses(electron, FUSES)
}
