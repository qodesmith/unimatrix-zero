import type {Collection, Tree} from '@uz/contract/trees'

import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {describe, expect, it} from 'vitest'

import {arrangeTrees, nextCollectionName} from './tree-order'

function savedTree(fields: Partial<Tree>): Tree {
  return {
    id: crypto.randomUUID(),
    title: null,
    firstLine: null,
    createdAt: '2026-10-01T12:00:00.000Z',
    lastActiveAt: '2026-10-01T12:00:00.000Z',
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

function collection(name: string): Collection {
  return {id: crypto.randomUUID(), name, createdAt: '2026-11-01T12:00:00.000Z'}
}

function names(trees: readonly Tree[]) {
  return trees.map(tree => tree.title)
}

const bread = savedTree({
  title: 'bread',
  createdAt: '2026-11-03T12:00:00.000Z',
  lastActiveAt: '2026-11-04T12:00:00.000Z',
})

const Apples = savedTree({
  title: 'Apples',
  createdAt: '2026-11-01T12:00:00.000Z',
  lastActiveAt: '2026-11-05T12:00:00.000Z',
})

const cherries = savedTree({
  title: 'cherries',
  createdAt: '2026-11-02T12:00:00.000Z',
  lastActiveAt: '2026-11-03T12:00:00.000Z',
})

const trees = [bread, Apples, cherries]

describe('arrangeTrees', () => {
  it('puts the last active Tree first', () => {
    expect(names(arrangeTrees(trees, [], 'last-active').topLevel)).toEqual([
      'Apples',
      'bread',
      'cherries',
    ])
  })

  it('puts the newest Tree first by date created', () => {
    expect(names(arrangeTrees(trees, [], 'created').topLevel)).toEqual([
      'bread',
      'cherries',
      'Apples',
    ])
  })

  it('sorts by name whatever the case, numbers in order', () => {
    const tenth = savedTree({title: 'Draft 10'})
    const second = savedTree({title: 'Draft 2'})

    expect(
      names(arrangeTrees([tenth, ...trees, second], [], 'name').topLevel)
    ).toEqual(['Apples', 'bread', 'cherries', 'Draft 2', 'Draft 10'])
  })

  it('names an untitled Tree by its first line when sorting by name', () => {
    const untitled = savedTree({firstLine: 'banana bread'})

    expect(
      arrangeTrees([untitled, ...trees], [], 'name').topLevel.map(
        tree => tree.id
      )
    ).toEqual([Apples.id, untitled.id, bread.id, cherries.id])
  })

  it('puts Trees under their Collection, sorted within it', () => {
    const fruit = collection('Fruit')

    const inFruit = [
      {...cherries, collectionId: fruit.id},
      {...Apples, collectionId: fruit.id},
    ]

    const {collections, topLevel} = arrangeTrees(
      [bread, ...inFruit],
      [fruit],
      'last-active'
    )

    expect(
      collections.map(entry => [entry.collection.name, names(entry.trees)])
    ).toEqual([['Fruit', ['Apples', 'cherries']]])
    expect(names(topLevel)).toEqual(['bread'])
  })

  it('lists Collections by name, an empty one included', () => {
    const {collections} = arrangeTrees(
      trees,
      [collection('work'), collection('Errands'), collection('Recipes')],
      'last-active'
    )

    expect(collections.map(entry => entry.collection.name)).toEqual([
      'Errands',
      'Recipes',
      'work',
    ])
  })

  it('keeps a Tree whose Collection is gone at the top level', () => {
    const orphan = {...bread, collectionId: crypto.randomUUID()}

    expect(names(arrangeTrees([orphan], [], 'last-active').topLevel)).toEqual([
      'bread',
    ])
  })
})

describe('nextCollectionName', () => {
  it('numbers a new Collection past the names taken', () => {
    expect(nextCollectionName([])).toBe('New Collection')
    expect(
      nextCollectionName([
        collection('New Collection'),
        collection('New Collection 2'),
      ])
    ).toBe('New Collection 3')
  })
})
