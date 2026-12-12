import type {Theme} from '@uz/contract/theme'
import type {BrowserWindow, NativeTheme, Session, WebContents} from 'electron'

import {fromPartial} from '@total-typescript/shoehorn'
import {hearth} from '@uz/contract/theme'
import {expect, it, vi} from 'vitest'

import {followTheme, hardenSession, lockWebRtc, showWhenReady} from './main'

function fakeSession() {
  return {
    on: vi.fn<Session['on']>(),
    webRequest: {onBeforeRequest: vi.fn<() => void>()},
    setPermissionRequestHandler: vi.fn<() => void>(),
    setPermissionCheckHandler: vi.fn<() => void>(),
    setProxy: vi.fn<Session['setProxy']>(async () => {}),
  }
}

it('hands the session a proxy on a closed loopback port', () => {
  const session = fakeSession()

  hardenSession(fromPartial<Session>(session), [])

  expect(session.setProxy).toHaveBeenCalledWith({
    mode: 'fixed_servers',
    proxyRules: 'http://127.0.0.1:9',
  })
})

it('lets WebRTC send nothing but through the proxy', () => {
  const contents = {
    setWebRTCIPHandlingPolicy:
      vi.fn<WebContents['setWebRTCIPHandlingPolicy']>(),
  }

  lockWebRtc(fromPartial<WebContents>(contents))

  expect(contents.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith(
    'disable_non_proxied_udp'
  )
})

function fakeWindow() {
  const fired = new Map<string, () => void>()

  const window = {
    show: vi.fn<() => void>(),
    once: vi.fn<(event: string, listener: () => void) => void>(
      (event, listener) => {
        fired.set(event, listener)
      }
    ),
    webContents: {
      once: vi.fn<(event: string, listener: () => void) => void>(
        (event, listener) => {
          fired.set(event, listener)
        }
      ),
    },
  }

  return {window, fire: (event: string) => fired.get(event)?.()}
}

it('shows the window on Linux once the page has loaded, with no first paint', () => {
  const {window, fire} = fakeWindow()

  showWhenReady(fromPartial<BrowserWindow>(window), 'linux')
  fire('did-finish-load')

  expect(window.show).toHaveBeenCalledOnce()
})

it('keeps the window hidden on a Mac until its first paint', () => {
  const {window, fire} = fakeWindow()

  showWhenReady(fromPartial<BrowserWindow>(window), 'darwin')
  fire('did-finish-load')

  expect(window.show).not.toHaveBeenCalled()

  fire('ready-to-show')

  expect(window.show).toHaveBeenCalledOnce()
})

it('darkens the title bar, menus and dialogs around a dark-only Theme in light mode', () => {
  const native: Pick<NativeTheme, 'themeSource'> = {themeSource: 'light'}

  const ocean: Theme = {
    version: 1,
    name: 'Ocean',
    dark: {background: '#0b1622', foreground: '#dce7f2', primary: '#4fa3e0'},
  }

  followTheme(ocean, 'light', native)

  expect(native.themeSource).toBe('dark')
})

it('leaves the title bar, menus and dialogs to the Mode when the Theme has both sets', () => {
  const native: Pick<NativeTheme, 'themeSource'> = {themeSource: 'light'}

  followTheme(hearth, 'system', native)

  expect(native.themeSource).toBe('system')
})
