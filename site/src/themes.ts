import type {ThemeSet} from '@uz/contract/theme'

import '@fontsource-variable/figtree/index.css'
import './styles.css'

import {galleryThemes} from '#modules/gallery/main'

function swatch(label: string, set: ThemeSet) {
  const box = document.createElement('div')
  const prompt = document.createElement('span')
  const reply = document.createElement('span')

  box.className = 'swatch'

  for (const [token, value] of Object.entries(set)) {
    box.style.setProperty(`--${token}`, value)
  }

  prompt.className = 'prompt'
  prompt.textContent = label
  reply.className = 'reply'
  reply.textContent = 'Aa'
  box.append(prompt, reply)

  return box
}

const gallery = document.querySelector('#gallery')

for (const {theme, url, fileName} of galleryThemes()) {
  const card = document.createElement('li')
  const swatches = document.createElement('div')
  const name = document.createElement('h2')
  const link = document.createElement('a')

  swatches.className = 'swatches'

  if (theme.light) swatches.append(swatch('Light', theme.light))

  if (theme.dark) swatches.append(swatch('Dark', theme.dark))

  name.textContent = theme.name
  link.href = url
  link.download = fileName
  link.textContent = `Download ${theme.name}`
  card.append(swatches, name, link)
  gallery?.append(card)
}
