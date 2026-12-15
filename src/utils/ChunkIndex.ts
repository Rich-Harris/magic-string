import type { Chunk } from '../Chunk.ts'

const MAX_LEAF = 64
const HALF_LEAF = 32
const MAX_NODE = 64
const HALF_NODE = 32

class BLeaf {
  readonly isLeaf = true
  keys: number[]
  vals: Chunk[]
  next: BLeaf | null
  prev: BLeaf | null

  constructor(keys: number[] = [], vals: Chunk[] = []) {
    this.keys = keys
    this.vals = vals
    this.next = null
    this.prev = null
  }
}

class BNode {
  readonly isLeaf = false
  keys: number[]
  children: Array<BLeaf | BNode>

  constructor(keys: number[] = [], children: Array<BLeaf | BNode> = []) {
    this.keys = keys
    this.children = children
  }
}

interface SplitResult {
  sep: number
  right: BLeaf | BNode
}

function searchLeaf(keys: number[], len: number, index: number): number {
  let lo = 0
  let hi = len - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (keys[mid] <= index)
      lo = mid
    else
      hi = mid - 1
  }
  return lo
}

function insertAt<T>(arr: T[], pos: number, value: T): void {
  const len = arr.length
  arr.push(value)
  for (let i = len; i > pos; i--)
    arr[i] = arr[i - 1]
  arr[pos] = value
}

/**
 * B+Tree indexing contiguous chunks covering `[0, originalLength)` by their
 * original `start` offset. Replaces the dual `byStart`/`byEnd` Maps so both
 * sequential and random-order edits/slices stay fast (O(1) cached sequential,
 * O(log_64 K) worst-case) without maintaining two large hash tables.
 */
export class ChunkIndex {
  private root: BLeaf | BNode
  private lastLeaf: BLeaf
  private lastIdx: number
  private originalLength: number
  size: number

  constructor(initialChunk: Chunk) {
    const leaf = new BLeaf([initialChunk.start], [initialChunk])
    this.root = leaf
    this.lastLeaf = leaf
    this.lastIdx = 0
    this.originalLength = initialChunk.end
    this.size = 1
  }

  /**
   * Builds a `ChunkIndex` for an existing chunk list covering `[0, originalLength)`.
   * When `inOrder` is true (no `move()` has reordered the list), chunks are already
   * sorted by `start` and appended in O(N) amortized time.
   */
  static fromChunks(firstChunk: Chunk, originalLength: number, inOrder: boolean): ChunkIndex {
    const index = new ChunkIndex(firstChunk)
    index.originalLength = originalLength

    let prev = firstChunk
    let chunk = firstChunk.next
    if (inOrder) {
      while (chunk) {
        index.insertAfterSplit(prev, chunk)
        prev = chunk
        chunk = chunk.next
      }
    }
    else {
      while (chunk) {
        index.insert(chunk)
        chunk = chunk.next
      }
    }
    return index
  }

  /**
   * Returns the chunk whose original range contains `index` (`start <= index < end`),
   * or `undefined` when `index` is out of `[0, originalLength)`.
   */
  findContaining(index: number): Chunk | undefined {
    if (index < 0 || index >= this.originalLength)
      return undefined

    let leaf = this.lastLeaf
    const vals = leaf.vals
    const len = vals.length
    const idx = this.lastIdx

    // O(1) hot path: cached slot and immediate neighbors cover sequential
    // forward, reverse, and strided scans without binary search or tree descent
    if (idx < len) {
      const c = vals[idx]
      if (c.start <= index && index < c.end)
        return c
      if (idx + 1 < len) {
        const c1 = vals[idx + 1]
        if (c1.start <= index && index < c1.end) {
          this.lastIdx = idx + 1
          return c1
        }
        if (idx + 2 < len) {
          const c2 = vals[idx + 2]
          if (c2.start <= index && index < c2.end) {
            this.lastIdx = idx + 2
            return c2
          }
        }
      }
      if (idx > 0) {
        const c0 = vals[idx - 1]
        if (c0.start <= index && index < c0.end) {
          this.lastIdx = idx - 1
          return c0
        }
      }
    }

    // Still inside the cached leaf?
    if (len > 0) {
      if (index >= leaf.keys[0] && index < vals[len - 1].end) {
        const pos = searchLeaf(leaf.keys, len, index)
        this.lastIdx = pos
        return vals[pos]
      }
      // Immediate next leaf (forward leaf-boundary crossing)
      const nextLeaf = leaf.next
      if (nextLeaf !== null && index >= nextLeaf.keys[0] && index < nextLeaf.vals[nextLeaf.vals.length - 1].end) {
        const pos = index < nextLeaf.vals[0].end ? 0 : searchLeaf(nextLeaf.keys, nextLeaf.keys.length, index)
        this.lastLeaf = nextLeaf
        this.lastIdx = pos
        return nextLeaf.vals[pos]
      }
      // Immediate previous leaf (reverse leaf-boundary crossing)
      const prevLeaf = leaf.prev
      if (prevLeaf !== null && index >= prevLeaf.keys[0] && index < prevLeaf.vals[prevLeaf.vals.length - 1].end) {
        const last = prevLeaf.keys.length - 1
        const pos = index >= prevLeaf.keys[last] ? last : searchLeaf(prevLeaf.keys, prevLeaf.keys.length, index)
        this.lastLeaf = prevLeaf
        this.lastIdx = pos
        return prevLeaf.vals[pos]
      }
    }

    // General O(log_64 K) B+Tree descent
    let node: BLeaf | BNode = this.root
    while (!node.isLeaf) {
      const keys = node.keys
      let lo = 0
      let hi = keys.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (keys[mid] <= index)
          lo = mid + 1
        else
          hi = mid
      }
      node = node.children[lo]
    }

