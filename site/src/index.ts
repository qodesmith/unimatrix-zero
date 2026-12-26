import type {Downloads} from '#modules/downloads/main'

import '@fontsource-variable/figtree/index.css'
import './styles.css'

import {detectOs, macBuilds, readDownloads} from '#modules/downloads/main'

const MAC_BUILD_KEY = 'mac-build'

const NOT_READY =
  'Unimatrix Zero isn’t ready to download yet. Please come back soon.'

const FAILED =
  'Couldn’t find the downloads. Check your internet connection, then reload this page.'

const OTHER_DEVICE =
  'Unimatrix Zero runs on Mac, Windows and Linux computers. Open this page on one of them to install it.'

function element(selector: string) {
  const found = document.querySelector<HTMLElement>(selector)

  if (!found) throw new Error(`The page has no ${selector}`)

  return found
}

// A browser that blocks site data throws on any use of `localStorage`.
function savedMacBuild() {
  try {
    return localStorage.getItem(MAC_BUILD_KEY)
  } catch {
    return null
  }
}

function saveMacBuild(build: string) {
  try {
    localStorage.setItem(MAC_BUILD_KEY, build)
  } catch {
    return
  }
}

const os = detectOs(navigator.userAgent, navigator.maxTouchPoints)

function showYourSteps() {
  const steps = document.querySelector<HTMLDetailsElement>(
    `#steps [data-os="${os}"]`
  )

  if (!steps) return

  steps.open = true
  element('#steps').prepend(steps)
}

function orderMacBuilds() {
  const choices = element('.choices[data-os="mac"]')

  for (const build of macBuilds(savedMacBuild())) {
    const link = element(`[data-mac-build="${build}"]`)
    link.addEventListener('click', () => saveMacBuild(build))
    choices.append(link)
  }
}

function splitByComputer() {
  if (os === null) return

  const others = element('#others')

  for (const choices of document.querySelectorAll<HTMLElement>('.choices')) {
    if (choices.dataset.os !== os) others.append(choices)
  }

  others.hidden = false
}

function showHash(name: string, sha256: string) {
  const term = document.createElement('dt')
  const value = document.createElement('dd')
  term.textContent = name
  value.textContent = sha256
  element('#hashes dl').append(term, value)
}

function show(downloads: Downloads) {
  const status = element('#status')

  switch (downloads.status) {
    case 'failed':
      status.textContent = FAILED

      return
    case 'not-ready':
      status.textContent = NOT_READY

      return
    case 'ready':
      break
  }

  for (const {name, url, sha256} of downloads.files) {
    element(`[data-file="${name}"]`).setAttribute('href', url)
    showHash(name, sha256)
  }

  orderMacBuilds()
  splitByComputer()
  status.textContent = os === null ? OTHER_DEVICE : ''
  element('#downloads').hidden = false
  element('#hashes').hidden = false
}

async function findDownloads(): Promise<Downloads> {
  try {
    const response = await fetch('/manifest.json', {cache: 'no-cache'})

    return readDownloads({
      status: response.status,
      text: await response.text(),
    })
  } catch {
    return {status: 'failed'}
  }
}

showYourSteps()

show(await findDownloads())
