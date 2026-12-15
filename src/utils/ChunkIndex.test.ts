import { assert, describe, it } from 'vitest'
import { verifyChunkIndex } from '../../tests/__utils/verifyChunkIndex.ts'
import { Chunk } from '../Chunk.ts'
import { ChunkIndex } from './ChunkIndex.ts'

describe('chunkIndex', () => {
  it('handles an empty original string', () => {
    const empty = new Chunk(0, 0, '', '')
    const index = new ChunkIndex(empty)

    assert.equal(index.size, 1)
    assert.strictEqual(index.getByStart(0), empty)
    assert.strictEqual(index.getByEnd(0), empty)
    assert.strictEqual(index.getByStart(1), undefined)
    assert.strictEqual(index.getByEnd(1), undefined)
    assert.strictEqual(index.findContaining(0), undefined)
    verifyChunkIndex(index)
  })

  it('maintains invariants across multi-level forward splits', () => {
    const len = 5000
    const source = 'a'.repeat(len)
    const first = new Chunk(0, len, '', source)
    const index = new ChunkIndex(first)

    let current = first
    for (let i = 1; i < len; i++) {
      const next = current.split(i)
      index.insertAfterSplit(current, next)
      current = next
    }

    assert.equal(index.size, len)
    verifyChunkIndex(index)

    for (let i = 0; i < len; i += 17) {
      const c = index.findContaining(i)
      assert.ok(c)
      assert.equal(c.start, i)
      assert.equal(c.end, i + 1)
      assert.strictEqual(index.getByStart(i), c)
      assert.strictEqual(index.getByEnd(i + 1), c)
    }
    assert.strictEqual(index.getByStart(len), undefined)
    assert.strictEqual(index.getByEnd(0), undefined)
    assert.strictEqual(index.findContaining(-1), undefined)
    assert.strictEqual(index.findContaining(len), undefined)
  })

  it('maintains invariants across multi-level reverse splits', () => {
    const len = 5000
    const source = 'a'.repeat(len)
    const first = new Chunk(0, len, '', source)
    const index = new ChunkIndex(first)

    for (let i = len - 1; i >= 1; i--) {
      const chunk = index.findContaining(i)!
      assert.ok(chunk.contains(i))
      const next = chunk.split(i)
      index.insertAfterSplit(chunk, next)
    }

    assert.equal(index.size, len)
    verifyChunkIndex(index)

    for (let i = len - 1; i >= 0; i -= 13) {
      const c = index.findContaining(i)!
      assert.equal(c.start, i)
      assert.equal(c.end, i + 1)
      assert.strictEqual(index.getByStart(i), c)
      assert.strictEqual(index.getByEnd(i + 1), c)
    }
  })

  it('maintains invariants across random-order splits and queries', () => {
    const len = 5000
    const source = 'a'.repeat(len)
    const first = new Chunk(0, len, '', source)
    const index = new ChunkIndex(first)

    const splits = Array.from({ length: len - 1 }, (_, k) => k + 1)
    let seed = 0x12345678
    for (let i = splits.length - 1; i > 0; i--) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const j = seed % (i + 1)
      const tmp = splits[i]
      splits[i] = splits[j]
      splits[j] = tmp
    }

    for (let k = 0; k < splits.length; k++) {
      const pos = splits[k]
      const chunk = index.findContaining(pos)!
      assert.ok(chunk.contains(pos))
      const next = chunk.split(pos)
      index.insertAfterSplit(chunk, next)
    }

    assert.equal(index.size, len)
    verifyChunkIndex(index)

    // Query in shuffled order
    for (let k = 0; k < splits.length; k += 11) {
      const pos = splits[k]
      const c = index.findContaining(pos)!
      assert.equal(c.start, pos)
      assert.equal(c.end, pos + 1)
      assert.strictEqual(index.getByStart(pos), c)
      assert.strictEqual(index.getByEnd(pos + 1), c)
    }
  })

  it('rebuilds from both ordered and moved chunk lists via fromChunks', () => {
    const len = 300
    const source = 'a'.repeat(len)
    const chunks: Chunk[] = []
    for (let i = 0; i < len; i += 3) {
      chunks.push(new Chunk(i, i + 3, '', source))
    }

    // Ordered list
    for (let i = 0; i < chunks.length; i++) {
      chunks[i].previous = i > 0
        ? chunks[i - 1]
        : null
      chunks[i].next = i + 1 < chunks.length
        ? chunks[i + 1]
        : null
    }
    const ordered = ChunkIndex.fromChunks(chunks[0], len, true)
    assert.equal(ordered.size, chunks.length)
    verifyChunkIndex(ordered)
    assert.strictEqual(ordered.getByStart(99), chunks[33])
    assert.strictEqual(ordered.getByEnd(102), chunks[33])
    assert.strictEqual(ordered.getByStart(100), undefined)
    assert.strictEqual(ordered.getByEnd(100), undefined)

    // Reversed (moved) list
    const reversedChunks = [...chunks].reverse()
    for (let i = 0; i < reversedChunks.length; i++) {
      reversedChunks[i].previous = i > 0
        ? reversedChunks[i - 1]
        : null
      reversedChunks[i].next = i + 1 < reversedChunks.length
        ? reversedChunks[i + 1]
        : null
    }
    const moved = ChunkIndex.fromChunks(reversedChunks[0], len, false)
    assert.equal(moved.size, chunks.length)
    verifyChunkIndex(moved)
    for (const c of chunks) {
      assert.strictEqual(moved.getByStart(c.start), c)
      assert.strictEqual(moved.getByEnd(c.end), c)
      assert.strictEqual(moved.findContaining(c.start + 1), c)
    }
  })
})
