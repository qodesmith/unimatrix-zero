import type {AppEvent} from '@uz/contract/events'

import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {createEventFeed} from './event-feed'

const snapshot = fromPartial<AppEvent>({type: 'SNAPSHOT'})
const change = fromPartial<AppEvent>({type: 'TREE_DELETED'})

function feedFromMain() {
  let asks = 0

  const feed = createEventFeed(() => {
    asks++
  })

  function listen() {
    const heard: AppEvent['type'][] = []
    const stop = feed.subscribe(event => heard.push(event.type))

    return {heard, stop}
  }

  return {...feed, listen, asks: () => asks}
}

it('asks main once for the listeners that start together, and gives each the state', () => {
  const feed = feedFromMain()
  const first = feed.listen()
  const second = feed.listen()

  expect(feed.asks()).toBe(1)
  feed.deliver(snapshot)
  feed.deliver(change)

  expect(first.heard).toEqual(['SNAPSHOT', 'TREE_DELETED'])
  expect(second.heard).toEqual(['SNAPSHOT', 'TREE_DELETED'])
})

it('gives a later listener the current state, without the others getting it again', () => {
  const feed = feedFromMain()
  const early = feed.listen()
  feed.deliver(snapshot)

  const late = feed.listen()
  feed.deliver(change)
  feed.deliver(snapshot)
  feed.deliver(change)

  expect(late.heard).toEqual(['SNAPSHOT', 'TREE_DELETED'])
  expect(early.heard).toEqual(['SNAPSHOT', 'TREE_DELETED', 'TREE_DELETED'])
})

it('keeps a state from the others when the listener that asked for it is gone', () => {
  const feed = feedFromMain()
  const early = feed.listen()
  feed.deliver(snapshot)

  feed.listen().stop()
  feed.deliver(snapshot)

  expect(early.heard).toEqual(['SNAPSHOT'])
})
