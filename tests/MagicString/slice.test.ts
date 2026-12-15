import { assert, describe, it } from 'vitest'
import { IntegrityCheckingMagicString as MagicString } from '../__utils/IntegrityCheckingMagicString.ts'

describe('magicString', () => {
  describe('slice', () => {
    it('should return the generated content between the specified original characters', () => {
      const s = new MagicString('abcdefghijkl')

      assert.equal(s.slice(3, 9), 'defghi')
      s.overwrite(4, 8, 'XX')
      assert.equal(s.slice(3, 9), 'dXXi')
      s.overwrite(2, 10, 'ZZ')
      assert.equal(s.slice(1, 11), 'bZZk')
      assert.equal(s.slice(2, 10), 'ZZ')

      assert.throws(
        () => s.slice(3, 9),
        /cannot use edited character 3 as slice start anchor/,
      )
    })

    it('should support slicing an empty string', () => {
      const s = new MagicString('')
      assert.equal(s.slice(), '')
    })

    it('handles out-of-range slices of an empty string', () => {
      for (const offset of [-3, 0, 3]) {
        const s = new MagicString('', { offset })
        assert.equal(s.slice(-1 - offset), '')
        assert.equal(s.slice(1 - offset, 2 - offset), '')
        assert.equal(s.slice(-2 - offset, 1 - offset), '')
        assert.equal(s.slice(-2 - offset, -1 - offset), '')
        assert.equal(s.slice(2 - offset, 1 - offset), '')
      }
    })

    it('keeps insertions at the empty original boundary', () => {
      for (const offset of [-3, 0, 3]) {
        const s = new MagicString('', { offset })
        s.appendLeft(-offset, 'left').appendRight(-offset, 'right')
        assert.equal(s.slice(-offset, 1 - offset), 'rightleft')
        assert.equal(s.slice(-offset), '')
        assert.equal(s.slice(1 - offset, 2 - offset), '')
      }
    })

    it('still validates indices when slicing an empty string', () => {
      const s = new MagicString('')
      for (const index of [Number.NaN, Number.POSITIVE_INFINITY, 0.5]) {
        assert.throws(() => s.slice(index), /must be an integer/)
        assert.throws(() => s.slice(0, index), /must be an integer/)
      }
    })

    it('defaults `end` to the original string length', () => {
      const s = new MagicString('abcdefghijkl')
      assert.equal(s.slice(3), 'defghijkl')
    })

    it('allows negative numbers as arguments', () => {
      const s = new MagicString('abcdefghijkl')
      assert.equal(s.slice(-3), 'jkl')
      assert.equal(s.slice(0, -3), 'abcdefghi')
    })

    it('clamps negative indices below -length instead of wrapping repeatedly', () => {
      const s = new MagicString('problems = 99')
      assert.equal(s.slice(-100, 5), 'probl')
      assert.equal(s.slice(-100, -1), 'problems = 9')

      const sRemove = new MagicString('problems = 99')
      sRemove.remove(-100, 5)
      assert.equal(sRemove.toString(), 'ems = 99')

      const sUpdate = new MagicString('problems = 99')
      sUpdate.update(-100, 5, 'solution')
      assert.equal(sUpdate.toString(), 'solutionems = 99')

      const sReset = new MagicString('problems = 99')
      sReset.update(0, 5, 'XXXXX')
      sReset.reset(-100, 5)
      assert.equal(sReset.toString(), 'problems = 99')
    })

    it('includes inserted characters, respecting insertion direction', () => {
      const s = new MagicString('abefij')

      s.prependRight(2, 'cd')
      s.appendLeft(4, 'gh')

      assert.equal(s.slice(), 'abcdefghij')
      assert.equal(s.slice(1, 5), 'bcdefghi')
      assert.equal(s.slice(2, 4), 'cdefgh')
      assert.equal(s.slice(3, 4), 'fgh')
      assert.equal(s.slice(0, 2), 'ab')
      assert.equal(s.slice(0, 3), 'abcde')
      assert.equal(s.slice(4, 6), 'ij')
      assert.equal(s.slice(3, 6), 'fghij')
    })

    it('supports characters moved outward', () => {
      const s = new MagicString('abcdEFghIJklmn')

      s.move(4, 6, 2)
      s.move(8, 10, 12)
      assert.equal(s.toString(), 'abEFcdghklIJmn')

      assert.equal(s.slice(1, -1), 'bEFcdghklIJm')
      assert.equal(s.slice(2, -2), 'cdghkl')
      assert.equal(s.slice(3, -3), 'dghk')
      assert.equal(s.slice(4, -4), 'EFcdghklIJ')
      assert.equal(s.slice(5, -5), 'FcdghklI')
      assert.equal(s.slice(6, -6), 'gh')
    })

    it('supports characters moved inward', () => {
      const s = new MagicString('abCDefghijKLmn')

      s.move(2, 4, 6)
      s.move(10, 12, 8)
      assert.equal(s.toString(), 'abefCDghKLijmn')

      assert.equal(s.slice(1, -1), 'befCDghKLijm')
      assert.equal(s.slice(2, -2), 'CDghKL')
      assert.equal(s.slice(3, -3), 'DghK')
      assert.equal(s.slice(4, -4), 'efCDghKLij')
      assert.equal(s.slice(5, -5), 'fCDghKLi')
      assert.equal(s.slice(6, -6), 'gh')
    })

    it('supports characters moved opposing', () => {
      const s = new MagicString('abCDefghIJkl')

      s.move(2, 4, 8)
      s.move(8, 10, 4)
      assert.equal(s.toString(), 'abIJefghCDkl')

      assert.equal(s.slice(1, -1), 'bIJefghCDk')
      assert.equal(s.slice(2, -2), '')
      assert.equal(s.slice(3, -3), '')
      assert.equal(s.slice(-3, 3), 'JefghC')
      assert.equal(s.slice(4, -4), 'efgh')
      assert.equal(s.slice(0, 3), 'abIJefghC')
      assert.equal(s.slice(3), 'Dkl')
      assert.equal(s.slice(0, -3), 'abI')
      assert.equal(s.slice(-3), 'JefghCDkl')
    })

    it('errors if replaced characters are used as slice anchors', () => {
      const s = new MagicString('abcdef')
      s.overwrite(2, 4, 'CD')

      assert.throws(() => s.slice(2, 3), /slice end anchor/)

      assert.throws(() => s.slice(3, 4), /slice start anchor/)

      assert.throws(() => s.slice(3, 5), /slice start anchor/)

      assert.equal(s.slice(1, 5), 'bCDe')
    })

    it('does not error if slice is after removed characters', () => {
      const s = new MagicString('abcdef')

      s.remove(0, 2)

      assert.equal(s.slice(2, 4), 'cd')
    })

    it('treats an end of zero as an empty upper bound', () => {
      const s = new MagicString('hello')
      assert.equal(s.slice(0, 0), '')
      assert.equal(s.slice(3, 0), '')
      assert.equal(s.slice(0, -100), '')
      assert.equal(s.slice(5, 0), '')
    })

    it('walks moved chunks when the end is zero', () => {
      const s = new MagicString('abcde')
      s.move(0, 2, 5)
      assert.equal(s.toString(), 'cdeab')
      assert.equal(s.slice(2, 0), 'cde')
      assert.equal(s.slice(4, 0), 'e')
      assert.equal(s.slice(1, 0), '')
    })

    it('should throw when an index is not an integer', () => {
      const s = new MagicString('abcdef')
      assert.throws(() => s.slice(0.5, 3), /must be an integer/)
    })

    it('should clamp an end past the original length', () => {
      const s = new MagicString('abcdef')
      assert.equal(s.slice(0, 100), 'abcdef')
    })

    it('should resolve a negative start from the end', () => {
      const s = new MagicString('abcdef')
      assert.equal(s.slice(-2), 'ef')
    })

    it('returns the same result however the string has been split', () => {
      const unsplit = new MagicString('abcdefghij')
      const split = new MagicString('abcdefghij')
      for (let i = 1; i < 10; i += 1)
        split.appendLeft(i, '')
      split.appendLeft(3, '<').appendRight(7, '>')
      unsplit.appendLeft(3, '<').appendRight(7, '>')

      for (let start = 0; start <= 10; start += 1) {
        for (let end = 0; end <= 10; end += 1)
          assert.equal(split.slice(start, end), unsplit.slice(start, end), `slice(${start}, ${end})`)
      }
    })

    it('returns an empty string when start is not before end', () => {
      const s = new MagicString('abcde')
      s.appendLeft(2, 'X')

      assert.equal(s.slice(2, 2), '')
      assert.equal(s.slice(4, 2), '')
      assert.equal(s.slice(5, 5), '')
      assert.equal(s.slice(5), '')
    })

    it('returns an empty string for the whole range when the end precedes the start in the output', () => {
      const s = new MagicString('abcdef')
      s.move(0, 3, 6)

      assert.equal(s.toString(), 'defabc')
      assert.equal(s.slice(), '')
      assert.equal(s.slice(0, 3), 'abc')
      assert.equal(s.slice(3, 6), 'def')
    })

    it('walks the output across content moved backward', () => {
      const s = new MagicString('abcdefghij')
      s.move(6, 8, 2)

      assert.equal(s.toString(), 'abghcdefij')
      assert.equal(s.slice(0, 4), 'abghcd')
      assert.equal(s.slice(1, 3), 'bghc')
      assert.equal(s.slice(4, 9), 'efi')
      assert.equal(s.slice(3, 7), '')
      assert.equal(s.slice(6, 4), 'ghcd')
      assert.equal(s.slice(7, 10), 'hcdefij')
    })

    it('walks the output across content moved forward', () => {
      const s = new MagicString('abcdefghij')
      s.move(2, 4, 8)

      assert.equal(s.toString(), 'abefghcdij')
      assert.equal(s.slice(0, 6), 'abef')
      assert.equal(s.slice(5, 9), 'fghcdi')
      assert.equal(s.slice(3, 9), 'di')
      assert.equal(s.slice(3, 5), '')
      assert.equal(s.slice(6, 3), 'ghc')
    })

    it('slices from a move to the start and to the end', () => {
      const toStart = new MagicString('abcdefghij')
      toStart.move(7, 10, 0)
      assert.equal(toStart.toString(), 'hijabcdefg')
      assert.equal(toStart.slice(8, 3), 'ijabc')
      assert.equal(toStart.slice(7, 2), 'hijab')
      assert.equal(toStart.slice(0, 7), 'abcdefg')
      assert.equal(toStart.slice(0, 10), '')

      const toEnd = new MagicString('abcdefghij')
      toEnd.move(0, 3, 10)
      assert.equal(toEnd.toString(), 'defghijabc')
      assert.equal(toEnd.slice(5, 2), 'fghijab')
      assert.equal(toEnd.slice(3, 0), 'defghij')
      assert.equal(toEnd.slice(0, 3), 'abc')
      assert.equal(toEnd.slice(0, 5), '')
    })

    it('slices after several moves', () => {
      const s = new MagicString('abcdefghij')
      s.move(0, 2, 10).move(4, 6, 2).move(8, 10, 0)

      assert.equal(s.toString(), 'efcdghijab')
      assert.equal(s.slice(2, 8), 'cdgh')
      assert.equal(s.slice(4, 2), 'efcdghijab')
      assert.equal(s.slice(8, 10), 'ij')
      assert.equal(s.slice(8, 4), '')
      assert.equal(s.slice(9, 6), '')
      assert.equal(s.slice(0, 10), '')
    })

    it('returns an empty string rather than throwing when a moved end precedes an edited start', () => {
      const s = new MagicString('abcdefghij')
      s.overwrite(2, 5, 'X').move(6, 8, 0)

      assert.equal(s.toString(), 'ghabXfij')
      assert.equal(s.slice(3, 1), '')
      assert.equal(s.slice(3, 7), '')
      assert.equal(s.slice(3, 0), '')
      assert.throws(() => s.slice(3, 4), /slice start anchor/)
      assert.throws(() => s.slice(3, 9), /slice start anchor/)
      assert.throws(() => s.slice(3, 100), /slice start anchor/)
      assert.throws(() => s.slice(6, 4), /slice end anchor/)
    })

    it('clamps an end past the original length after a move with an offset', () => {
      const s = new MagicString('abcdef', { offset: 1 })
      s.move(1, 3, 5)

      assert.equal(s.toString(), 'abefcd')
      assert.equal(s.slice(2, 10), 'd')
      assert.equal(s.slice(0, 10), 'befcd')
      assert.equal(s.slice(2, 4), '')
    })
  })
})
