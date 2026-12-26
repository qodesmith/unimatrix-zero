interface Props {
  id?: string
  reply?: {id: string}
  parentReplyId?: string | null
}

/** React's own record of a component on screen, by the fields read here. */
interface Fiber {
  type: {name?: string} | null
  flags: number
  memoizedProps: Props | null
  alternate: Fiber | null
  child: Fiber | null
  sibling: Fiber | null
}

export interface Rendered {
  name: string
  props: Props
}

let log: Rendered[] | null = null

/** React sets a fiber's lowest flag when it called the component. */
function wasCalled({flags}: Fiber) {
  return flags % 2 === 1
}

function collect(fiber: Fiber | null, into: Rendered[]) {
  for (let one = fiber; one !== null; one = one.sibling) {
    const name = one.type?.name

    if (name !== undefined && wasCalled(one)) {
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
