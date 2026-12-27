import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, test} from 'vitest'

// Not in public/ beside the script: Vite publishes every file there.
const SCRIPT = path.join(import.meta.dirname, 'public/install.sh')

const ARM_MAC = 'unimatrix-zero-mac-arm64.dmg'
const INTEL_MAC = 'unimatrix-zero-mac-x64.dmg'
const LINUX = 'unimatrix-zero-linux-x86_64.AppImage'

interface Computer {
  system: string
  machine: string
  arm64?: boolean
  appOpen?: boolean
  noCurl?: boolean
  busyImage?: boolean
}

const SYSTEM_TOOLS =
  'sh cat cp mv rm mkdir mktemp sed tr cut tail chmod basename sha256sum shasum'

function pathTo(tool: string) {
  return ['/bin', '/usr/bin']
    .map(folder => path.join(folder, tool))
    .find(file => fs.existsSync(file))
}

const MAC = {system: 'Darwin', machine: 'x86_64', arm64: true}
const UBUNTU = {system: 'Linux', machine: 'x86_64'}

// Until it is forced, the image stays mounted: read-only, so \`rm\` fails in it.
function detachBusy(log: string) {
  return `for last; do :; done
  case "$*" in *-force*) chmod 755 "$last"; echo unmounted >> "${log}" ;; *) chmod 555 "$last"; exit 1 ;; esac`
}

// A reworded script would otherwise install into the real /Applications.
function replaced(script: string, from: string, to: string) {
  if (!script.includes(from)) throw new Error(`install.sh has no ${from}`)

  return script.replace(from, to)
}

function computer(kind: Computer) {
  const {system, machine, arm64, appOpen, noCurl, busyImage} = kind
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-install-'))
  const home = path.join(root, 'home with space')
  const bin = path.join(root, 'bin')
  const web = path.join(root, 'web')
  const shared = path.join(root, 'shared applications')

  for (const folder of [home, bin, web, path.join(root, 'tmp')]) {
    fs.mkdirSync(folder)
  }

  function tool(name: string, body: string) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, {
      mode: 0o755,
    })
  }

  tool('uname', `case $1 in -s) echo ${system} ;; -m) echo ${machine} ;; esac`)
  tool('sysctl', arm64 ? 'echo 1' : 'exit 1')
  tool('pgrep', appOpen ? 'exit 0' : 'exit 1')

  if (noCurl) {
    for (const name of SYSTEM_TOOLS.split(' ')) {
      const full = pathTo(name)

      if (full !== undefined) tool(name, `exec ${full} "$@"`)
    }

    tool(
      'wget',
      `for last; do :; done
out=; headers=/dev/null; while [ $# -gt 0 ]; do [ "$1" != -O ] || out=$2; [ "$1" != -S ] || headers=/dev/stderr; shift; done
from="${web}/$(basename "$last")"
if [ -e "$from" ]; then echo '  HTTP/1.1 200 OK' > "$headers"; cp "$from" "$out"
else echo '  HTTP/1.1 404 Not Found' > "$headers"; exit 8; fi`
    )
  } else
    tool(
      'curl',
      `for last; do :; done
out=; while [ $# -gt 0 ]; do [ "$1" != -o ] || out=$2; shift; done
echo "$last" >> "${root}/fetched"
from="${web}/$(basename "$last")"
case $last in
  */manifest.json) if [ -e "${web}/offline" ]; then printf 000; exit 6; fi
    if [ -e "${web}/broken" ]; then printf 503; exit 0; fi
    if [ -e "$from" ]; then cp "$from" "$out"; printf 200; else printf 404; fi ;;
  *) cp "$from" "$out" 2>/dev/null ;;
esac`
    )
  tool(
    'hdiutil',
    `echo "$1" >> "${root}/disk"
if [ "$1" = detach ]; then
  ${busyImage ? detachBusy(`${root}/disk`) : ''}
  exit 0
fi
while [ "$1" != -mountpoint ]; do shift; done
mkdir "$2/Unimatrix Zero.app" && cp "$3" "$2/Unimatrix Zero.app/from"`
  )
  tool('ditto', 'cp -R "$1" "$2"')

  return {
    home,
    shared,

    release(files: Record<string, string>) {
      const hashes = Object.fromEntries(
        Object.entries(files).map(([name, text]) => [
          name,
          createHash('sha256').update(text).digest('hex'),
        ])
      )

      for (const [name, text] of Object.entries(files)) {
        fs.writeFileSync(path.join(web, name), text)
      }

      fs.writeFileSync(
        path.join(web, 'manifest.json'),
        JSON.stringify(
          {shell: {generation: 3, tag: 'shell-3', files: hashes}},
          null,
          2
        )
      )
    },

    // Makes `name` fail when its arguments hold `argument`.
    breaks(name: string, argument = '') {
      tool(
        name,
        `case "$*" in *"${argument}"*) exit 1 ;; esac
exec ${pathTo(name) ?? 'false'} "$@"`
      )
    },

    // Sends Ctrl-C to the script once `name` has run with `ending` last.
    interruptsAfter(name: string, ending: string) {
      tool(
        name,
        `${pathTo(name) ?? 'false'} "$@" || exit
case "$*" in *"${ending}") kill -INT $PPID ;; esac`
      )
    },

    // The download is done once `hdiutil` has run.
    openWhileDownloading() {
      fs.rmSync(path.join(root, 'disk'), {force: true})
      tool('pgrep', `[ -e "${root}/disk" ]`)
    },

    swap(name: string, text: string) {
      fs.writeFileSync(path.join(web, name), text)
    },

    remove(name: string) {
      fs.rmSync(path.join(web, name))
    },

    install() {
      const script = replaced(
        fs.readFileSync(SCRIPT, 'utf8'),
        'folder=/Applications',
        `folder="${shared}"`
      )

      const {status, stdout, stderr} = spawnSync('/bin/sh', {
        input: script,
        encoding: 'utf8',
        env: {
          HOME: home,
          TMPDIR: path.join(root, 'tmp'),
          PATH: noCurl ? bin : `${bin}${path.delimiter}${process.env.PATH}`,
        },
      })

      return {status, stdout, stderr}
    },

    read(file: string) {
      const full = path.join(home, file)

      return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null
    },

    log: (name: string) =>
      fs.readFileSync(path.join(root, name), 'utf8').trim().split('\n'),

    apps: () => fs.readdirSync(path.join(home, 'Applications')),

    leftovers: () => fs.readdirSync(path.join(root, 'tmp')),

    close: () => fs.rmSync(root, {recursive: true, force: true}),
  }
}

