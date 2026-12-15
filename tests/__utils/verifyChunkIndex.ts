import type { BLeaf, BNode, ChunkIndex } from '../../src/utils/ChunkIndex.ts'
import { MAX_LEAF, MAX_NODE } from '../../src/utils/ChunkIndex.ts'

/**
 * Validates B+Tree structural invariants for `ChunkIndex` (test-only helper,
 * kept out of `src/` so runtime bundles do not ship assertion code).
 */
export function verifyChunkIndex(index: ChunkIndex): void {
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

  checkNode(index.root)

  let total = 0
  for (let i = 0; i < leaves.length; i++) {
    const leaf = leaves[i]
    if (leaf.prev !== (i > 0
      ? leaves[i - 1]
      : null)) {
      throw new Error(`broken leaf prev link at ${i}`)
    }
    if (leaf.next !== (i + 1 < leaves.length
      ? leaves[i + 1]
      : null)) {
      throw new Error(`broken leaf next link at ${i}`)
    }
    total += leaf.keys.length
  }
  if (total !== index.size)
    throw new Error(`size mismatch: counted ${total}, expected ${index.size}`)
}
