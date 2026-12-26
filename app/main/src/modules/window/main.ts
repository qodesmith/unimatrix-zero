import type {ThemeMode} from '@uz/contract/settings'
import type {Theme} from '@uz/contract/theme'
import type {NativeTheme, Session, WebContents, WebPreferences} from 'electron'

import {onlySet} from '@uz/contract/theme'
import {BrowserWindow, clipboard, Menu, nativeTheme, shell} from 'electron'

import {isAppUrl} from './app-url'
import {offerContextMenu} from './context-menu'
import {isOpenableExternally} from './link-rule'
import {menuTemplate} from './menu'

export {isTopLevelAppFrame} from './app-url'

interface WindowOptions {
  session: Session
  preloadPath: string
  url: string
  packaged: boolean
}

export const LOCKED_DOWN_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  webviewTag: false,
  plugins: false,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,
  enableBlinkFeatures: '',
  navigateOnDragDrop: false,
  spellcheck: false,
  zoomFactor: 1,
} as const satisfies WebPreferences

export function createWindow({
  session,
  preloadPath,
  url,
  packaged,
}: WindowOptions): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 768,
    minHeight: 480,
    useContentSize: true,
    show: false,
    title: 'Unimatrix Zero',
    webPreferences: {
      ...LOCKED_DOWN_PREFERENCES,
      session,
      preload: preloadPath,
      devTools: !packaged,
    },
  })

  lockNavigation(window.webContents, url)
  lockWebRtc(window.webContents)
  offerContextMenu(
    window.webContents,
    items => Menu.buildFromTemplate(items).popup({window}),
    async text => clipboard.writeText(text)
  )
  showWhenReady(window, process.platform)
  void window.loadURL(url)

  return window
}

/** On Wayland a hidden window never paints, so `ready-to-show` never fires. */
export function showWhenReady(
  window: BrowserWindow,
  platform: NodeJS.Platform
) {
  window.once('ready-to-show', () => window.show())

  if (platform === 'linux') {
    window.webContents.once('did-finish-load', () => window.show())
  }
}

function lockNavigation(contents: WebContents, appUrl: string) {
  function divert(details: {preventDefault: () => void}, target: string) {
    if (isAppUrl(target, appUrl)) return
    details.preventDefault()
    openLink(target)
  }

  contents.on('will-navigate', divert)
  contents.on('will-redirect', divert)
  contents.setWindowOpenHandler(({url}) => {
    openLink(url)

    return {action: 'deny'}
  })
  contents.on('will-attach-webview', event => event.preventDefault())
}

export function lockWebRtc(contents: WebContents) {
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
}

export function setAppMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(menuTemplate(process.platform))
  )
}

export function followTheme(
  theme: Theme,
  mode: ThemeMode,
  native: Pick<NativeTheme, 'themeSource'> = nativeTheme
) {
  native.themeSource = onlySet(theme) ?? mode
}

export function openLink(url: string) {
  if (isOpenableExternally(url)) void shell.openExternal(url)
}

export function hardenSession(session: Session, allowedOrigins: string[]) {
  // The CSP and request filter miss WebRTC; this closed-port proxy blocks it.
  void session.setProxy({
    mode: 'fixed_servers',
    proxyRules: 'http://127.0.0.1:9',
  })
  session.on('will-download', event => event.preventDefault())
  session.webRequest.onBeforeRequest(
    {urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*']},
    (details, callback) => {
      callback({cancel: !allowedOrigins.includes(new URL(details.url).origin)})
    }
  )
  session.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write')
  })
  session.setPermissionCheckHandler(
    (_contents, permission) => permission === 'clipboard-sanitized-write'
  )
}
