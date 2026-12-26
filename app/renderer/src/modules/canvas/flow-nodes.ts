import type {
  CanvasBox,
  CanvasLayout,
  CanvasLayoutNode,
  Size,
} from './canvas-layout'
import type {Edge, Node} from '@xyflow/react'

export type Stem = 'none' | 'plain' | 'on-thread'

export type TurnNode = Node<{box: CanvasBox; stem: Stem}, CanvasBox['kind']>

type LayoutEdge = CanvasLayout['edges'][number]

type ThreadTurnIds = ReadonlySet<string>

function isOnThread(edge: LayoutEdge, thread: ThreadTurnIds) {
  return thread.has(edge.source) && thread.has(edge.target)
}

function promptOf(box: CanvasBox) {
  return box.kind === 'reply' ? null : box.prompt
}

function replyOf(box: CanvasBox) {
  return box.kind === 'prompt' ? null : box.reply
}

function sameBox(a: CanvasBox, b: CanvasBox) {
  return (
    a.kind === b.kind &&
    promptOf(a) === promptOf(b) &&
    replyOf(a) === replyOf(b)
  )
}

function nodeAfter(
  last: TurnNode | undefined,
  {position, ...box}: CanvasLayoutNode,
  stem: Stem,
  measured: Size | undefined
): TurnNode {
  const sameData = last?.data.stem === stem && sameBox(last.data.box, box)

  if (
    sameData &&
    last.measured === measured &&
    last.position.x === position.x &&
    last.position.y === position.y
  ) {
    return last
  }

  return {
    id: box.id,
    type: box.kind,
    position,
    data: sameData ? last.data : {box, stem},
    measured,
    draggable: false,
    selectable: false,
  }
}

function byId<T extends {id: string}>(all: readonly T[]) {
  return new Map(all.map(one => [one.id, one]))
}

/**
 * React Flow renders a box again whenever its node is a new object, so a node
 * or an edge that nothing changed stays the object it was.
 */
export function createFlowNodes() {
  let lastNodes = new Map<string, TurnNode>()
  let lastEdges = new Map<string, Edge>()

  function nodesOf(
    {nodes, edges}: CanvasLayout,
    measured: Record<string, Size>,
    thread: ThreadTurnIds
  ): TurnNode[] {
    const sources = new Set<string>()
    const threadSources = new Set<string>()

    for (const edge of edges) {
      sources.add(edge.source)

      if (isOnThread(edge, thread)) threadSources.add(edge.source)
    }

    function stemOf(node: CanvasLayoutNode): Stem {
      if (node.kind !== 'reply' || !sources.has(node.id)) return 'none'

      return threadSources.has(node.id) ? 'on-thread' : 'plain'
    }

    const next = nodes.map(node =>
      nodeAfter(lastNodes.get(node.id), node, stemOf(node), measured[node.id])
    )

    lastNodes = byId(next)

    return next
  }

  function edgesOf({edges}: CanvasLayout, thread: ThreadTurnIds): Edge[] {
    const next = edges.map((edge): Edge => {
      const highlighted = isOnThread(edge, thread)
      const zIndex = highlighted ? 1 : 0
      const last = lastEdges.get(edge.id)

      if (last?.zIndex === zIndex) return last

      return {
        ...edge,
        type: 'smoothstep',
        className: highlighted ? 'on-thread' : undefined,
        zIndex,
      }
    })

    lastEdges = byId(next)

    return next
  }

  return {nodesOf, edgesOf}
}
