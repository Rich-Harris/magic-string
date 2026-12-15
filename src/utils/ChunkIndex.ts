import type { Chunk } from '../Chunk.ts'

const MAX_LEAF = 64
const HALF_LEAF = 32
const MAX_NODE = 64
const HALF_NODE = 32

class BLeaf {
  readonly isLeaf = true
  keys: Int32Array
  vals: Chunk[]
  len: number
  next: BLeaf | null
  prev: BLeaf | null

  constructor() {
    this.keys = new Int32Array(MAX_LEAF)
    this.vals = Array.from<Chunk>({ length: MAX_LEAF })
    this.len = 0
    this.next = null
    this.prev = null
  }
}

class BNode {
  readonly isLeaf = false
  keys: Int32Array
  children: Array<BLeaf | BNode>
  len: number

  constructor() {
    this.keys = new Int32Array(MAX_NODE)
    this.children = Array.from<BLeaf | BNode>({ length: MAX_NODE + 1 })
    this.len = 0
  }
}

interface SplitResult {
  sep: number
  right: BLeaf | BNode
}

function searchLeaf(keys: Int32Array, len: number, index: number): number {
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
    const leaf = new BLeaf()
    leaf.keys[0] = initialChunk.start
    leaf.vals[0] = initialChunk
    leaf.len = 1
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
    const idx = this.lastIdx
    const len = leaf.len

    // O(1) hot path: cached slot and its immediate neighbors cover sequential
    // forward and reverse edit/slice scans without touching the tree root
    if (idx < len) {
      const c = leaf.vals[idx]
      if (c.start <= index && index < c.end)
        return c
      if (idx + 1 < len) {
        const c2 = leaf.vals[idx + 1]
        if (c2.start <= index && index < c2.end) {
          this.lastIdx = idx + 1
          return c2
        }
      }
      if (idx > 0) {
        const c0 = leaf.vals[idx - 1]
        if (c0.start <= index && index < c0.end) {
          this.lastIdx = idx - 1
          return c0
        }
      }
    }

    // Still inside the cached leaf?
    if (len > 0) {
      if (index >= leaf.keys[0] && index < leaf.vals[len - 1].end) {
        const pos = searchLeaf(leaf.keys, len, index)
        this.lastIdx = pos
        return leaf.vals[pos]
      }
      // Immediate next leaf (forward leaf-boundary crossing)
      const nextLeaf = leaf.next
      if (nextLeaf !== null && index >= nextLeaf.keys[0] && index < nextLeaf.vals[nextLeaf.len - 1].end) {
        const pos = index < nextLeaf.vals[0].end ? 0 : searchLeaf(nextLeaf.keys, nextLeaf.len, index)
        this.lastLeaf = nextLeaf
        this.lastIdx = pos
        return nextLeaf.vals[pos]
      }
      // Immediate previous leaf (reverse leaf-boundary crossing)
      const prevLeaf = leaf.prev
      if (prevLeaf !== null && index >= prevLeaf.keys[0] && index < prevLeaf.vals[prevLeaf.len - 1].end) {
        const last = prevLeaf.len - 1
        const pos = index >= prevLeaf.keys[last] ? last : searchLeaf(prevLeaf.keys, prevLeaf.len, index)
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
      let hi = node.len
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
    const pos = searchLeaf(leaf.keys, leaf.len, index)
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
    const idx = this.lastIdx
    if (idx < leaf.len && leaf.vals[idx] === chunk && leaf.len < MAX_LEAF) {
      const pos = idx + 1
      if (pos < leaf.len) {
        leaf.keys.copyWithin(pos + 1, pos, leaf.len)
        for (let i = leaf.len; i > pos; i--)
          leaf.vals[i] = leaf.vals[i - 1]
      }
      leaf.keys[pos] = newChunk.start
      leaf.vals[pos] = newChunk
      leaf.len += 1
      this.size += 1
      this.lastIdx = pos
      return
    }
    this.insert(newChunk)
  }

  insert(chunk: Chunk): void {
    const key = chunk.start
    const split = this.insertRec(this.root, key, chunk)
    if (split !== null) {
      const newRoot = new BNode()
      newRoot.keys[0] = split.sep
      newRoot.children[0] = this.root
      newRoot.children[1] = split.right
      newRoot.len = 1
      this.root = newRoot
    }
    this.size += 1
  }

  private insertRec(node: BLeaf | BNode, key: number, val: Chunk): SplitResult | null {
    if (node.isLeaf) {
      const keys = node.keys
      const vals = node.vals
      let lo = 0
      let hi = node.len
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (keys[mid] < key)
          lo = mid + 1
        else
          hi = mid
      }

      if (node.len < MAX_LEAF) {
        if (lo < node.len) {
          keys.copyWithin(lo + 1, lo, node.len)
          for (let i = node.len; i > lo; i--)
            vals[i] = vals[i - 1]
        }
        keys[lo] = key
        vals[lo] = val
        node.len += 1
        this.lastLeaf = node
        this.lastIdx = lo
        return null
      }

      // Split full leaf into [0, splitAt) and [splitAt, MAX_LEAF + 1)
      const right = new BLeaf()
      if (lo >= HALF_LEAF) {
        const rIdx = lo - HALF_LEAF
        const moveCount = MAX_LEAF - HALF_LEAF
        for (let i = 0; i < rIdx; i++) {
          right.keys[i] = keys[HALF_LEAF + i]
          right.vals[i] = vals[HALF_LEAF + i]
        }
        right.keys[rIdx] = key
        right.vals[rIdx] = val
        for (let i = rIdx; i < moveCount; i++) {
          right.keys[i + 1] = keys[HALF_LEAF + i]
          right.vals[i + 1] = vals[HALF_LEAF + i]
        }
        right.len = moveCount + 1
        node.len = HALF_LEAF
        this.lastLeaf = right
        this.lastIdx = rIdx
      }
      else {
        const leftKeep = HALF_LEAF - 1
        const moveCount = MAX_LEAF - leftKeep
        for (let i = 0; i < moveCount; i++) {
          right.keys[i] = keys[leftKeep + i]
          right.vals[i] = vals[leftKeep + i]
        }
        right.len = moveCount
        node.len = leftKeep
        if (lo < node.len) {
          keys.copyWithin(lo + 1, lo, node.len)
          for (let i = node.len; i > lo; i--)
            vals[i] = vals[i - 1]
        }
        keys[lo] = key
        vals[lo] = val
        node.len += 1
        this.lastLeaf = node
        this.lastIdx = lo
      }

      right.next = node.next
      if (right.next !== null)
        right.next.prev = right
      right.prev = node
      node.next = right
      return { sep: right.keys[0], right }
    }

    const keys = node.keys
    let lo = 0
    let hi = node.len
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

    if (node.len < MAX_NODE) {
      if (lo < node.len) {
        keys.copyWithin(lo + 1, lo, node.len)
        for (let i = node.len + 1; i > lo + 1; i--)
          node.children[i] = node.children[i - 1]
      }
      keys[lo] = split.sep
      node.children[lo + 1] = split.right
      node.len += 1
      return null
    }

    // Split full internal node
    const right = new BNode()
    const tempKeys = new Int32Array(MAX_NODE + 1)
    const tempChildren = Array.from<BLeaf | BNode>({ length: MAX_NODE + 2 })
    for (let i = 0; i < lo; i++) tempKeys[i] = keys[i]
    tempKeys[lo] = split.sep
    for (let i = lo; i < MAX_NODE; i++) tempKeys[i + 1] = keys[i]
    for (let i = 0; i <= lo; i++) tempChildren[i] = node.children[i]
    tempChildren[lo + 1] = split.right
    for (let i = lo + 1; i <= MAX_NODE; i++) tempChildren[i + 1] = node.children[i]

    const promote = tempKeys[HALF_NODE]
    node.len = HALF_NODE
    for (let i = 0; i < HALF_NODE; i++) node.keys[i] = tempKeys[i]
    for (let i = 0; i <= HALF_NODE; i++) node.children[i] = tempChildren[i]

    right.len = MAX_NODE - HALF_NODE
    for (let i = 0; i < right.len; i++) right.keys[i] = tempKeys[HALF_NODE + 1 + i]
    for (let i = 0; i <= right.len; i++) right.children[i] = tempChildren[HALF_NODE + 1 + i]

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
        if (node.len < 1 || node.len > MAX_LEAF)
          throw new Error(`invalid leaf len ${node.len}`)
        for (let i = 0; i < node.len; i++) {
          if (node.keys[i] !== node.vals[i].start)
            throw new Error(`leaf key mismatch at ${i}: ${node.keys[i]} !== ${node.vals[i].start}`)
          if (i > 0 && node.keys[i] <= node.keys[i - 1])
            throw new Error(`unsorted leaf keys at ${i}`)
        }
        leaves.push(node)
        return node.keys[0]
      }
      if (node.len < 1 || node.len > MAX_NODE)
        throw new Error(`invalid node len ${node.len}`)
      const firstMin = checkNode(node.children[0])
      for (let i = 0; i < node.len; i++) {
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
      total += leaf.len
    }
    if (total !== this.size)
      throw new Error(`size mismatch: counted ${total}, expected ${this.size}`)
  }
}
