import type { Chunk } from '../../src/Chunk.ts'
import { assert } from 'vitest'
import { MagicString } from '../../src/index.ts'
import { verifyChunkIndex } from './verifyChunkIndex.ts'

export class IntegrityCheckingMagicString extends MagicString {
  checkIntegrity() {
    let prevChunk: Chunk | null = null
    let chunk: Chunk | null = this.firstChunk
    let numNodes = 0
    while (chunk) {
      assert.strictEqual(this.chunkIndex.getByStart(chunk.start), chunk)
      assert.strictEqual(this.chunkIndex.getByEnd(chunk.end), chunk)
      assert.strictEqual(chunk.previous, prevChunk)
      if (prevChunk) {
        assert.strictEqual(prevChunk.next, chunk)
      }
      prevChunk = chunk
      chunk = chunk.next
      numNodes++
    }
    assert.strictEqual(prevChunk, this.lastChunk)
    assert.strictEqual(this.lastChunk.next, null)
    assert.strictEqual(this.chunkIndex.size, numNodes)
    verifyChunkIndex(this.chunkIndex)
  }
}

// class methods are not enumerable, so `for...in` would not see any of them
for (const key of Object.getOwnPropertyNames(MagicString.prototype)) {
  if (key === 'constructor') {
    continue
  }
  const desc = Object.getOwnPropertyDescriptor(MagicString.prototype, key)
  const func = desc?.value
  if (typeof func === 'function') {
    (IntegrityCheckingMagicString.prototype as unknown as Record<string, unknown>)[key] = function (this: IntegrityCheckingMagicString, ...args: unknown[]) {
      const result = (func as (...a: unknown[]) => unknown).apply(this, args)
      try {
        this.checkIntegrity()
      }
      catch (e) {
        const err = e as Error
        err.message = `Integrity error after invoking ${key}:\n${err.message}`
        throw err
      }
      return result
    }
  }
}
