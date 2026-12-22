import type {Handlers} from './handlers'

type DiagnosticsCommand = `diagnostics.${string}`

export const diagnosticsHandlers = {
  'diagnostics.copy': async (_command, {diagnostics, clipboard}) => {
    await clipboard.writeText(diagnostics.text())

    return {}
  },

  'diagnostics.export': async (_command, {diagnostics, desktop}) => {
    const file = await desktop.pickSaveFile('Unimatrix Zero diagnostics.json')

    if (file === null) return {saved: false}

    await diagnostics.save(file)

    return {saved: true}
  },

  'diagnostics.clear': (_command, {diagnostics}) => {
    diagnostics.clear()

    return {}
  },

  'diagnostics.record': (
    {type: _type, treeId, chatOpen, ...error},
    {diagnostics}
  ) => {
    diagnostics.recordWindowError(error, {treeId, chatOpen})

    return {}
  },

  'diagnostics.dismiss-crash': (_command, {diagnostics, publish}) => {
    diagnostics.dismissCrash()
    publish({type: 'CRASH_CHANGED', crash: null})

    return {}
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, DiagnosticsCommand>>
