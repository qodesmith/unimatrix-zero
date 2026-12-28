import type {Downloads} from './main'

import fs from 'node:fs'
import path from 'node:path'
import {describe, expect, it} from 'vitest'

import {detectOs, macBuilds, readDownloads, statusText} from './main'

const HASH = 'a'.repeat(64)

const files = {
  'unimatrix-zero-mac-arm64.dmg': HASH,
  'unimatrix-zero-mac-x64.dmg': HASH,
  'unimatrix-zero-mac-universal.dmg': HASH,
  'unimatrix-zero-win-x64.exe': HASH,
  'unimatrix-zero-linux-x86_64.AppImage': HASH,
}

function manifest(shell: {files: Record<string, string>; tag?: string}) {
  return {
    status: 200,
    text: JSON.stringify({
      shell: {generation: 3, tag: 'shell-3', ...shell},
      bundles: [{version: '1.9.0'}, {version: '1.10.0'}, {version: '1.2.0'}],
    }),
  }
}

describe('detectOs', () => {
  it.each([
    [
      'mac',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      0,
    ],
    [
      'windows',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
      10,
    ],
    [
      'linux',
      'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0',
      0,
    ],
    [
      null,
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36',
      5,
    ],
    [
      null,
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      5,
    ],
  ])('finds %s from %s with %i touch points', (os, userAgent, touchPoints) => {
    expect(detectOs(userAgent, touchPoints)).toBe(os)
  })
})

describe('readDownloads', () => {
  it('gives the newest version of the app', () => {
    expect(readDownloads(manifest({files}))).toMatchObject({version: '1.10.0'})
  })

  it('finds the files the page links, and no others', () => {
    const page = fs.readFileSync(
      path.join(import.meta.dirname, '../../../index.html'),
      'utf8'
    )

    const linked = Array.from(
      page.matchAll(/data-file="([^"]+)"/g),
      ([, name]) => name
    )

    const downloads = readDownloads(manifest({files}))
    const found = 'files' in downloads ? downloads.files : []

    expect(new Set(found.map(({name}) => name))).toEqual(new Set(linked))
  })

  it('links each file at the manifest’s shell release, with its hash', () => {
    const sha256 = 'b'.repeat(64)

    const downloads = readDownloads(
      manifest({files: {...files, 'unimatrix-zero-win-x64.exe': sha256}})
    )

    expect(downloads).toMatchObject({
      status: 'ready',
      files: expect.arrayContaining([
        {
          name: 'unimatrix-zero-win-x64.exe',
          url: 'https://github.com/qodesmith/unimatrix-zero/releases/download/shell-3/unimatrix-zero-win-x64.exe',
          sha256,
        },
      ]),
    })
  })

  it.each([
    ['there is no manifest', {status: 404, text: '<h1>404</h1>'}],
    [
      'an installer the page links is missing',
      manifest({files: {'unimatrix-zero-win-x64.exe': HASH}}),
    ],
  ])('finds nothing ready when %s', (_, response) => {
    expect(readDownloads(response)).toEqual({status: 'not-ready'})
  })

  it.each([
    ['the server fails', {status: 503, text: ''}],
    ['the manifest is not JSON', {status: 200, text: '<html>'}],
    [
      'the tag could point elsewhere',
      manifest({files, tag: '../../../someone/else'}),
    ],
  ])('fails when %s', (_, response) => {
    expect(readDownloads(response)).toEqual({status: 'failed'})
  })
})

describe('macBuilds', () => {
  it.each([
    [null, ['universal', 'arm64', 'x64']],
    ['x64', ['x64', 'universal', 'arm64']],
  ])('with %s saved, offers %j', (saved, builds) => {
    expect(macBuilds(saved)).toEqual(builds)
  })
})

describe('statusText', () => {
  it.each<[Downloads, string]>([
    [
      {status: 'not-ready'},
      'Unimatrix Zero isn’t ready to download yet. Please come back soon.',
    ],
    [
      {status: 'failed'},
      'Couldn’t find the downloads. Check your internet connection, then reload this page. If that doesn’t help, come back later.',
    ],
    [
      {status: 'ready', version: '1.0.0', files: []},
      'Unimatrix Zero runs on Mac, Windows and Linux computers. Open this page on one of them to install it.',
    ],
  ])('tells a phone what to do next when %o', (downloads, words) => {
    expect(statusText(downloads, null)).toBe(words)
  })

  it('says nothing to a computer whose downloads are ready', () => {
    expect(
      statusText({status: 'ready', version: '1.0.0', files: []}, 'mac')
    ).toBe('')
  })
})
