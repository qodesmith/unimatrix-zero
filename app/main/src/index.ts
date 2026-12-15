import type {Database} from '#modules/database/main'
import type {ProviderId} from '@uz/contract/providers'
import type {BrowserWindow} from 'electron'

import {createAdminAsks} from '#modules/admin-asks/main'
import {replyRunningAt, startAdminCommands} from '#modules/admin-commands/main'
import {
  hmrOrigin,
  originOf,
  proxyDevServer,
  registerAppSchemes,
  serveBundle,
  serveFiles,
} from '#modules/app-protocol/main'
import {createAttachments} from '#modules/attachments/main'
import {bundleFolders} from '#modules/bundle-folders/main'
import {registerCommandChannel} from '#modules/commands/main'
import {createConnections} from '#modules/connections/main'
import {dataFolderOf, openAppData} from '#modules/database/main'
import {createDesktop} from '#modules/desktop/main'
import {fakeDownload, readDevRun} from '#modules/dev/main'
import {writeProgramFolders} from '#modules/developer-folder/main'
import {startDiskSpace} from '#modules/disk-space/main'
import {createDroppedFiles} from '#modules/dropped-files/main'
import {
  extractionSession,
  extractionWindows,
} from '#modules/extraction-window/main'
import {runExtraction} from '#modules/extraction/main'
import {createGitProgram, gitNewsEvent} from '#modules/git-program/main'
import {utilityHost} from '#modules/host-process/main'
import {createHub, registerSubscribeChannel} from '#modules/hub/main'
import {createLayout} from '#modules/layout/main'
import {readLoginEnvironment, readVariable} from '#modules/login-shell/main'
import {createMcp} from '#modules/mcp-servers/main'
import {createProviderHosts} from '#modules/provider-hosts/main'
import {createRemoteImages} from '#modules/remote-images/main'
import {createSearch} from '#modules/search/main'
import {createSessions} from '#modules/sessions/main'
import {createSettings} from '#modules/settings/main'
import {createSkills} from '#modules/skills/main'
import {createSystemPrompts} from '#modules/system-prompts/main'
import {createThemes} from '#modules/themes/main'
import {createTitles} from '#modules/titles/main'
import {
  clearCopies,
  createTreeFiles,
  storesFolderOf,
  treesFolderOf,
  workingCopiesFolderOf,
} from '#modules/tree-files/main'
import {createTreeRows, createTrees} from '#modules/trees/main'
import {createTurns} from '#modules/turns/main'
import {
  adminFolderFor,
  adminSystemFor,
  deleteKeychainItem,
  downloadAgain,
  gitTargetFor,
  needsNewerLinux,
  providersFolderOf,
  removeProviderFiles,
  signInRequestFor,
  thisMachine,
} from '#modules/vendor-programs/main'
import {
  createWindow,
  followTheme,
  hardenSession,
  isTopLevelAppFrame,
  openLink,
  setAppMenu,
} from '#modules/window/main'
import {compactionSettingsFor} from '@uz/contract/settings'
import {getProgramReady} from '@uz/vendor-program'
import {app, dialog, ipcMain, protocol, session} from 'electron'
import {randomUUID} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

import {createDataTools} from './data-tools'
import {listenForOpenedFiles} from './opened-files'

const dev = readDevRun(process.env)

const bundle = bundleFolders(import.meta.dirname)

// Electron's default opens a modal dialog that main waits behind.
process.on('uncaughtException', error => {
  process.stderr.write(`Uncaught: ${error.stack ?? String(error)}\n`)
})

app.setName('Unimatrix Zero')

registerAppSchemes()

