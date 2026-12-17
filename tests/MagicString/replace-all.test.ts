import { assert, describe, it } from 'vitest'
import { MagicStringError } from '../../src/index.ts'
import { IntegrityCheckingMagicString as MagicString } from '../__utils/IntegrityCheckingMagicString.ts'

describe('magicString', () => {
  describe('replaceAll', () => {
    it('works with string replace', () => {
      assert.strictEqual(new MagicString('1212').replaceAll('2', '3').toString(), '1313')
    })
    it('works with string replace and function replacer', () => {
      const code = '1 2 1 2'
      const s = new MagicString(code)
      const indexs: number[] = []
      const _strs: string[] = []

      s.replaceAll('2', (match: string, i: number, str: string) => {
        indexs.push(i)
        _strs.push(str)
        return `${match}-3`
      })

      assert.strictEqual(s.toString(), '1 2-3 1 2-3')
      assert.deepEqual(indexs, [2, 6])
      assert.deepEqual(_strs, [code, code])
    })

    it('should not treat string as regexp', () => {
      assert.strictEqual(new MagicString('1234').replaceAll('.', '*').toString(), '1234')
    })

    it('should use substitution directly', () => {
      assert.strictEqual(new MagicString('11').replaceAll('1', '$0$1').toString(), '$0$1$0$1')
    })

    it('should not search back', () => {
      assert.strictEqual(new MagicString('121212').replaceAll('12', '21').toString(), '212121')
    })

    it('global regex result the same as .replace', () => {
      const s1 = new MagicString('1 2 3 4 a b c').replaceAll(/(\d)/g, 'xx$1$10').toString()
      assert.strictEqual(s1, 'xx110 xx220 xx330 xx440 a b c')
      assert.strictEqual(
        s1,
        new MagicString('1 2 3 4 a b c').replace(/(\d)/g, 'xx$1$10').toString(),
      )

      const s2 = new MagicString('1 2 3 4 a b c').replaceAll(/(\d)/g, '$$').toString()
      assert.strictEqual(s2, '$ $ $ $ a b c')
      assert.strictEqual(
        s2,
        new MagicString('1 2 3 4 a b c').replace(/(\d)/g, '$$').toString(),
      )

      const s3 = new MagicString('hey this is magic')
        .replaceAll(/(\w)(\w+)/g, (_, $1, $2) => `${$1.toUpperCase()}${$2}`)
        .toString()
      assert.strictEqual(s3, 'Hey This Is Magic')
      assert.strictEqual(
        s3,
        new MagicString('hey this is magic')
          .replace(/(\w)(\w+)/g, (_, $1, $2) => `${$1.toUpperCase()}${$2}`)
          .toString(),
      )
    })

    it('rejects with non-global regexp', () => {
      assert.throws(
        () => new MagicString('123').replaceAll(/./, ''),
        MagicStringError,
        'replaceAll() requires a global RegExp',
      )
    })

    it('should insert at every zero-length match', () => {
      assert.strictEqual(
        new MagicString('a\nb\nc').replaceAll(/^/gm, '// ').toString(),
        '// a\n// b\n// c',
      )
      assert.strictEqual(new MagicString('a\nb').replaceAll(/$/gm, ';').toString(), 'a;\nb;')
      assert.strictEqual(new MagicString('ab cd').replaceAll(/\b/g, '|').toString(), '|ab| |cd|')
      assert.strictEqual(new MagicString('abc').replaceAll(/x*/g, '-').toString(), '-a-b-c-')
      assert.strictEqual(new MagicString('abc').replaceAll('', '-').toString(), '-a-b-c-')
    })

    it('should step over a whole code point for a unicode-aware regexp', () => {
      // without the `u` flag the surrogate halves are matched between, as they are
      // by `String.prototype.replaceAll`
      const emoji = '\u{1F600}'

      assert.strictEqual(
        new MagicString(`a${emoji}b`).replaceAll(/x*/gu, '.').toString(),
        `.a.${emoji}.b.`,
      )
      assert.strictEqual(
        new MagicString(`a${emoji}b`).replaceAll(/x*/g, '.').toString(),
        `.a.${emoji[0]}.${emoji[1]}.b.`,
      )
      // lone high surrogate is not paired, so AdvanceStringIndex steps by 1 code unit
      assert.strictEqual(
        new MagicString('\uD800a').replaceAll(/x*/gu, '.').toString(),
        '.\uD800.a.',
      )
    })

    it('passes named capture groups to a replacer with multiple groups', () => {
      const seen: Array<[string, string, string, number, Record<string, string>]> = []
      const s = new MagicString('ab cd').replaceAll(/(?<a>\w)(?<b>\w)/g, (m, a, b, idx, _str, groups) => {
        seen.push([m, a, b, idx, groups])
        return `${b}${a}`
      })
      assert.strictEqual(s.toString(), 'ba dc')
      assert.deepEqual(seen, [
        [
          'ab',
          'a',
          'b',
          0,
          { a: 'a', b: 'b' },
        ],
        [
          'cd',
          'c',
          'd',
          3,
          { a: 'c', b: 'd' },
        ],
      ])
    })

    it('falls back to matchAll for global RegExp subclasses overriding Symbol.matchAll', () => {
      class CustomRegExp extends RegExp {
        override [Symbol.matchAll](str: string): RegExpStringIterator<RegExpExecArray> {
          return super[Symbol.matchAll](str)
        }
      }
      const s = new MagicString('a1b2').replaceAll(new CustomRegExp('\\d', 'g'), 'X')
      assert.strictEqual(s.toString(), 'aXbX')
    })

    it('should report the index of every empty-string match to a replacer', () => {
      const indexes: number[] = []
      const s = new MagicString('ab').replaceAll('', (_match, index) => {
        indexes.push(index)
        return `<${index}>`
      })

      assert.strictEqual(s.toString(), '<0>a<1>b<2>')
      assert.deepEqual(indexes, [0, 1, 2])
    })

    it('should leave the original alone when an empty match is replaced by itself', () => {
      const s = new MagicString('abc')

      s.replaceAll(/x*/g, '')
      s.replaceAll('', '')

      assert.strictEqual(s.toString(), 'abc')
      assert.strictEqual(s.hasChanged(), false)
    })

    it('expands substitution patterns for every match', () => {
      assert.strictEqual(
        new MagicString('a1b2').replaceAll(/(\d)/g, '[$1$&]').toString(),
        'a[11]b[22]',
      )
      assert.strictEqual(new MagicString('foo foo').replaceAll('foo', '$&$&').toString(), 'foofoo foofoo')
    })

    it('expands substitution patterns at every empty-string match', () => {
      const code = 'ab'

      assert.strictEqual(
        new MagicString(code).replaceAll('', '$`').toString(),
        code.replaceAll('', '$`'),
      )
      assert.strictEqual(
        new MagicString(code).replaceAll('', '<$$>').toString(),
        code.replaceAll('', '<$$>'),
      )
    })

    it('skips matches whose content has been removed', () => {
      // https://github.com/made-in-common/magic-string/issues/223
      assert.strictEqual(new MagicString('000').remove(0, 1).replaceAll('0', '1').toString(), '11')
      assert.strictEqual(new MagicString('000').remove(0, 1).replaceAll(/0/g, '1').toString(), '11')
    })

    it('skips matches inside overwritten content', () => {
      // the first `b` was overwritten, so only the second is replaced, and
      // the replacer is not called for the skipped match
      const indexes: number[] = []
      const s = new MagicString('abcabc').overwrite(0, 3, 'xyz')
      const result = s.replaceAll('b', (_match, index) => {
        indexes.push(index)
        return 'Q'
      })
      assert.strictEqual(result.toString(), 'xyzaQc')
      assert.deepEqual(indexes, [4])

      const t = new MagicString('abcabc').overwrite(3, 6, 'xyz')
      assert.strictEqual(t.replaceAll(/b/g, 'Q').toString(), 'aQcxyz')
    })

    it('skips empty matches inside removed content', () => {
      const removed = () => new MagicString('abcd').remove(1, 3)
      const indexes: number[] = []

      assert.strictEqual(removed().replaceAll('', '-').toString(), '-a--d-')
      // `/x*/g` matches the empty string at every index, as an empty search does
      assert.strictEqual(
        removed().replaceAll('', '-').toString(),
        removed().replaceAll(/x*/g, '-').toString(),
      )

      removed().replaceAll('', (_match, index) => {
        indexes.push(index)
        return '-'
      })
      assert.deepEqual(indexes, [0, 1, 3, 4])
    })

    it('skips empty matches between two removed ranges', () => {
      // removing [1, 3) in two steps leaves a chunk boundary at 2, which is
      // still inside removed content
      const removed = () => new MagicString('abcd').remove(1, 2).remove(2, 3)
      const indexes: number[] = []

      assert.strictEqual(removed().replaceAll('', '-').toString(), '-a--d-')
      assert.strictEqual(removed().replaceAll(/x*/g, '-').toString(), '-a--d-')

      removed().replaceAll('', (_match, index) => {
        indexes.push(index)
        return '-'
      })
      assert.deepEqual(indexes, [0, 1, 3, 4])
    })

    it('skips empty matches inside removed content after a split', () => {
      const removed = () => new MagicString('abcd').appendLeft(2, '').remove(1, 3)

      assert.strictEqual(removed().replaceAll('', '-').toString(), '-a--d-')
      assert.strictEqual(removed().replaceAll(/x*/g, '-').toString(), '-a--d-')
    })

    it('finds removed content that lies before the last searched chunk', () => {
      // the insert at 5 leaves the chunk search past the removed range, so the
      // lookup for a match inside it has to walk backwards to find it
      const create = () => new MagicString('000----').remove(0, 3).appendLeft(5, '!')

      assert.strictEqual(create().replaceAll('0', '1').toString(), '--!--')
      assert.strictEqual(create().replaceAll(/0/g, '1').toString(), '--!--')
      assert.strictEqual(create().replace('0', '1').toString(), '--!--')
    })

    it('replaces matches over a range that one overwrite spread across several chunks', () => {
      // the first pass overwrites 'aa', which the insert of nothing has split,
      // and the second pass matches the same range again
      const s = new MagicString('aa').appendLeft(1, '')
      s.replaceAll(/a+/g, 'P')
      assert.strictEqual(s.replaceAll(/a+/g, 'Q').toString(), 'Q')

      assert.strictEqual(new MagicString('aa').appendLeft(1, '').overwrite(0, 2, 'Q').replaceAll('aa', 'P').toString(), 'P')
      // any earlier edit can split the range, here the removal
      assert.strictEqual(new MagicString('abcd').remove(0, 1).update(0, 2, 'Q').replaceAll('ab', 'P').toString(), 'Pcd')
    })
  })
})
