export interface Desktop {
  platform: NodeJS.Platform
  editor: () => string | null
  openWithDefaultApp: (file: string) => Promise<void>
  openInBrowser: (file: string) => Promise<void>
  openInEditor: (file: string) => Promise<void>
  quickLook: (file: string, name: string) => void
  reveal: (file: string) => void
  pickSaveFile: (defaultName: string) => Promise<string | null>
  pickFolder: (buttonLabel: string) => Promise<string | null>
  pickFile: (filter: {
    name: string
    extensions: string[]
  }) => Promise<string | null>
  thumbnail: (file: string) => Promise<string | null>
}
