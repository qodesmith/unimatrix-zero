import {describe, expect, it} from 'vitest'

import {GAPS, layoutCanvas} from './canvas-layout'
import {fakePrompt, fakeReply} from './fake-turns'
import {indexTurns} from './tree'

function forkedTree() {
  const prompts = [
    fakePrompt('P1', null),
    fakePrompt('P2', 'R1'),
    fakePrompt('P3', 'R1'),
    fakePrompt('P4', 'R2'),
    fakePrompt('P5', 'R2'),
    fakePrompt('P6', 'R2'),
  ]

  const replies = [
    fakeReply('R1', 'P1'),
    fakeReply('R2', 'P2'),
    fakeReply('R3', 'P3'),
    fakeReply('R4', 'P4'),
    fakeReply('R5', 'P5'),
    fakeReply('R6', 'P6'),
  ]

  return indexTurns({prompts, replies})
}

const width = 440

function sized(heights: Record<string, number>) {
  return (id: string) => ({width, height: heights[id] ?? 80})
}

function positions(canvasLayout: ReturnType<typeof layoutCanvas>) {
  const byId = new Map(canvasLayout.nodes.map(node => [node.id, node.position]))

  return (id: string) => {
    const position = byId.get(id)

    if (!position) throw new Error(`No node ${id} in the canvas layout`)

    return position
  }
}

describe('vertical', () => {
  const canvasLayout = layoutCanvas(forkedTree(), 'vertical', sized({R1: 300}))
  const pos = positions(canvasLayout)

  it('draws every Prompt and Reply as its own box', () => {
    expect(canvasLayout.nodes.map(node => node.kind).toSorted()).toEqual([
      ...Array.from({length: 6}, () => 'prompt'),
      ...Array.from({length: 6}, () => 'reply'),
    ])
  })

  it('reads top-down: a Turn sits below the one it follows, clear of its height', () => {
    expect(pos('R1').y).toBeGreaterThan(pos('P1').y)
    expect(pos('P2').y).toBeGreaterThanOrEqual(pos('R1').y + 300)
    expect(pos('P2').y).toBe(pos('P3').y)
  })

  it('centers a Fork over its Branches', () => {
    const first = pos('P4').x
    const last = pos('P6').x + width
    expect(pos('R2').x + width / 2).toBeCloseTo((first + last) / 2)
  })
})

describe('horizontal', () => {
  const canvasLayout = layoutCanvas(
    forkedTree(),
    'horizontal',
    sized({P2: 320, P3: 100, P1: 200})
  )

  const pos = positions(canvasLayout)

  it('draws one card per Exchange, holding the Prompt and its Reply', () => {
    expect(canvasLayout.nodes).toHaveLength(6)
    expect(
      canvasLayout.nodes.map(node =>
        node.kind === 'exchange' ? `${node.prompt.id}+${node.reply?.id}` : node
      )
    ).toEqual(expect.arrayContaining(['P1+R1', 'P2+R2', 'P3+R3', 'P6+R6']))
  })

  it('reads left to right, Branches oldest-first from the top, clear of each height', () => {
    expect(pos('P2').x).toBeGreaterThanOrEqual(pos('P1').x + width)
    expect(pos('P2').x).toBe(pos('P3').x)
    expect(pos('P2').y).toBeLessThan(pos('P3').y)
    expect(pos('P3').y).toBeGreaterThanOrEqual(pos('P2').y + 320)
    expect(pos('P4').y).toBeLessThan(pos('P5').y)
    expect(pos('P5').y).toBeLessThan(pos('P6').y)
  })
})

describe('a collapsed Fork', () => {
  const collapsed = new Set(['R2'])

  it('leaves its Branches out, Turns and connections, in both orientations', () => {
    const vertical = layoutCanvas(
      forkedTree(),
      'vertical',
      sized({}),
      collapsed
    )

    expect(vertical.nodes.map(node => node.id).toSorted()).toEqual([
      'P1',
      'P2',
      'P3',
      'R1',
      'R2',
      'R3',
    ])
    expect(
      vertical.edges.map(edge => `${edge.source}>${edge.target}`).toSorted()
    ).toEqual(['P1>R1', 'P2>R2', 'P3>R3', 'R1>P2', 'R1>P3'])

    const horizontal = layoutCanvas(
      forkedTree(),
      'horizontal',
      sized({}),
      collapsed
    )

    expect(horizontal.nodes.map(node => node.id).toSorted()).toEqual([
      'P1',
      'P2',
      'P3',
    ])
    expect(
      horizontal.edges.map(edge => `${edge.source}>${edge.target}`).toSorted()
    ).toEqual(['P1>P2', 'P1>P3'])
  })

  it('takes only its own room, so its sibling Branch moves in beside it', () => {
    const open = positions(layoutCanvas(forkedTree(), 'vertical', sized({})))

    const folded = positions(
      layoutCanvas(forkedTree(), 'vertical', sized({}), collapsed)
    )

    expect(open('P3').x).toBeGreaterThanOrEqual(open('P6').x + width)
    expect(folded('P3').x).toBeLessThan(open('P3').x)
    expect(folded('P3').x - folded('P2').x).toBe(width + GAPS.vertical.branch)
  })
})

const FIRST = '2026-10-19T12:00:02.000Z'

function twoBranches(second: string) {
  return indexTurns({
    prompts: [
      fakePrompt('P1', null),
      fakePrompt('Pb', 'R1', {createdAt: second}),
      fakePrompt('Pa', 'R1', {createdAt: FIRST}),
    ],
    replies: [
      fakeReply('R1', 'P1'),
      fakeReply('Ra', 'Pa'),
      fakeReply('Rb', 'Pb'),
    ],
  })
}

it('orders Branches by when they were started, not by their ids', () => {
  const started = positions(
    layoutCanvas(twoBranches('2026-10-19T12:00:01.000Z'), 'vertical', sized({}))
  )

  expect(started('Pb').x).toBeLessThan(started('Pa').x)

  const tied = positions(
    layoutCanvas(twoBranches(FIRST), 'vertical', sized({}))
  )

  expect(tied('Pa').x).toBeLessThan(tied('Pb').x)
})
