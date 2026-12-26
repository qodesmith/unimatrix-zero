interface Props {
  id?: string
  reply?: {id: string}
  parentReplyId?: string | null
}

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
const calledNames = new Set<string>()

function wasCalled({flags}: Fiber) {
  return flags % 2 === 1
}

function collect(fiber: Fiber | null, into: Rendered[]) {
  for (let one = fiber; one !== null; one = one.sibling) {
    const name = one.type?.name

    if (name !== undefined && wasCalled(one)) {
      into.push({name, props: one.memoizedProps ?? {}})
    }

    if (one.child !== one.alternate?.child) {
      collect(one.child, into)
    }
  }
}

Object.assign(globalThis, {
  __REACT_DEVTOOLS_GLOBAL_HOOK__: {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onCommitFiberUnmount: () => undefined,
    onCommitFiberRoot: (_renderer: number, root: {current: Fiber}) => {
      const called: Rendered[] = []
      collect(root.current, called)

      for (const one of called) {
        calledNames.add(one.name)
        log?.push(one)
      }
    },
  },
})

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

export function hasBeenCalled(name: string) {
  return calledNames.has(name)
}
