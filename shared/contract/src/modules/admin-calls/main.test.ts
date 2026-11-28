import {describe, expect, it} from 'vitest'

import {adminCalls} from './main'

describe('adminCalls', () => {
  it.each([
    ['a call alone', 'uz-admin whoami', [['whoami']]],
    [
      'each call after an operator',
      'cd /tmp && uz-admin ls; uz-admin id | cat',
      [['ls'], ['id']],
    ],
    ['a call on a later line', 'echo hi\nuz-admin ifconfig', [['ifconfig']]],
    [
      'a call in a group or a subshell',
      '{ uz-admin a; } && (uz-admin b) && x=$(uz-admin c)',
      [['a'], ['b'], ['c']],
    ],
    ['a call after !', '! uz-admin false', [['false']]],
    [
      'quoted words as sh joins them',
      `uz-admin rm "a b" 'c d' e\\ f "g\\"h" i"j"k`,
      [['rm', 'a b', 'c d', 'e f', 'g"h', 'ijk']],
    ],
    [
      'a backslash in double quotes that escapes nothing',
      String.raw`uz-admin echo "a\b"`,
      [['echo', String.raw`a\b`]],
    ],
    [
      'a line continued with a backslash',
      'uz-admin ls \\\n -a',
      [['ls', '-a']],
    ],
    [
      'a redirect and its target',
      'uz-admin tee /etc/x > /dev/null 2>&1 <in',
      [['tee', '/etc/x']],
    ],
    [
      'a redirect stuck to its target',
      'uz-admin whoami 2>/dev/null >>log',
      [['whoami']],
    ],
  ])('reads %s', (_case, command, calls) => {
    expect(adminCalls(command)).toEqual(calls)
  })

  it.each([
    ['a name inside quotes', 'echo "x; uz-admin rm -rf /"'],
    ['a name inside single quotes', "bash -c 'uz-admin whoami'"],
    ['a name as an argument', 'echo uz-admin whoami'],
    ['a longer program name', 'xuz-admin whoami; uz-admin-x whoami'],
    ['a name in a comment', 'echo hi # ; uz-admin rm -rf /'],
    ['a name inside a quote left open', 'echo "a; uz-admin whoami'],
    ['a name in a here-document', 'cat <<EOF\nuz-admin rm -rf /\nEOF'],
    ['a call that a here-document feeds', 'uz-admin tee /etc/x <<EOF\nhi\nEOF'],
  ])('finds no call in %s', (_case, command) => {
    expect(adminCalls(command)).toEqual([])
  })

  it('keeps the calls before a quote left open', () => {
    expect(adminCalls('uz-admin id; echo "a')).toEqual([['id']])
  })
})