function openWindow(db: Database) {
  const loginEnvironment = readLoginEnvironment(process.env, process.platform)
  const windowSession = session.defaultSession
  hardenSession(windowSession, dev ? [hmrOrigin({port: dev.vitePort})] : [])

  const url = dev
    ? proxyDevServer(protocol, {
        port: dev.vitePort,
        scriptNonce: dev.scriptNonce,
      })
    : serveBundle(protocol, bundle.rendererDist)

  function fromAppWindow(event: Parameters<typeof isTopLevelAppFrame>[0]) {
    return isTopLevelAppFrame(event, url)
  }

  function followChosenTheme() {
    const {themeId, themeMode} = settings.read()
    followTheme(themes.chosen(themeId), themeMode)
  }

  const settings = createSettings(db, followChosenTheme)
  const systemPrompts = createSystemPrompts(db, settings)
  const layout = createLayout(db)

  const hub = createHub(() => ({
    type: 'SNAPSHOT',
    app: {version: app.getVersion()},
    replies: turns.streaming(),
    approvals: turns.waitingApprovals(),
    adminAsks: adminAsks.waiting(),
    ...connections.snapshot(),
    lastModel: turns.lastModel(),
    settings: settings.read(),
    systemPrompts: systemPrompts.list(),
    themes: themes.list(),
    ...mcp.snapshot(),
    skills: skills.list(),
    layout: layout.read(),
    disk: diskSpace.current(),
  }))

  const mcp = createMcp({
    db,
    publish: hub.publish,
    home: os.homedir(),
    environment: loginEnvironment,
    platform: process.platform,
    vendorProgramFor: provider => signInRequestFor(provider, machine),
    signIn: async (provider, request) =>
      hosts.mcpSignIn(provider, request, openLink),
    cancelSignIn: (provider, id) => hosts.cancelMcpSignIn(provider, id),
    readyProviders: () => connections.readyProviders(),
    checkStatus: (provider, request) =>
      hosts.send(provider, {type: 'mcp.check', request}),
  })

  let appWindow: BrowserWindow | null = null
  const desktop = createDesktop(() => appWindow)
  const themes = createThemes(db, desktop, followChosenTheme)
  followChosenTheme()

  const skills = createSkills({
    db,
    home: os.homedir(),
    environment: loginEnvironment,
    pickFolder: async label => desktop.pickFolder(label),
    publish: hub.publish,
    mcp,
    onTreeChanged: treeId => treeRows.turnsChanged(treeId),
    now: () => new Date(),
  })

  const adminAsks = createAdminAsks({
    publish: hub.publish,
    newId: randomUUID,
  })

  const sessions = createSessions(db, (provider, sessionId, uuids) =>
    turns.hostSessionAppended(provider, sessionId, uuids)
  )

  const attachmentsDir = path.join(app.getPath('userData'), 'attachments')

  const treeAttachmentsDir = path.join(
    app.getPath('userData'),
    'tree-attachments'
  )

  const droppedFiles = createDroppedFiles()

  const openExtraction = extractionWindows(
    extractionSession(bundle.extractorDist),
    bundle.extractionPreloadPath
  )

  const attachments = createAttachments({
    db,
    dir: attachmentsDir,
    links: treeAttachmentsDir,
    droppedPath: droppedFiles.pathOf,
    extract: async bytes => runExtraction(bytes, openExtraction),
  })

  const trees = createTrees(db)
  attachments.makeTreeLinks(trees.list().map(({id}) => id))
  const treeRows = createTreeRows(trees, hub.publish)

  const diskSpace = startDiskSpace(app.getPath('userData'), trees, hub.publish)

  const hosts = createProviderHosts({
    spawn: utilityHost(bundle.hostsDist, dev?.fakeProvider ? ['--fake'] : []),
    loginPath: loginEnvironment.then(env => readVariable(env, 'PATH')),
    onReplyEvent: (provider, event) => {
      if (event.type === 'TOOL_RESULT') {
        adminAsks.commandEnded(event.replyId, event.toolCallId)
      }

      turns.hostEvent(provider, event)
    },
    onPromptRecorded: (provider, recorded) =>
      turns.hostPromptRecorded(provider, recorded),
    onPromptDropped: (provider, dropped) =>
      turns.hostPromptDropped(provider, dropped),
    onSessionCut: (provider, cut) => turns.hostSessionCut(provider, cut),
    onReplyRecorded: (provider, recorded) =>
      turns.hostRecorded(provider, recorded),
    onSessionStore: sessions.handle,
    onSignInUpdate: (provider, update) =>
      connections.applySignInUpdate(provider, update),
    onModels: (provider, models) => connections.applyModels(provider, models),
    onSandbox: (...probed) => connections.applySandbox(...probed),
    onCapabilities: (provider, capabilities) =>
      connections.applyCapabilities(provider, capabilities),
    onStatus: (provider, status) => {
      connections.applyHostStatus(provider, status)

      if (status === 'ready') hostReady(provider)
    },
    onMcpServerStatus: mcp.statusChanged,
    onCrash: provider => {
      turns.hostCrashed(provider)
      connections.hostCrashed(provider)
    },
  })

  const machine = thisMachine(app.getPath('userData'))

  const adminCommands = startAdminCommands({
    arch: machine.arch,
    folder: adminFolderFor(machine),
    system: adminSystemFor(machine, bundle.adminExes),
    ask: async request => adminAsks.ask(request),
    replyAt: folder =>
      replyRunningAt(turns.streaming(), treeFiles.folderOfReply, folder),
  })

  const gitTarget = gitTargetFor(machine)
  writeProgramFolders(machine, gitTarget, bundle.gitExes)

  const gitProgram = createGitProgram({
    target: gitTarget,
    needsNewerLinux: needsNewerLinux(machine),
    getProgramReady,
    tell: (news, noSpace) => hub.publish(gitNewsEvent(news, noSpace)),
  })

  const copiesDir = path.join(machine.userData, 'file-copies')
  clearCopies(copiesDir)

  const treeFiles = createTreeFiles({
    db,
    userData: machine.userData,
    tempDir: copiesDir,
    desktop,
    publish: hub.publish,
    onFailure: ({message}) => {
      process.stderr.write(`The Tree’s files: ${message}\n`)
    },
    gitProgram: gitProgram.program,
    onWaitingForGit: () => gitProgram.snapshotWaited(),
    onFolderChanged: treeRows.turnsChanged,
  })

  serveFiles(protocol, {
    attachment: id => attachments.original(id),
    treeFile: async id => treeFiles.servedFile(id),
    appOrigin: originOf(url),
  })

  const titles = createTitles({
    trees,
    turnsOf: treeId => turns.list(treeId),
    runOneShot: async (provider, request) =>
      hosts.runOneShot(provider, request),
    vendorProgramFor: provider => signInRequestFor(provider, machine),
    publish: hub.publish,
  })

  // Before any host starts, so a Reply left streaming is marked interrupted.
  const turns = createTurns({
    db,
    publish: hub.publish,
    hosts: {
      ...hosts,
      signedOut: provider => connections.signedOut(provider),
      wontStart: provider => connections.wontStart(provider),
    },
    vendorProgramFor: provider => signInRequestFor(provider, machine),
    workingCopyFor: treeFiles.claimWorkingCopy,
    onRepliesDeleted: treeFiles.repliesDeleted,
    compactionSettingsFor: provider =>
      compactionSettingsFor(settings.read(), provider),
    permissionMode: () => settings.read().permissionMode,
    platform: process.platform,
    sandboxFolders: {
      hiddenFolders: [
        providersFolderOf(machine.userData),
        storesFolderOf(machine.userData),
        dataFolderOf(machine.userData),
      ],
      treesFolder: treesFolderOf(machine.userData),
      workingCopiesFolder: workingCopiesFolderOf(machine.userData),
    },
    listedModels: provider => connections.models(provider),
    attachmentDirs: {store: attachmentsDir, links: treeAttachmentsDir},
    now: () => new Date(),
    onTurnsChanged: treeRows.turnsChanged,
    onReplyFinished: finished => {
      connections.replyFinished(finished)

      adminAsks.replyEnded(finished.replyId)
      treeRows.replyFinished(finished)
      void treeFiles.replyFinished(finished)
      void titles.replyFinished(finished)
    },
    toolLibrariesFor: (treeId, workingCopy) =>
      skills.forReply(treeId, workingCopy),
  })

  async function downloadGitAgain() {
    if (await gitProgram.tryAgain()) await treeFiles.takeMissedSnapshots()
  }

  // Waits for git, or missed Snapshots would be recorded as waiting.
  void gitProgram.prepare().then(async () => treeFiles.takeMissedSnapshots())

  const connections = createConnections({
    db,
    hosts,
    replies: {
      runningOn: provider => turns.runningOn(provider),
      stopAllOn: (provider, why) => turns.stopAllOn(provider, why),
    },
    removeFiles: async provider =>
      removeProviderFiles(provider, machine, deleteKeychainItem),
    downloadProgram: (provider, signal) =>
      dev?.fakeProvider
        ? fakeDownload(signal)
        : downloadAgain(signInRequestFor(provider, machine).program, signal),
    publish: hub.publish,
    requestFor: provider => {
      const request = signInRequestFor(provider, machine)

      return request.program || dev?.fakeProvider ? request : null
    },
    openExternal: openLink,
    now: () => new Date(),
    onReady: provider => mcp.providerReady(provider),
  })

  app.on('will-quit', () => {
    hosts.stopAll()
    turns.quitting()
    adminCommands.stop()
    treeFiles.stopWatching()
  })

  connections.startConnected()

  const {storage, exports, summaries, archives, restore, forgetting} =
    createDataTools({
      db,
      machine,
      attachmentsDir,
      trees,
      turns,
      treeFiles,
      attachments,
      hosts,
      connections,
      settings,
      systemPrompts,
      themes,
      desktop,
      publish: hub.publish,
      droppedFiles,
    })

  hub.whenConnected(() => restore.windowConnected())

  function hostReady(provider: ProviderId) {
    forgetting.hostReady(provider)
  }

  registerCommandChannel(
    ipcMain,
    event => ({isTopLevelAppFrame: fromAppWindow(event)}),
    {
      now: () => new Date(),
      trees,
      turns,
      adminAsks,
      treeFiles,
      connections,
      attachments,
      exports,
      archives,
      restore,
      storage,
      summaries,
      images: createRemoteImages(globalThis.fetch),
      settings,
      systemPrompts,
      themes,
      mcpServers: mcp.library,
      mcp,
      skills,
      layout,
      search: createSearch(db),
      downloadGitAgain: () => {
        void downloadGitAgain()
      },
      publish: hub.publish,
    }
  )
  droppedFiles.listen(ipcMain, fromAppWindow)
  registerSubscribeChannel(ipcMain, hub, fromAppWindow)

  setAppMenu()
  appWindow = createWindow({
    session: windowSession,
    preloadPath: bundle.preloadPath,
    url,
    packaged: app.isPackaged,
  })
  listenForOpenedFiles(
    app,
    () => appWindow,
    file => restore.systemOpened(file)
  )
}

async function start() {
  await app.whenReady()

  const db = openAppData(
    app.getPath('userData'),
    bundle.migrationsFolder,
    (title, message) => dialog.showErrorBox(title, message)
  )

  if (!db) {
    app.quit()

    return
  }

  openWindow(db)
  // After openWindow's will-quit, which saves Replies still streaming.
  app.on('will-quit', () => db.$client.close())
}

void start()

app.on('window-all-closed', () => app.quit())
