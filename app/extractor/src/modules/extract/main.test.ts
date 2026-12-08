import {MIB} from '@uz/contract/sizes'
import {strToU8, zipSync} from 'fflate'
import {describe, expect, it} from 'vitest'

import {extract} from './main'

const DOCUMENT = 'word/document.xml'

function bareDocx(body: Uint8Array) {
  return zipSync({[DOCUMENT]: [body, {level: 9}]})
}

function centralRecord(zip: Uint8Array, name: string) {
  const data = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)

  for (let at = 0; at < zip.length - 46; at++) {
    if (data.getUint32(at, true) !== 0x02_01_4b_50) continue
    const length = data.getUint16(at + 28, true)
    const found = zip.subarray(at + 46, at + 46 + length)

    if (new TextDecoder().decode(found) === name) return {data, at}
  }

  throw new Error(`no entry ${name}`)
}

async function failure(bytes: Uint8Array) {
  const output = await extract(bytes)

  if (output.type !== 'failed')
    throw new Error(`expected failed, got ${output.type}`)

  return output.message
}

async function readText(bytes: Uint8Array) {
  const output = await extract(bytes)

  if (output.type !== 'read')
    throw new Error(`expected read, got ${output.type}`)

  return {...output, text: new TextDecoder().decode(output.text)}
}

describe('extract', () => {
  it('reads an rtf: text and breaks, with the tables, pictures and hidden groups left out', async () => {
    const rtf = strToU8(
      [
        '{|rtf1|ansi|ansicpg1252|deff0{|fonttbl{|f0|fswiss Helvetica;}}',
        '{|colortbl;|red0|green0|blue0;}{|stylesheet{|s0 Normal;}}',
        '{|info{|title Secret}{|author Someone}}{|*|generator Writer 1.0;}',
        '{|header Page header|par}',
        "|pard|plain|f0 Caf|'e9 costs |u8364?5 or |uc2|u8364|'80|'80 6.|par",
        'Tab|tab here|line next |{braces|} and || slash|par',
        '{|pict|pngblip 89504e47}{|b Bold} end|par}',
      ]
        .join('\r\n')
        .replaceAll('|', '\\')
    )

    const output = await readText(rtf)

    expect(output.format).toBe('rtf')
    expect(output.text).toBe(
      'Café costs €5 or € 6.\nTab\there\nnext {braces} and \\ slash\nBold end'
    )
  })

  it('reads an ipynb: each cell in order, code fenced in its language and followed by its text output', async () => {
    const notebook = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {language_info: {name: 'python'}},
      cells: [
        {cell_type: 'markdown', source: ['# Title\n', 'Some *text*']},
        {
          cell_type: 'code',
          source: 'print(1)\n1 + 1',
          outputs: [
            {output_type: 'stream', name: 'stdout', text: ['1\n']},
            {
              output_type: 'execute_result',
              data: {'text/plain': ['2'], 'image/png': 'iVBOR'},
            },
            {output_type: 'display_data', data: {'image/png': 'iVBOR'}},
          ],
        },
        {cell_type: 'raw', source: 'raw text'},
      ],
    }

    const output = await readText(strToU8(` ${JSON.stringify(notebook)}`))

    expect(output.format).toBe('ipynb')
    expect(output.text).toBe(
      '# Title\nSome *text*\n\n```python\nprint(1)\n1 + 1\n```\n1\n2\n\nraw text'
    )
  })

  it('leaves out JSON that is not a notebook, and files that are none of the formats', async () => {
    const outputs = await Promise.all(
      [
        strToU8(JSON.stringify({cells: [], nbformat: '4'})),
        strToU8(JSON.stringify({cells: 'none', nbformat: 4})),
        zipSync({'notes.txt': strToU8('hello')}),
        Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0),
        strToU8('plain text'),
        new Uint8Array(),
      ].map(async bytes => extract(bytes))
    )

    expect(outputs).toEqual(
      Array.from({length: 6}, () => ({type: 'unsupported'}))
    )
  })
})

describe('extract, given a zip past the caps', () => {
  it('refuses entries that together declare more than 32 MiB', async () => {
    const zip = zipSync({
      [DOCUMENT]: [new Uint8Array(17 * MIB), {level: 0}],
      'word/media/big.bin': [new Uint8Array(16 * MIB), {level: 0}],
    })

    expect(await failure(zip)).toMatch(/size limit/)
  })

  it('stops inflating an entry that expands past the size it declares', async () => {
    const zip = bareDocx(new Uint8Array(30 * MIB))
    const {data, at} = centralRecord(zip, DOCUMENT)

    data.setUint32(at + 24, data.getUint32(at + 20, true) * 100, true)

    expect(await failure(zip)).toMatch(/past the size it declares/)
  })

  it('refuses an entry that expands more than 200×', async () => {
    const zip = bareDocx(new Uint8Array(4 * MIB))

    expect(await failure(zip)).toMatch(/200×/)
  })

  it('refuses more than 2,048 entries', async () => {
    const entries = Object.fromEntries(
      Array.from({length: 2049}, (_, index) => [`f${index}.txt`, strToU8('x')])
    )

    expect(await failure(zipSync(entries))).toMatch(/2048 entries/)
    expect(
      await extract(
        zipSync(Object.fromEntries(Object.entries(entries).slice(1)))
      )
    ).toEqual({type: 'unsupported'})
  })
})
