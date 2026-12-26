/** React's own record of a component on screen, by the fields read here. */
interface Fiber {
  type: unknown
  flags: number
  memoizedProps: Record<string, unknown> | null
  alternate: Fiber | null
  child: Fiber | null
  sibling: Fiber | null
}

/** React's flag on a component it called in the commit. */
const RENDERED = 1

export interface Rendered {
  name: string
  props: Record<string, unknown>
}

let log: Rendered[] | null = null

function nameOf(type: unknown): string | null {
  return typeof type === 'function' ? type.name : null
}

function collect(fiber: Fiber | null, into: Rendered[]) {
  for (let one = fiber; one !== null; one = one.sibling) {
    const name = nameOf(one.type)

    if (name !== null && (one.flags & RENDERED) !== 0) {
      into.push({name, props: one.memoizedProps ?? {}})
    }

    // React keeps the same children under a component it skipped whole.
    if (one.alternate === null || one.child !== one.alternate.child) {
      collect(one.child, into)
    }
  }
}

/**
 * React DOM looks for this hook once, as it loads, so a test imports this
 * module through `vi.hoisted`, before anything that imports React DOM.
 */
Object.assign(globalThis, {
  __REACT_DEVTOOLS_GLOBAL_HOOK__: {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onCommitFiberUnmount: () => undefined,
    onCommitFiberRoot: (_renderer: number, root: {current: Fiber}) => {
      if (log !== null) collect(root.current, log)
    },
  },
})

/** Every component React called while `act` ran. */
export async function rendersDuring(act: () => Promise<void>) {
  const during: Rendered[] = []
  log = during

  try {
    await act()
  } finally {
    log = null
  }

  return during
}
