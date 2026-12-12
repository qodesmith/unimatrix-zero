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
import {saving} from './saving'

export type {ExportSource, OutlineBranch} from './markdown'

export {outlineTree, outlineUnits, safeName, threadTurns} from './markdown'

export {saving} from './saving'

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

/** How an Export or a Summary dates itself. */
export function longDate(at: Date) {
  return DATE.format(at)
}

const CodeSchema = z.object({code: z.string()})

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
  async function sourceOf(treeId: string): Promise<ExportSource | null> {
    const tree = trees.get(treeId)

    if (!tree) return null

    const {prompts, replies} = turns.list(treeId)

    return {
      title: treeName(tree),
      date: longDate(new Date(tree.createdAt)),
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

    await saving('Export', async () => fs.writeFile(target, markdown))

    return {saved: true}
  }

  async function saveFolder(folder: string, files: ExportFile[]) {
    const parent = await desktop.pickFolder('Save Here')

    if (parent === null) return {saved: false}

    await saving('Export', async () => {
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
    source: sourceOf,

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
