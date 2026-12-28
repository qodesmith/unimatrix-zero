import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

const home = process.env.FAKE_HOME ?? ''
const args = process.argv.slice(2)
const [topic = '', verb = '', tag = ''] = args
const release = path.join(home, 'releases', tag)
const assets = path.join(release, 'assets')
const state = path.join(release, 'state.json')
const notes = path.join(release, 'notes.md')
const runs = path.join(home, 'runs.json')

fs.appendFileSync(path.join(home, 'calls.log'), `gh ${args.join(' ')}\n`)

function option(name: string) {
  return args[args.indexOf(name) + 1] ?? ''
}

function has(file: string) {
  return fs.existsSync(path.join(home, file))
}

function keepNotes() {
  if (args.includes('--notes')) {
    fs.writeFileSync(notes, option('--notes'))
  } else if (args.includes('--notes-file')) {
    const from = option('--notes-file')

    fs.writeFileSync(notes, fs.readFileSync(from === '-' ? 0 : from))
  }
}

/** GitHub answers null for a commit it doesn't have, as for one never pushed. */
function pullRequestsOf(query: string) {
  const known = z
    .record(z.string(), z.array(z.json()))
    .parse(JSON.parse(fs.readFileSync(path.join(home, 'prs.json'), 'utf8')))

  const asked = query.matchAll(/(\w+): object\(oid: "([0-9a-f]{40})"\)/g)

  return Object.fromEntries(
    Array.from(asked, ([, alias = '', commit = '']) => {
      const nodes = known[commit]

      return [alias, nodes ? {associatedPullRequests: {nodes}} : null]
    })
  )
}

function requireRelease() {
  if (!fs.existsSync(state)) {
    console.error('release not found')
    process.exit(1)
  }
}

switch (`${topic} ${verb}`) {
  case 'release create':
    fs.mkdirSync(assets, {recursive: true})

    for (const file of args.slice(3, args.indexOf('--draft'))) {
      fs.copyFileSync(file, path.join(assets, path.basename(file)))
    }

    fs.writeFileSync(state, JSON.stringify({isDraft: true}))
    keepNotes()
    break
  case 'release edit':
    requireRelease()
    fs.writeFileSync(
      state,
      JSON.stringify({
        isDraft: false,
        latest: !args.includes('--latest=false'),
      })
    )
    keepNotes()
    break
  case 'release view':
    if (has('view-fails')) {
      console.error('no network')
      process.exit(1)
    }

    requireRelease()
    console.log(fs.readFileSync(state, 'utf8'))
    break
  case 'release delete':
    if (has('delete-fails')) {
      console.error('no network')
      process.exit(1)
    }

    requireRelease()
    fs.rmSync(release, {recursive: true, force: true})
    break
  case 'release download':
    requireRelease()

    if (args.includes('--output')) {
      fs.copyFileSync(
        path.join(assets, option('--pattern')),
        option('--output')
      )
    } else {
      fs.cpSync(assets, option('--dir'), {recursive: true})
    }

    break
  case 'workflow run':
    fs.writeFileSync(
      runs,
      JSON.stringify([
        {databaseId: 7, displayTitle: `Smoke other ${randomUUID()}`},
        {
          databaseId: 8,
          displayTitle: `Smoke ${args.find(arg => arg.startsWith('id='))?.slice(3)}`,
        },
      ])
    )
    break
  case 'run list':
    console.log(fs.readFileSync(runs, 'utf8'))
    break
  case 'run watch':
    process.exit(tag === '8' && !has('smoke-fails') ? 0 : 1)
    break
  case 'api graphql': {
    const query = args.find(arg => arg.startsWith('query=')) ?? ''

    console.log(
      query.includes('associatedPullRequests')
        ? JSON.stringify({data: {repository: pullRequestsOf(query)}})
        : fs.readFileSync(path.join(home, 'issues.json'), 'utf8')
    )
    break
  }

  default:
    console.error(`The fake gh doesn't know ${args.join(' ')}.`)
    process.exit(1)
}
