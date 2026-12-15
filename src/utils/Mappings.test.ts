import type { SourceLocation } from './getLocator.ts'
import { encode } from '@jridgewell/sourcemap-codec'
import { assert, describe, it } from 'vitest'
import { BitSet } from '../BitSet.ts'
import { Chunk } from '../Chunk.ts'
import { getLineOffsets } from './getLocator.ts'
import { Mappings } from './Mappings.ts'
import { MappingsEncoder, SEGMENTS_PER_FLUSH } from './MappingsEncoder.ts'

function loc(line: number, column: number): SourceLocation {
  return { line, column }
}

describe('mappings', () => {
  it('starts with an empty raw mapping for the first line', () => {
    const mappings = new Mappings(false)
    assert.deepEqual(mappings.raw, [[]])
    assert.equal(mappings.generatedCodeLine, 0)
    assert.equal(mappings.generatedCodeColumn, 0)
  })

  describe('addEdit', () => {
    it('adds a segment for single-line content', () => {
      const mappings = new Mappings(false)
      mappings.addEdit(0, 'xyz', loc(2, 4), -1)

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 2, 4],
        ],
      ])
      assert.equal(mappings.generatedCodeColumn, 3)
    })

    it('includes the name index when given', () => {
      const mappings = new Mappings(false)
      mappings.addEdit(0, 'xyz', loc(0, 0), 5)

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 0, 0, 5],
        ],
      ])
    })

    it('does nothing for empty content', () => {
      const mappings = new Mappings(false)
      mappings.addEdit(0, '', loc(0, 0), -1)

      assert.deepEqual(mappings.raw, [[]])
    })

    it('creates a new line for each newline in multi-line content', () => {
      const mappings = new Mappings(false)
      mappings.addEdit(0, 'ab\ncd', loc(0, 0), -1)

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 0, 0],
        ],
        [
          [0, 0, 0, 0],
        ],
      ])
      assert.equal(mappings.generatedCodeLine, 1)
      assert.equal(mappings.generatedCodeColumn, 2)
    })

    it('does not add a trailing segment when content ends with a newline', () => {
      const mappings = new Mappings(false)
      mappings.addEdit(0, 'ab\n', loc(0, 0), -1)

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 0, 0],
        ],
        [],
      ])
      assert.equal(mappings.generatedCodeLine, 1)
      assert.equal(mappings.generatedCodeColumn, 0)
    })

    it('does not add a segment when a lone LF completes a preceding CR', () => {
      const mappings = new Mappings(false)
      mappings.addEdit(0, 'ab\r', loc(0, 0), -1)
      mappings.addEdit(0, '\n', loc(0, 3), -1)

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 0, 0],
        ],
        [],
      ])
      assert.equal(mappings.generatedCodeLine, 1)
      assert.equal(mappings.generatedCodeColumn, 0)
    })
  })

  describe('advance', () => {
    it('does nothing for an empty string', () => {
      const mappings = new Mappings(false)
      mappings.advance('')

      assert.equal(mappings.generatedCodeLine, 0)
      assert.equal(mappings.generatedCodeColumn, 0)
    })

    it('moves the column forward for a single-line string', () => {
      const mappings = new Mappings(false)
      mappings.advance('abc')

      assert.equal(mappings.generatedCodeLine, 0)
      assert.equal(mappings.generatedCodeColumn, 3)
    })

    it('moves to a new line for each newline', () => {
      const mappings = new Mappings(false)
      mappings.advance('a\nbc\nd')

      assert.equal(mappings.generatedCodeLine, 2)
      assert.equal(mappings.generatedCodeColumn, 1)
      assert.deepEqual(mappings.raw, [[], [], []])
    })

    it('treats a leading LF as completing a preceding CR', () => {
      const mappings = new Mappings(false)
      mappings.advance('a\r')
      mappings.advance('\nb')

      assert.equal(mappings.generatedCodeLine, 1)
      assert.equal(mappings.generatedCodeColumn, 1)
      assert.deepEqual(mappings.raw, [[], []])
    })
  })

  describe('addUneditedChunk', () => {
    it('does nothing for an empty chunk', () => {
      const mappings = new Mappings(false)
      const original = ''
      const chunk = new Chunk(0, 0, original)

      mappings.addUneditedChunk(0, chunk, original, getLineOffsets(original), loc(0, 0), new BitSet())

      assert.deepEqual(mappings.raw, [[]])
      assert.equal(mappings.generatedCodeLine, 0)
      assert.equal(mappings.generatedCodeColumn, 0)
    })

    it('adds one segment per line by default (non-hires)', () => {
      const mappings = new Mappings(false)
      const original = 'ab\ncd'
      const chunk = new Chunk(0, original.length, original)
      const location = loc(0, 0)

      mappings.addUneditedChunk(0, chunk, original, getLineOffsets(original), location, new BitSet())

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 0, 0],
        ],
        [
          [0, 0, 1, 0],
        ],
      ])
      assert.deepEqual(location, { line: 1, column: 2 })
    })

    it('adds a segment for each explicit sourcemap location (non-hires)', () => {
      const mappings = new Mappings(false)
      const original = 'abcd'
      const chunk = new Chunk(0, original.length, original)
      const locations = new BitSet()
      locations.add(2)

      mappings.addUneditedChunk(0, chunk, original, getLineOffsets(original), loc(0, 0), locations)

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 0, 0],
          [2, 0, 0, 2],
        ],
      ])
    })

    it('adds one segment per character when hires is true', () => {
      const mappings = new Mappings(true)
      const original = 'ab\ncd'
      const chunk = new Chunk(0, original.length, original)

      mappings.addUneditedChunk(0, chunk, original, getLineOffsets(original), loc(0, 0), new BitSet())

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 0, 0],
          [1, 0, 0, 1],
        ],
        [
          [0, 0, 1, 0],
          [1, 0, 1, 1],
        ],
      ])
    })

    it('groups segments by word boundary when hires is "boundary"', () => {
      const mappings = new Mappings('boundary')
      const original = 'ab cd'
      const chunk = new Chunk(0, original.length, original)

      mappings.addUneditedChunk(0, chunk, original, getLineOffsets(original), loc(0, 0), new BitSet())

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 0, 0],
          [2, 0, 0, 2],
          [3, 0, 0, 3],
        ],
      ])
    })

    it('adds a single range segment when hires is "experimental-range"', () => {
      const mappings = new Mappings('experimental-range')
      const original = 'abcd'
      const chunk = new Chunk(0, original.length, original)

      mappings.addUneditedChunk(0, chunk, original, getLineOffsets(original), loc(0, 0), new BitSet())

      assert.deepEqual(mappings.raw, [
        [
          [0, 0, 0, 0],
          [3, 0, 0, 3],
        ],
      ])
      assert.deepEqual(mappings.rawRangeMappingsIndices, [0])
    })
  })

  describe('with an encoder', () => {
    it('hands each completed line to the encoder instead of growing raw', () => {
      const encoder = new MappingsEncoder()
      const mappings = new Mappings(false, encoder)
      const original = 'ab\ncd'
      const chunk = new Chunk(0, original.length, original)

      mappings.addUneditedChunk(0, chunk, original, getLineOffsets(original), loc(0, 0), new BitSet())

      assert.equal(mappings.raw.length, 1)
      assert.equal(mappings.generatedCodeLine, 1)
      // AAAA;AACA = [[[0, 0, 0, 0]], [[0, 0, 1, 0]]]
      assert.equal(encoder.finish(mappings.rawSegments), 'AAAA;AACA')
    })

    it('caps how many segments a single long line buffers', () => {
      const encoder = new MappingsEncoder()
      const mappings = new Mappings(true, encoder)
      const original = 'a'.repeat(SEGMENTS_PER_FLUSH + 2)
      const chunk = new Chunk(0, original.length, original)

      mappings.addUneditedChunk(0, chunk, original, getLineOffsets(original), loc(0, 0), new BitSet())

      assert.isBelow(mappings.rawSegments.length, SEGMENTS_PER_FLUSH)
      assert.equal(encoder.finish(mappings.rawSegments), `AAAA${',CAAC'.repeat(SEGMENTS_PER_FLUSH + 1)}`)
    })

    it('matches decoded mappings bit-for-bit across all hires modes and line terminators', () => {
      const samples = [
        'ab\ncd\n',
        '\r\nab\r\nc\rd\u2028e\u2029fg',
        '\n\nb',
        '\n\nbb',
        'word_1 + word2! foo\r\nbar baz',
      ]
      const modes = [
        false,
        true,
        'boundary',
        'experimental-range',
      ] as const
      for (const original of samples) {
        const offsets = getLineOffsets(original)
        const locations = new BitSet()
        if (original.length > 3)
          locations.add(2)
        for (const hires of modes) {
          const decoded = new Mappings(hires)
          const encoder = new MappingsEncoder()
          const streamed = new Mappings(hires, encoder)
          const chunk = new Chunk(0, original.length, original)

          decoded.addUneditedChunk(0, chunk, original, offsets, loc(0, 0), locations)
          streamed.addUneditedChunk(0, chunk, original, offsets, loc(0, 0), locations)

          assert.equal(
            encoder.finish(streamed.rawSegments),
            encode(decoded.raw),
            `hires=${String(hires)} sample=${JSON.stringify(original)}`,
          )
          assert.deepEqual(
            streamed.rawRangeMappings,
            decoded.rawRangeMappings,
            `rangeMappings hires=${String(hires)} sample=${JSON.stringify(original)}`,
          )
        }
      }
    })
  })
})