const it = test.extend<{on: typeof computer}>({
  on: async ({}, use) => {
    const made: ReturnType<typeof computer>[] = []

    await use(kind => {
      const at = computer(kind)
      made.push(at)

      return at
    })

    for (const at of made) at.close()
  },
})

const APP_IMAGE = `#!/bin/sh
if [ "$1" = --appimage-extract ]; then
  mkdir -p squashfs-root/usr/share/icons/hicolor squashfs-root/usr/share/mime/packages
  echo icon > squashfs-root/usr/share/icons/hicolor/unimatrix-zero.png
  echo type > squashfs-root/usr/share/mime/packages/unimatrix-zero.xml
else echo started "$1"; fi
`

const APP = 'Applications/Unimatrix Zero.app/from'

describe.skipIf(process.platform === 'win32')('install.sh', () => {
  it.for([
    ['Apple Silicon, even under Rosetta', MAC, ARM_MAC],
    ['Intel', {...MAC, arm64: false}, INTEL_MAC],
  ] as const)(
    'installs the build for %s from the manifest’s release',
    ([, kind, file], {on}) => {
      const at = on(kind)
      at.release({[ARM_MAC]: ARM_MAC, [INTEL_MAC]: INTEL_MAC})

      expect(at.install()).toMatchObject({
        status: 0,
        stdout: `Downloading Unimatrix Zero…\nUnimatrix Zero is in ${at.home}/Applications. Open it from there, or from Spotlight.\n`,
        stderr: '',
      })
      expect(at.read(APP)).toBe(file)
      expect(at.log('fetched')[1]).toBe(
        `https://github.com/qodesmith/unimatrix-zero/releases/download/shell-3/${file}`
      )
      expect(at.log('disk')).toEqual(['attach', 'detach'])
      expect(at.leftovers()).toEqual([])
    }
  )

  it('finishes cleanly when the disk image is busy', ({on}) => {
    const at = on({...MAC, busyImage: true})
    at.release({[ARM_MAC]: 'new'})

    expect(at.install()).toMatchObject({status: 0, stderr: ''})
    expect(at.log('disk').at(-1)).toBe('unmounted')
  })

  it('names the copy it can’t replace in the shared Applications folder', ({
    on,
  }) => {
    const at = on(MAC)
    const copy = path.join(at.shared, 'Unimatrix Zero.app')
    at.release({[ARM_MAC]: 'new'})
    fs.mkdirSync(copy, {recursive: true})
    fs.chmodSync(at.shared, 0o555)

    const result = at.install()
    fs.chmodSync(at.shared, 0o755)

    expect(result).toMatchObject({
      status: 0,
      stdout: `Downloading Unimatrix Zero…\nUnimatrix Zero is in ${at.home}/Applications. Open it from there, or from Spotlight.\nAnother copy, which may be older, is still at ${copy}. Only an administrator of this Mac can remove it.\n`,
      stderr: '',
    })
    expect(at.read(APP)).toBe('new')
    expect(fs.existsSync(copy)).toBe(true)
  })

  it('replaces an older app and leaves only the new one', ({on}) => {
    const at = on(MAC)
    at.release({[ARM_MAC]: 'old'})
    at.install()
    at.release({[ARM_MAC]: 'new'})

    expect(at.install()).toMatchObject({status: 0, stderr: ''})
    expect(at.read(APP)).toBe('new')
    expect(at.apps()).toEqual(['Unimatrix Zero.app'])
  })

  it.for([
    [
      'offline',
      'Couldn’t reach unimatrixzero.dev. Check your internet connection, then try again.\n',
    ],
    [
      'broken',
      'unimatrixzero.dev isn’t working right now (error 503). Try again later.\n',
    ],
  ] as const)('says what to do when the site is %s', ([state, words], {on}) => {
    const at = on(UBUNTU)
    at.swap(state, '')

    expect(at.install()).toMatchObject({status: 1, stderr: words})
  })

  it('leaves an open app alone and says to quit it', ({on}) => {
    const at = on({...MAC, appOpen: true})
    at.release({[ARM_MAC]: 'new'})

    expect(at.install()).toMatchObject({
      status: 1,
      stderr: 'Unimatrix Zero is open. Quit it, then try again.\n',
    })
    expect(at.read(APP)).toBeNull()
  })

  it.for([
    ['curl', UBUNTU],
    ['only wget', {...UBUNTU, noCurl: true}],
  ] as const)(
    'installs a runnable AppImage, its menu entry, icon and file type on Linux with %s',
    ([, kind], {on}) => {
      const at = on(kind)
      at.release({[LINUX]: APP_IMAGE})

      expect(at.install()).toMatchObject({
        status: 0,
        stdout:
          'Downloading Unimatrix Zero…\nUnimatrix Zero is installed. Open it from your apps menu.\n',
        stderr: '',
      })

      const app = path.join(at.home, '.local/bin/unimatrix-zero')
      const share = '.local/share'

      expect(spawnSync(app, ['it'], {encoding: 'utf8'}).stdout).toBe(
        'started it\n'
      )
      expect(at.read(`${share}/applications/unimatrix-zero.desktop`)).toContain(
        `\nExec="${app}" `
      )
      expect(at.read(`${share}/icons/hicolor/unimatrix-zero.png`)).toBe(
        'icon\n'
      )
      expect(at.read(`${share}/mime/packages/unimatrix-zero.xml`)).toBe(
        'type\n'
      )
      expect(at.leftovers()).toEqual([])
    }
  )

  it('says the app isn’t ready when wget finds no manifest', ({on}) => {
    expect(on({...UBUNTU, noCurl: true}).install()).toMatchObject({
      status: 1,
      stderr: 'Unimatrix Zero isn’t ready to download yet. Try again later.\n',
    })
  })

  it('keeps the installed app when the download doesn’t match', ({on}) => {
    const at = on(UBUNTU)
    at.release({[LINUX]: 'good'})
    at.install()
    at.swap(LINUX, 'tampered')

    expect(at.install()).toMatchObject({
      status: 1,
      stderr:
        'The download doesn’t match the file that was released, so nothing was installed. Try again.\n',
    })
    expect(at.read('.local/bin/unimatrix-zero')).toBe('good')
  })

  it.for([
    ['there is no manifest', null],
    ['the installers aren’t out', {}],
  ] as const)('says the app isn’t ready when %s', ([, files], {on}) => {
    const at = on(UBUNTU)

    if (files) at.release(files)

    expect(at.install()).toMatchObject({
      status: 1,
      stderr: 'Unimatrix Zero isn’t ready to download yet. Try again later.\n',
    })
  })

  it('says which processor Linux needs', ({on}) => {
    const at = on({...UBUNTU, machine: 'aarch64'})

    expect(at.install()).toMatchObject({
      status: 1,
      stderr:
        'Unimatrix Zero needs a computer with an Intel or AMD (x86_64) processor on Linux.\n',
    })
  })

  it('says to try again when the download stops', ({on}) => {
    const at = on(UBUNTU)
    at.release({[LINUX]: 'new'})
    at.remove(LINUX)

    expect(at.install()).toMatchObject({
      status: 1,
      stderr: 'The download stopped before it finished. Try again.\n',
    })
  })

  it.for([
    [
      'the download won’t open',
      'hdiutil',
      () => 'Couldn’t open the download. Try again.',
    ],
    [
      'the app can’t be copied',
      'ditto',
      (home: string) =>
        `Couldn’t copy Unimatrix Zero into ${home}/Applications. Check that the disk has space, then try again.`,
    ],
  ] as const)('says what to do when %s', ([, name, words], {on}) => {
    const at = on(MAC)
    at.release({[ARM_MAC]: 'new'})
    at.breaks(name)

    expect(at.install()).toMatchObject({
      status: 1,
      stderr: `${words(at.home)}\n`,
    })
  })

  it('says to remove an app it can’t replace', ({on}) => {
    const at = on(MAC)
    at.release({[ARM_MAC]: 'old'})
    at.install()
    at.breaks('mv', '.unimatrix-zero-old.app')

    expect(at.install()).toMatchObject({
      status: 1,
      stderr: `Couldn’t replace the Unimatrix Zero in ${at.home}/Applications. Another account on this Mac may have installed it. Drag it to the Trash, then try again.\n`,
    })
    expect(at.read(APP)).toBe('old')
  })

  it('leaves alone an app it could rename but not delete', ({on}) => {
    const at = on(MAC)
    at.release({[ARM_MAC]: 'old'})
    at.install()
    at.release({[ARM_MAC]: 'new'})

    const app = path.join(at.home, 'Applications/Unimatrix Zero.app')
    fs.chmodSync(app, 0o555)

    try {
      expect(at.install()).toMatchObject({
        status: 1,
        stderr: `Couldn’t replace the Unimatrix Zero in ${at.home}/Applications. Another account on this Mac may have installed it. Drag it to the Trash, then try again.\n`,
      })
      expect(at.read(APP)).toBe('old')
      expect(at.apps()).toEqual(['Unimatrix Zero.app'])
    } finally {
      fs.chmodSync(app, 0o755)
    }
  })

  it.for(['.unimatrix-zero-new.app', '.unimatrix-zero-old.app'])(
    'names the hidden %s when it can’t remove it',
    (leftover, {on}) => {
      const at = on(MAC)
      at.release({[ARM_MAC]: 'old'})
      at.install()
      at.breaks('rm', leftover)

      expect(at.install()).toMatchObject({
        status: 1,
        stderr: `Couldn’t remove ${at.home}/Applications/${leftover}, which an earlier install left behind. To see it, press Command-Shift-Period in Finder. Drag it to the Trash, then try again.\n`,
      })
      expect(at.read(APP)).toBe('old')
    }
  )

  it('leaves an app opened during the download alone', ({on}) => {
    const at = on(MAC)
    at.release({[ARM_MAC]: 'old'})
    at.install()
    at.release({[ARM_MAC]: 'new'})
    at.openWhileDownloading()

    expect(at.install()).toMatchObject({
      status: 1,
      stderr: 'Unimatrix Zero is open. Quit it, then try again.\n',
    })
    expect(at.read(APP)).toBe('old')
    expect(at.apps()).toEqual(['Unimatrix Zero.app'])
  })

  it('puts the old app back when the new one can’t take its place', ({on}) => {
    const at = on(MAC)
    at.release({[ARM_MAC]: 'old'})
    at.install()
    at.release({[ARM_MAC]: 'new'})
    at.breaks('mv', '.unimatrix-zero-new.app')

    expect(at.install()).toMatchObject({
      status: 1,
      stderr: `Couldn’t put Unimatrix Zero into ${at.home}/Applications. Try again.\n`,
    })
    expect(at.read(APP)).toBe('old')
    expect(at.apps()).toEqual(['Unimatrix Zero.app'])
  })

  it('puts the old app back when Ctrl-C lands as it’s moved aside', ({on}) => {
    const at = on(MAC)
    at.release({[ARM_MAC]: 'old'})
    at.install()
    at.release({[ARM_MAC]: 'new'})
    at.interruptsAfter('mv', '.unimatrix-zero-old.app')

    expect(at.install()).toMatchObject({status: 130})
    expect(at.read(APP)).toBe('old')
    expect(at.apps()).toEqual(['Unimatrix Zero.app'])
  })

  it.for([
    ['at the start', 'mktemp', ''],
    ['for the download to open in', 'mkdir', '/disk'],
  ] as const)(
    'says what to do when it can’t make a temporary folder %s',
    ([, name, argument], {on}) => {
      const at = on(MAC)
      at.release({[ARM_MAC]: 'new'})
      at.breaks(name, argument)

      expect(at.install()).toMatchObject({
        status: 1,
        stderr:
          'Couldn’t make a temporary folder. Check that the disk has space, then try again.\n',
      })
    }
  )

  it('says where the app is when it can’t add it to the menu', ({on}) => {
    const at = on(UBUNTU)
    at.release({[LINUX]: APP_IMAGE})
    fs.mkdirSync(
      path.join(at.home, '.local/share/applications/unimatrix-zero.desktop'),
      {recursive: true}
    )

    const {status, stderr} = at.install()

    expect(status).toBe(1)
    // The shell's own complaint comes first.
    expect(stderr).toContain(
      `Unimatrix Zero is in ${at.home}/.local/bin, but it couldn’t be added to your apps menu. Check that the disk has space, then try again.\n`
    )
  })

  it.for([
    [
      'make the Applications folder',
      MAC,
      'mkdir',
      '/Applications',
      'Applications',
    ],
    ['make the programs folder', UBUNTU, 'mkdir', '.local/bin', '.local/bin'],
    ['make the menu folders', UBUNTU, 'mkdir', 'mime/packages', '.local/share'],
    ['move the download', UBUNTU, 'mv', '.AppImage', '.local/bin'],
    ['swap in the new app', UBUNTU, 'mv', '-f', '.local/bin'],
  ] as const)(
    'names the folder when it can’t %s',
    ([, kind, name, argument, folder], {on}) => {
      const at = on(kind)
      at.release({[ARM_MAC]: 'new', [LINUX]: APP_IMAGE})
      at.breaks(name, argument)

      expect(at.install()).toMatchObject({
        status: 1,
        stderr: `Couldn’t put Unimatrix Zero into ${at.home}/${folder}. Check that the disk has space, then try again.\n`,
      })
    }
  )

  it('sends any other system to the download page', ({on}) => {
    expect(on({system: 'FreeBSD', machine: 'x86_64'}).install()).toMatchObject({
      status: 1,
      stderr:
        'This script installs Unimatrix Zero on Mac and Linux. For Windows, download it from https://unimatrixzero.dev.\n',
    })
  })
})
