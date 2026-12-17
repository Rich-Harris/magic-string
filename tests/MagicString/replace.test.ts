import { assert, describe, it } from 'vitest'
import { IntegrityCheckingMagicString as MagicString } from '../__utils/IntegrityCheckingMagicString.ts'

describe('magicString', () => {
  describe('replace', () => {
    it('works with string replace', () => {
      const code = '1 2 1 2'
      const s = new MagicString(code)

      s.replace('2', '3')

      assert.strictEqual(s.toString(), '1 3 1 2')
    })

    it('works with string replace and function replacer', () => {
      const code = '1 2 1 2'
      const s = new MagicString(code)
      let index = -1
      let _str = ''

      s.replace('2', (match, i, str) => {
        index = i
        _str = str
        return `${match}-3`
      })

      assert.strictEqual(s.toString(), '1 2-3 1 2')
      assert.strictEqual(index, 2)
      assert.strictEqual(_str, code)
    })

    it('should not treat string as regexp', () => {
      assert.strictEqual(new MagicString('1234').replace('.', '*').toString(), '1234')
    })

    it('should use substitution directly', () => {
      assert.strictEqual(new MagicString('11').replace('1', '$0$1').toString(), '$0$11')
    })

    it('should not search back', () => {
      assert.strictEqual(new MagicString('122121').replace('12', '21').toString(), '212121')
    })

    it('works with global regex replace', () => {
      const code = '1 2 3 4 a b c'
      const s = new MagicString(code)

      s.replace(/(\d)/g, 'xx$1$10')

      // there is no tenth group, so `$10` is group 1 followed by a literal "0"
      assert.strictEqual(s.toString(), 'xx110 xx220 xx330 xx440 a b c')
      assert.strictEqual(s.toString(), code.replace(/(\d)/g, 'xx$1$10'))
    })

    it('works with global regex replace $$', () => {
      const s = new MagicString('1 2 3 4 a b c')

      s.replace(/(\d)/g, '$$')

      assert.strictEqual(s.toString(), '$ $ $ $ a b c')
    })

    // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/replace#specifying_a_string_as_a_parameter
    describe('substitution patterns', () => {
      it('expands $& to the matched substring', () => {
        assert.strictEqual(new MagicString('abcabc').replace(/b/, '[$&]').toString(), 'a[b]cabc')
      })

      it('expands $` and $\' to the text around the match', () => {
        assert.strictEqual(new MagicString('abcabc').replace(/b/, '$`').toString(), 'aacabc')
        assert.strictEqual(new MagicString('abcabc').replace(/b/, '$\'').toString(), 'acabccabc')
      })

      it('expands $<name> for a named capture group', () => {
        const s = new MagicString('abcabc')

        s.replace(/(?<first>a)(?<second>b)/, '$<second>$<first>')

        assert.strictEqual(s.toString(), 'bacabc')
      })

      it('expands an unknown group name to nothing', () => {
        assert.strictEqual(
          new MagicString('abcabc').replace(/(?<first>a)/, '[$<nope>]').toString(),
          '[]bcabc',
        )
      })

      it('leaves $<name> literal when the pattern has no named groups', () => {
        assert.strictEqual(
          new MagicString('abcabc').replace(/b/, '$<first>').toString(),
          'a$<first>cabc',
        )
      })

      it('expands a group that did not participate in the match to nothing', () => {
        assert.strictEqual(new MagicString('ac').replace(/a(b)?/, '[$1]').toString(), '[]c')
      })

      it('leaves $0 literal, since it names no group', () => {
        assert.strictEqual(new MagicString('abcabc').replace(/(a)/, '[$0]').toString(), '[$0]bcabc')
      })

      it('prefers $nn over $n only when that group exists', () => {
        // one group: `$12` is group 1 followed by a literal "2"
        assert.strictEqual(new MagicString('ab').replace(/(a)/, '[$12]').toString(), '[a2]b')
        // two groups: `$01` is group 1
        assert.strictEqual(new MagicString('ab').replace(/(a)(b)/, '[$01]').toString(), '[a]')
        // `$00` names no group at all
        assert.strictEqual(new MagicString('ab').replace(/(a)(b)/, '[$00]').toString(), '[$00]')
      })

      it('leaves a dollar sign that introduces nothing recognisable alone', () => {
        assert.strictEqual(new MagicString('abcabc').replace(/b/, '$').toString(), 'a$cabc')
        assert.strictEqual(new MagicString('abcabc').replace(/b/, '$z').toString(), 'a$zcabc')
      })

      it('expands $$, $& and the surrounding text for a string search value', () => {
        assert.strictEqual(new MagicString('abcabc').replace('b', '$$').toString(), 'a$cabc')
        assert.strictEqual(new MagicString('abcabc').replace('b', '[$&]').toString(), 'a[b]cabc')
        assert.strictEqual(new MagicString('abcabc').replace('b', '$`').toString(), 'aacabc')
        assert.strictEqual(new MagicString('abcabc').replace('b', '$\'').toString(), 'acabccabc')
      })

      it('leaves group references literal for a string search value', () => {
        // a string search value has no capture groups of either kind
        assert.strictEqual(new MagicString('11').replace('1', '$0$1').toString(), '$0$11')
        assert.strictEqual(new MagicString('abc').replace('b', '$<x>').toString(), 'a$<x>c')
      })

      it('agrees with String.prototype.replace and replaceAll across the table', () => {
        const sources = [
          'abcabc',
          'hello world',
          'a1b2c3',
          'aaa',
        ]
        const patterns: [string, string][] = [
          ['b', ''],
          ['b', 'g'],
          ['(a)(b)', ''],
          ['(a)(b)', 'g'],
          ['a(b)?', 'g'],
          ['(?<first>a)(?<second>b)', 'g'],
          [String.raw`(\w)(\w+)`, 'g'],
        ]
        const replacements = [
          'X',
          '$$',
          '$&',
          '$`',
          '$\'',
          '$0',
          '$1',
          '$2',
          '$3',
          '$12',
          '$01',
          '$<first>',
          '$<second>',
          '$<nope>',
          '$<unclosed',
          '$',
          '$z',
          '$$&',
          '<$`|$&|$\'>',
        ]

        for (const source of sources) {
          for (const [pattern, flags] of patterns) {
            for (const replacement of replacements) {
              for (const method of ['replace', 'replaceAll'] as const) {
                if (method === 'replaceAll' && !flags.includes('g'))
                  continue

                const label = `${JSON.stringify(source)}.${method}(/${pattern}/${flags}, ${JSON.stringify(replacement)})`

                assert.strictEqual(
                  new MagicString(source)[method](new RegExp(pattern, flags), replacement).toString(),
                  source[method](new RegExp(pattern, flags), replacement),
                  label,
                )
              }
            }
          }
        }
      })

      it('agrees with String.prototype for a string search value', () => {
        const sources = ['abcabc', 'hello world', 'foo bar foo']
        const needles = ['b', 'o', 'foo', 'zzz', '']
        const replacements = [
          'X',
          '$$',
          '$&',
          '$`',
          '$\'',
          '$1',
          '$0',
          '$<n>',
          '$',
          '[$&]',
          '$$&',
        ]

        for (const source of sources) {
          for (const needle of needles) {
            for (const replacement of replacements) {
              for (const method of ['replace', 'replaceAll'] as const) {
                const label = `${JSON.stringify(source)}.${method}(${JSON.stringify(needle)}, ${JSON.stringify(replacement)})`

                assert.strictEqual(
                  new MagicString(source)[method](needle, replacement).toString(),
                  source[method](needle, replacement),
                  label,
                )
              }
            }
          }
        }
      })
    })

    it('works with global regex replace function', () => {
      const code = 'hey this is magic'
      const s = new MagicString(code)

      s.replace(/(\w)(\w+)/g, (_, $1, $2) => `${$1.toUpperCase()}${$2}`)

      assert.strictEqual(s.toString(), 'Hey This Is Magic')
    })

    it('respects a custom RegExp Symbol.match implementation', () => {
      const regex = /x/
      regex[Symbol.match] = () => Object.assign(['a'], {
        index: 0,
        input: 'abc',
      }) as RegExpMatchArray

      assert.strictEqual(new MagicString('abc').replace(regex, 'Z').toString(), 'Zbc')
    })

    it('replaces the match when an offset is set', () => {
      assert.strictEqual(new MagicString('hello world', { offset: 6 }).replace(/hello/, 'bye').toString(), 'bye world')
      assert.strictEqual(new MagicString('hello world', { offset: 6 }).replace('hello', 'bye').toString(), 'bye world')
      assert.strictEqual(new MagicString('hello world', { offset: 6 }).replace(/^/, '> ').toString(), '> hello world')
      assert.strictEqual(new MagicString('hello world', { offset: 6 }).replace('', '> ').toString(), '> hello world')
      assert.strictEqual(new MagicString('hello hello', { offset: 6 }).replaceAll('hello', 'bye').toString(), 'bye bye')
      assert.strictEqual(new MagicString('ab', { offset: 1 }).replaceAll('', '-').toString(), '-a-b-')
    })

    it('replace function offset', () => {
      // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/replace#specifying_a_function_as_a_parameter
      function replacer(match: string, p1: string, p2: string, p3: string, offset: number, string: string, groups: Record<string, string> | undefined) {
        // p1 is nondigits, p2 digits, and p3 non-alphanumerics
        return [
          match,
          p1,
          p2,
          p3,
          offset,
          string,
          groups,
        ].join(' - ')
      }
      const code = 'abc12345#$*%'
      const regex = /(\D*)(\d*)(\W*)/
      assert.strictEqual(
        code.replace(regex, replacer),
        new MagicString(code).replace(regex, replacer).toString(),
      )
    })

    it('only passes the groups object when the pattern has named groups', () => {
      const args: any[][] = []
      const native: any[][] = []
      const code = 'abc'

      new MagicString(code).replace(/b/g, (...rest: any[]) => {
        args.push(rest)
        return 'Z'
      })
      code.replace(/b/g, (...rest: any[]) => {
        native.push(rest)
        return 'Z'
      })

      assert.deepEqual(args, native)
      assert.deepEqual(args, [
        ['b', 1, code],
      ])
    })

    it('passes the groups object when the pattern has named groups', () => {
      const args: any[][] = []
      const native: any[][] = []
      const code = 'abc'

      new MagicString(code).replace(/(?<mid>b)/g, (...rest: any[]) => {
        args.push(rest)
        return 'Z'
      })
      code.replace(/(?<mid>b)/g, (...rest: any[]) => {
        native.push(rest)
        return 'Z'
      })

      assert.deepEqual(args, native)
      assert.deepEqual(args, [
        [
          'b',
          'b',
          1,
          code,
          { mid: 'b' },
        ],
      ])
    })

    it('should ignore non-changed replacements', () => {
      const code = 'a12bc345#$*%'
      const matched: string[] = []

      const s = new MagicString(code)

      assert.strictEqual(s.firstChunk, s.lastChunk)

      s.replace(/(\d)/g, (match: string, $1: string) => {
        matched.push($1)
        return match
      })

      assert.strictEqual(s.toString(), code)
      assert.deepEqual(matched, ['1', '2', '3', '4', '5'])

      assert.strictEqual(s.firstChunk, s.lastChunk)
    })

    it('should insert at a zero-length match instead of overwriting nothing', () => {
      // an empty match spans no characters, so there is no range to overwrite -
      // `String.prototype.replace` inserts at the matched position
      assert.strictEqual(new MagicString('abc').replace(/x?/, 'Y').toString(), 'Yabc')
      assert.strictEqual(new MagicString('abc').replace('', 'X').toString(), 'Xabc')
    })

    it('should terminate on a global regexp that matches the empty string', () => {
      assert.strictEqual(new MagicString('bab').replace(/a*/g, 'X').toString(), 'XbXXbX')
      assert.strictEqual(new MagicString('a b').replace(/\s*/g, '_').toString(), '_a__b_')
      assert.strictEqual(new MagicString('axb').replace(/x?/g, 'Y').toString(), 'YaYYbY')
    })

    it('should start a global regexp from the beginning of the string', () => {
      const re = /o/g
      re.exec('foo') // leaves lastIndex at 2

      assert.strictEqual(new MagicString('foo').replace(re, 'X').toString(), 'fXX')
      assert.strictEqual(re.lastIndex, 0)
    })

    it('does not resurrect removed content when the match sits on it', () => {
      // https://github.com/made-in-common/magic-string/issues/223
      assert.strictEqual(new MagicString('00').remove(0, 1).replace('0', '1').toString(), '1')
      assert.strictEqual(new MagicString('00').remove(0, 1).replace(/0/, '1').toString(), '1')
    })

    it('replaces the first match still present in the output', () => {
      // the first occurrence has been removed, so the second one is replaced,
      // and the replacer sees the surviving match's index
      const s = new MagicString('0-0').remove(0, 1).replace('0', (_, index) => String(index))
      assert.strictEqual(s.toString(), '-2')
    })

    it('does nothing when every match has been removed', () => {
      assert.strictEqual(new MagicString('00').remove(0, 2).replace('0', '1').toString(), '')
      assert.strictEqual(new MagicString('00').remove(0, 2).replace(/0/, '1').toString(), '')
    })

    it('replaces a match over a range that one overwrite spread across several chunks', () => {
      // `appendLeft(1, '')` inserts nothing but splits the range, so the
      // replacement is stored on the first chunk and the second is emptied,
      // which must not count as removed
      assert.strictEqual(new MagicString('aa').update(0, 2, 'Q').replace('aa', 'P').toString(), 'P')
      const s = new MagicString('aa').appendLeft(1, '').update(0, 2, 'Q')
      assert.strictEqual(s.clone().replace('aa', 'P').toString(), 'P')
      assert.strictEqual(s.clone().replace(/a+/, 'P').toString(), 'P')

      // the emptied chunk may itself be split afterwards
      const t = new MagicString('aaa').appendLeft(1, '').overwrite(0, 3, 'Q').appendLeft(2, '')
      assert.strictEqual(t.replace('aaa', 'P').toString(), 'P')
    })

    it('skips a match over the rest of an overwritten range when the replacement is left out or gone', () => {
      const create = () => new MagicString('abc').appendLeft(1, '').update(0, 3, 'Q')

      // the match leaves out the first chunk, so the replacement would be doubled
      assert.strictEqual(create().replace('bc', 'P').toString(), 'Q')
      // editing the first chunk on its own drops the replacement for the rest
      assert.strictEqual(create().update(0, 1, 'R').replace('abc', 'P').toString(), 'R')
      assert.strictEqual(create().reset(0, 1).replace('abc', 'P').toString(), 'a')
      // and removed content stays removed
      assert.strictEqual(create().remove(1, 3).replace('abc', 'P').toString(), 'Q')
      assert.strictEqual(create().update(1, 3, '').replace('abc', 'P').toString(), 'Q')
    })

    it('skips a match inside overwritten content and replaces a later one', () => {
      // the first `b` was overwritten with `xyz`, so it is no longer in the
      // output; the second one is still there
      const s = new MagicString('abcabc').overwrite(0, 3, 'xyz')
      assert.strictEqual(s.replace('b', 'Q').toString(), 'xyzaQc')

      const t = new MagicString('abcabc').overwrite(0, 3, 'xyz')
      assert.strictEqual(t.replace(/b/, 'Q').toString(), 'xyzaQc')
    })

    it('skips a match that starts or ends inside overwritten content', () => {
      const ends = new MagicString('abcdabcd').overwrite(2, 4, 'XY')
      assert.strictEqual(ends.replace('bc', 'Q').toString(), 'abXYaQd')

      const starts = new MagicString('abcdabcd').overwrite(0, 2, 'XY')
      assert.strictEqual(starts.replace('bc', 'Q').toString(), 'XYcdaQd')
    })

    it('skips an empty match inside overwritten content', () => {
      const s = new MagicString('abc').overwrite(0, 3, 'xyz')
      assert.strictEqual(s.replace(/(?=b)/, 'Q').toString(), 'xyz')
    })

    it('still replaces a match covering a replacement whole', () => {
      const s = new MagicString('abc').overwrite(0, 3, 'xyz')
      assert.strictEqual(s.replace('abc', 'Q').toString(), 'Q')
    })

    it('skips an empty match between two removed ranges', () => {
      // the lookahead matches at 2, which is removed whether [1, 3) went in one
      // call or two
      assert.strictEqual(new MagicString('abcd').remove(1, 3).replace(/(?=c)/, '-').toString(), 'ad')
      assert.strictEqual(new MagicString('abcd').remove(1, 2).remove(2, 3).replace(/(?=c)/, '-').toString(), 'ad')
    })

    it('replaces an empty match in an empty string', () => {
      assert.strictEqual(new MagicString('').replace('', 'b').toString(), ''.replace('', 'b'))
      assert.strictEqual(new MagicString('').replace(/x?/, 'b').toString(), ''.replace(/x?/, 'b'))
      assert.strictEqual(new MagicString('').replace(/a*/g, 'b').toString(), ''.replace(/a*/g, 'b'))
      assert.strictEqual(new MagicString('').replaceAll('', 'b').toString(), ''.replaceAll('', 'b'))
      assert.strictEqual(new MagicString('').replaceAll(/x*/g, 'b').toString(), ''.replaceAll(/x*/g, 'b'))
    })
  })
})
