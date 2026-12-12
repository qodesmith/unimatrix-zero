import './styles.css'

import {App} from '#modules/app/main'
import {showTheme} from '#modules/theme/main'
import {hearth} from '@uz/contract/theme'
import {createElement} from 'react'
import {createRoot} from 'react-dom/client'

// The chosen Theme arrives with main's snapshot; until then the window shows Hearth.
showTheme(hearth)

const root = document.getElementById('root')

if (!root) throw new Error('index.html has no #root')

createRoot(root).render(createElement(App))
