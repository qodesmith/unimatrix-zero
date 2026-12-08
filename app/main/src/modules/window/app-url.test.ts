import {describe, expect, it} from 'vitest'

import {isAppUrl, isTopLevelAppFrame} from './app-url'

const appUrl = 'app://unimatrix-zero/'

describe('isAppUrl', () => {
  it('accepts app://unimatrix-zero/assets/x.js', () => {
    expect(isAppUrl('app://unimatrix-zero/assets/x.js', appUrl)).toBe(true)
  })

  it.each(['app://elsewhere/', 'uzfile://unimatrix-zero/1', 'not a url'])(
    'rejects %j',
    url => {
      expect(isAppUrl(url, appUrl)).toBe(false)
    }
  )
})

describe('isTopLevelAppFrame', () => {
  const mainFrame = {url: appUrl}
  const sender = {mainFrame}

  it('trusts the main frame on the app URL', () => {
    expect(isTopLevelAppFrame({senderFrame: mainFrame, sender}, appUrl)).toBe(
      true
    )
  })

  it('refuses a subframe on the app URL', () => {
    expect(
      isTopLevelAppFrame({senderFrame: {url: appUrl}, sender}, appUrl)
    ).toBe(false)
  })

  it('refuses the main frame on about:blank', () => {
    const frame = {url: 'about:blank'}
    expect(
      isTopLevelAppFrame(
        {senderFrame: frame, sender: {mainFrame: frame}},
        appUrl
      )
    ).toBe(false)
  })
})
