import type {Tree} from '@uz/contract/trees'

import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'

export const receivedAt = '2026-10-19T12:00:00.000Z'

export function savedTree(fields: Partial<Tree> = {}): Tree {
  return {
    id: crypto.randomUUID(),
    title: null,
    firstLine: null,
    createdAt: receivedAt,
    lastActiveAt: receivedAt,
    unseenFailure: false,
    collectionId: null,
    systemPrompt: {id: crypto.randomUUID(), text: ''},
    tools: DEFAULT_TREE_TOOLS,
    mcpServerIds: [],
    folderSkills: [],
    pluginSkills: [],
    wholePluginIds: [],
    ownSkills: [],
    setupCommand: null,
    linkedFolder: null,
    permissionMode: null,
    grants: [],
    ...fields,
  }
}
