import type {Desktop, TreeFiles} from '#modules/tree-files/main'
import type {Trees} from '#modules/trees/main'
import type {Turns} from '#modules/turns/main'
import type {ExportSource} from './markdown'
import type {
  ExportFile,
  ExportFormat,
  ExportOptions,
} from '@uz/contract/commands'
import type {Model, ProviderId} from '@uz/contract/providers'

import {modelName} from '@uz/contract/providers'
import {treeName} from '@uz/contract/trees'
import fs from 'node:fs/promises'
import path from 'node:path'
import {z} from 'zod'

import {exportFiles} from './markdown'

export interface ExportsDeps {
  trees: Pick<Trees, 'get'>
  turns: Pick<Turns, 'list'>
  treeFiles: Pick<TreeFiles, 'withChangedFiles'>
  listedModels: (provider: ProviderId) => Model[]
  desktop: Pick<Desktop, 'pickSaveFile' | 'pickFolder'>
  systemPromptText: (id: string) => string | null
}

export type Exports = ReturnType<typeof createExports>

const DATE = new Intl.DateTimeFormat('en-US', {dateStyle: 'long'})

const PICK_ANOTHER = 'Pick another place to save it.'

const KnownFailureSchema = z.object({
  code: z.enum(['ENOSPC', 'EACCES', 'EPERM', 'EROFS']),
})

const WRITE_FAILURES: Record<
  z.infer<typeof KnownFailureSchema>['code'],
  string
> = {
  ENOSPC: `The disk is full. Free some space, or ${PICK_ANOTHER.toLowerCase()}`,
  EACCES: `The app isn’t allowed to save there. ${PICK_ANOTHER}`,
  EPERM: `The app isn’t allowed to save there. ${PICK_ANOTHER}`,
  EROFS: `That place can’t be written to. ${PICK_ANOTHER}`,
}

const MessageSchema = z.object({message: z.string()})

const CodeSchema = z.object({code: z.string()})

async function saving(write: () => Promise<void>) {
  try {
    await write()
  } catch (error) {
    const known = KnownFailureSchema.safeParse(error).data
    const message = MessageSchema.safeParse(error).data?.message

    throw new Error(
      known
        ? WRITE_FAILURES[known.code]
        : `The Export couldn’t be saved (${message ?? 'unknown error'}). ${PICK_ANOTHER}`,
      {cause: error}
    )
  }
}

/** A folder already there keeps its files: the Export takes the next free name. */
async function newFolder(parent: string, name: string) {
  for (let n = 1; ; n++) {
    const folder = path.join(parent, n === 1 ? name : `${name} ${n}`)

    try {
      await fs.mkdir(folder)

      return folder
    } catch (error) {
      if (CodeSchema.safeParse(error).data?.code !== 'EEXIST') throw error
    }
  }
}

export function createExports({
  trees,
  turns,
  treeFiles,
  listedModels,
  desktop,
  systemPromptText,
}: ExportsDeps) {
  /** Null when the Tree is gone. */
  async function sourceOf(treeId: string): Promise<ExportSource | null> {
    const tree = trees.get(treeId)

    if (!tree) return null

    const {prompts, replies} = turns.list(treeId)

    return {
      title: treeName(tree),
      date: DATE.format(new Date(tree.createdAt)),
      prompts,
      replies: await treeFiles.withChangedFiles(treeId, replies),
      modelName: (provider, model) => modelName(listedModels(provider), model),
      systemPromptText,
    }
  }

  /** Null when the Tree is gone. */
  async function preview(
    treeId: string,
    format: ExportFormat,
    options: ExportOptions
  ) {
    const source = await sourceOf(treeId)

    return source && exportFiles(source, format, options)
  }

  async function saveFile({name, markdown}: ExportFile) {
    const target = await desktop.pickSaveFile(name)

    if (target === null) return {saved: false}

    await saving(async () => fs.writeFile(target, markdown))

    return {saved: true}
  }

  async function saveFolder(folder: string, files: ExportFile[]) {
    const parent = await desktop.pickFolder('Save Here')

    if (parent === null) return {saved: false}

    await saving(async () => {
      const target = await newFolder(parent, folder)

      try {
        for (const {name, markdown} of files) {
          await fs.writeFile(path.join(target, name), markdown, {flag: 'wx'})
        }
      } catch (error) {
        await fs.rm(target, {recursive: true, force: true})
        throw error
      }
    })

    return {saved: true}
  }

  return {
    preview,

    async save(treeId: string, format: ExportFormat, options: ExportOptions) {
      const built = await preview(treeId, format, options)

      if (!built) return null

      return built.folder === null
        ? saveFile(built.files[0])
        : saveFolder(built.folder, built.files)
    },
  }
}
