import type { FullSegment } from './MappingsEncoder.ts'
import { encode } from '@jridgewell/sourcemap-codec'
import { assert, describe, it } from 'vitest'
import { MappingsEncoder, SEGMENTS_PER_FLUSH } from './MappingsEncoder.ts'

describe('mappingsEncoder', () => {
  it('produces an empty string for no segments', () => {
    const encoder = new MappingsEncoder()
    assert.equal(encoder.finish([]), '')
  })

  it('encodes a single segment', () => {
    const encoder = new MappingsEncoder()
    assert.equal(encoder.finish([
      [0, 0, 0, 0],
    ]), 'AAAA')
  })

  it('encodes segments on one line relative to each other', () => {
    const encoder = new MappingsEncoder()
    assert.equal(encoder.finish([
      [0, 0, 0, 0],
      [1, 0, 0, 1],
      [2, 0, 0, 2],
    ]), 'AAAA,CAAC,CAAC')
  })

  it('encodes negative deltas', () => {
    const encoder = new MappingsEncoder()
    assert.equal(encoder.finish([
      [4, 0, 2, 8],
      [5, 0, 0, 1],
    ]), encode([
      [
        [4, 0, 2, 8],
        [5, 0, 0, 1],
      ],
    ]))
  })

  it('includes the name index for five-field segments', () => {
    const encoder = new MappingsEncoder()
    assert.equal(
      encoder.finish([
        [0, 0, 0, 0, 1],
        [3, 0, 0, 3],
      ]),
      encode([
        [
          [0, 0, 0, 0, 1],
          [3, 0, 0, 3],
        ],
      ]),
    )
  })

  it('separates lines ended with endLine by semicolons and resets the generated column', () => {
    const encoder = new MappingsEncoder()
    encoder.endLine([
      [4, 0, 0, 0],
    ])
    encoder.endLine([])
    assert.equal(
      encoder.finish([
        [4, 0, 1, 0],
      ]),
      encode([
        [
          [4, 0, 0, 0],
        ],
        [],
        [
          [4, 0, 1, 0],
        ],
      ]),
    )
  })

  it('continues the current line after a partial flush through segments()', () => {
    const encoder = new MappingsEncoder()
    encoder.segments([
      [0, 0, 0, 0],
      [1, 0, 0, 1],
    ])
    assert.equal(encoder.finish([
      [2, 0, 0, 2],
    ]), 'AAAA,CAAC,CAAC')
  })

  it('drains buffered lines once enough segments accumulate', () => {
    const encoder = new MappingsEncoder()
    const decoded: FullSegment[][] = []
    for (let line = 0; line < SEGMENTS_PER_FLUSH + 10; line++) {
      const segments: FullSegment[] = [
        [0, 0, line, 0],
      ]
      decoded.push(segments)
      encoder.endLine(segments)
    }
    decoded.push([])
    assert.equal(encoder.finish([]), encode(decoded))
  })

  it('encodes output larger than its internal byte buffer', () => {
    const segments: FullSegment[] = []
    for (let i = 0; i < 20000; i++) {
      segments.push([i, 0, 0, i])
    }
    const encoder = new MappingsEncoder()
    assert.equal(encoder.finish(segments), encode([segments]))
  })

  it('flushes the internal byte buffer before writing a line separator when full', () => {
    // 4 bytes for the first segment + 3269 * 5 bytes = 16349 > FLUSH_THRESHOLD (16348),
    // so the buffer crosses the threshold on the final segment before the semicolon
    const line: FullSegment[] = []
    for (let i = 0; i < 3270; i++) {
      line.push([i, 0, 0, i])
    }
    const trailing: FullSegment[] = [
      [0, 0, 1, 0],
    ]
    const encoder = new MappingsEncoder()
    encoder.endLine(line)
    assert.equal(encoder.finish(trailing), encode([line, trailing]))
  })

  it('leaves nothing in the shared buffer for another encoder to overwrite', () => {
    const encoder = new MappingsEncoder()
    const decoded: FullSegment[][] = []
    for (let line = 0; line < SEGMENTS_PER_FLUSH; line++) {
      const segments: FullSegment[] = [
        [0, 0, line, 0],
      ]
      decoded.push(segments)
      encoder.endLine(segments)
    }

    // a second encoder running to completion in between, as a map generated
    // inside a Bundle includeContent callback does
    new MappingsEncoder().finish([
      [0, 0, 0, 0],
      [1, 0, 0, 1],
    ])

    decoded.push([])
    assert.equal(encoder.finish([]), encode(decoded))
  })

  it('streams segments, hires runs, and line breaks directly', () => {
    const encoder = new MappingsEncoder()
    encoder.writeSegment(0, 0, 0, 0, -1)
    encoder.writeHiresRun(5000)
    encoder.writeEndLine()
    encoder.writeSegment(2, 1, 3, 4, 2)
    encoder.writeHiresRun(3)

    const line0: FullSegment[] = []
    for (let i = 0; i <= 5000; i++) line0.push([i, 0, 0, i])
    const line1: FullSegment[] = [
      [2, 1, 3, 4, 2],
      [3, 1, 3, 5],
      [4, 1, 3, 6],
      [5, 1, 3, 7],
    ]
    assert.equal(encoder.finish(), encode([line0, line1]))
  })

  it('isolates interleaved direct streaming encoders', () => {
    const outer = new MappingsEncoder()
    outer.writeSegment(0, 0, 0, 0, -1)
    outer.writeHiresRun(10)

    const inner = new MappingsEncoder()
    inner.writeSegment(4, 2, 5, 6, -1)
    inner.writeEndLine()
    assert.equal(inner.finish(), encode([
      [
        [4, 2, 5, 6],
      ],
      [],
    ]))

    outer.writeEndLine()
    outer.writeSegment(0, 0, 1, 0, -1)
    const line0: FullSegment[] = []
    for (let i = 0; i <= 10; i++) line0.push([i, 0, 0, i])
    assert.equal(outer.finish(), encode([
      line0,
      [
        [0, 0, 1, 0],
      ],
    ]))
  })

  it('drains buffered lines when finish() is called without trailing segments', () => {
    const encoder = new MappingsEncoder()
    encoder.endLine([
      [0, 0, 0, 0],
    ])
    assert.equal(encoder.finish(), 'AAAA;')
  })
})
