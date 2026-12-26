export interface MachineState {
  status: string
}

export interface MachineEvent {
  type: string
}

/** Never mutate the state: a mutated one returned reads as unchanged. */
export type Transitions<S extends MachineState, E extends MachineEvent> = {
  [K in S['status']]: {
    [T in E['type']]?: (
      state: Extract<S, {status: K}>,
      event: Extract<E, {type: T}>
    ) => S
  }
}

type Handler<S, E> = {bivariant(state: S, event: E): S}['bivariant']

type Table<S, E> = Record<string, Record<string, Handler<S, E> | undefined>>

function shallowEqual(a: MachineState, b: MachineState) {
  const before = Object.entries(a)
  const after = new Map(Object.entries(b))

  return (
    before.length === after.size &&
    before.every(
      ([key, value]) => after.has(key) && Object.is(after.get(key), value)
    )
  )
}

export function machine<S extends MachineState, E extends MachineEvent>(
  transitions: Transitions<S, E>
) {
  const table: Table<S, E> = transitions

  return function transition(state: S, event: E) {
    const row = Object.hasOwn(table, state.status)
      ? table[state.status]
      : undefined

    const handler =
      row && Object.hasOwn(row, event.type) ? row[event.type] : undefined

    if (!handler) return state

    const next = handler(state, event)

    return shallowEqual(state, next) ? state : next
  }
}