    leaf = node
    const pos = searchLeaf(leaf.keys, leaf.keys.length, index)
    this.lastLeaf = leaf
    this.lastIdx = pos
    return leaf.vals[pos]
  }

  getByStart(index: number): Chunk | undefined {
    if (this.originalLength === 0)
      return index === 0 ? this.lastLeaf.vals[0] : undefined
    const chunk = this.findContaining(index)
    return chunk !== undefined && chunk.start === index ? chunk : undefined
  }

  getByEnd(index: number): Chunk | undefined {
    if (this.originalLength === 0)
      return index === 0 ? this.lastLeaf.vals[0] : undefined
    if (index <= 0 || index > this.originalLength)
      return undefined
    const chunk = this.findContaining(index - 1)
    return chunk !== undefined && chunk.end === index ? chunk : undefined
  }

  /**
   * Inserts `newChunk` immediately after `chunk` following `chunk.split(newChunk.start)`.
   */
  insertAfterSplit(chunk: Chunk, newChunk: Chunk): void {
    const leaf = this.lastLeaf
    const vals = leaf.vals
    const len = vals.length
    const idx = this.lastIdx
    if (idx < len && vals[idx] === chunk && len < MAX_LEAF) {
      const pos = idx + 1
      if (pos === len) {
        leaf.keys.push(newChunk.start)
        vals.push(newChunk)
      }
      else {
        insertAt(leaf.keys, pos, newChunk.start)
        insertAt(vals, pos, newChunk)
      }
      this.size += 1
      this.lastIdx = pos
      return
    }
    this.insert(newChunk)
  }

  insert(chunk: Chunk): void {
    const split = this.insertRec(this.root, chunk.start, chunk)
    if (split !== null) {
      this.root = new BNode([split.sep], [this.root, split.right])
    }
    this.size += 1
  }

  private insertRec(node: BLeaf | BNode, key: number, val: Chunk): SplitResult | null {
    if (node.isLeaf) {
      const keys = node.keys
      const vals = node.vals
      const len = keys.length
      let lo = 0
      let hi = len
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (keys[mid] < key)
          lo = mid + 1
        else
          hi = mid
      }

      if (lo === len) {
        keys.push(key)
        vals.push(val)
      }
      else {
        insertAt(keys, lo, key)
        insertAt(vals, lo, val)
      }

      if (keys.length <= MAX_LEAF) {
        this.lastLeaf = node
        this.lastIdx = lo
        return null
      }

      // Split overflowed leaf (length === MAX_LEAF + 1)
      const right = new BLeaf(keys.slice(HALF_LEAF), vals.slice(HALF_LEAF))
      keys.length = HALF_LEAF
      vals.length = HALF_LEAF

      right.next = node.next
      if (right.next !== null)
        right.next.prev = right
      right.prev = node
      node.next = right

      if (lo >= HALF_LEAF) {
        this.lastLeaf = right
        this.lastIdx = lo - HALF_LEAF
      }
      else {
        this.lastLeaf = node
        this.lastIdx = lo
      }
      return { sep: right.keys[0], right }
    }

    const keys = node.keys
    let lo = 0
    let hi = keys.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (keys[mid] <= key)
        lo = mid + 1
      else
        hi = mid
    }

    const split = this.insertRec(node.children[lo], key, val)
    if (split === null)
      return null

    if (lo === keys.length) {
      keys.push(split.sep)
      node.children.push(split.right)
    }
    else {
      insertAt(keys, lo, split.sep)
      insertAt(node.children, lo + 1, split.right)
    }

    if (keys.length <= MAX_NODE)
      return null

    // Split overflowed internal node (keys.length === MAX_NODE + 1)
    const promote = keys[HALF_NODE]
    const right = new BNode(keys.slice(HALF_NODE + 1), node.children.slice(HALF_NODE + 1))
    keys.length = HALF_NODE
    node.children.length = HALF_NODE + 1
    return { sep: promote, right }
  }

  /**
   * Validates B+Tree structural invariants (for tests / IntegrityCheckingMagicString).
   * @internal
   */
  verify(): void {
    const leaves: BLeaf[] = []
    const checkNode = (node: BLeaf | BNode): number => {
      if (node.isLeaf) {
        const len = node.keys.length
        if (len < 1 || len > MAX_LEAF || node.vals.length !== len)
          throw new Error(`invalid leaf len ${len}`)
        for (let i = 0; i < len; i++) {
          if (node.keys[i] !== node.vals[i].start)
            throw new Error(`leaf key mismatch at ${i}: ${node.keys[i]} !== ${node.vals[i].start}`)
          if (i > 0 && node.keys[i] <= node.keys[i - 1])
            throw new Error(`unsorted leaf keys at ${i}`)
        }
        leaves.push(node)
        return node.keys[0]
      }
      const len = node.keys.length
      if (len < 1 || len > MAX_NODE || node.children.length !== len + 1)
        throw new Error(`invalid node len ${len}`)
      const firstMin = checkNode(node.children[0])
      for (let i = 0; i < len; i++) {
        const childMin = checkNode(node.children[i + 1])
        if (childMin < node.keys[i])
          throw new Error(`separator invariant violated at ${i}: ${childMin} < ${node.keys[i]}`)
      }
      return firstMin
    }

    checkNode(this.root)

    let total = 0
    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i]
      if (leaf.prev !== (i > 0 ? leaves[i - 1] : null))
        throw new Error(`broken leaf prev link at ${i}`)
      if (leaf.next !== (i + 1 < leaves.length ? leaves[i + 1] : null))
        throw new Error(`broken leaf next link at ${i}`)
      total += leaf.keys.length
    }
    if (total !== this.size)
      throw new Error(`size mismatch: counted ${total}, expected ${this.size}`)
  }
}
