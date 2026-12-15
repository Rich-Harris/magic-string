// segments produced by Mappings always carry source info, unlike the wider SourceMapSegment
export type FullSegment = [number, number, number, number] | [number, number, number, number, number]

// max decoded segments buffered before the encoder drains them into the VLQ string
export const SEGMENTS_PER_FLUSH = 4096

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const intToChar = /* #__PURE__ */ (() => {
  const chars = new Uint8Array(64)
  for (let i = 0; i < 64; i++) chars[i] = BASE64_CHARS.charCodeAt(i)
  return chars
})()

// Single-byte VLQ lookup for deltas in [-15, 15], which cover the vast majority
// of column/line/source deltas in real source maps
const SMALL_VLQ_MIN = -15
const SMALL_VLQ_MAX = 15
const smallVlq = /* #__PURE__ */ (() => {
  const table = new Uint8Array(SMALL_VLQ_MAX - SMALL_VLQ_MIN + 1)
  for (let d = SMALL_VLQ_MIN; d <= SMALL_VLQ_MAX; d++) {
    const num = d < 0 ? (-d << 1) | 1 : d << 1
    table[d - SMALL_VLQ_MIN] = intToChar[num]
  }
  return table
})()

const COMMA = 44
const SEMICOLON = 59
const CHAR_A = 65
const BUFFER_SIZE = 16384
// worst case bytes for one segment: 5 fields x 7 VLQ chars, plus a separator
const FLUSH_THRESHOLD = BUFFER_SIZE - 36

// Pre-filled ",CAAC" run buffer for `hires: true` unedited character runs, where
// every adjacent character on a line has constant VLQ delta (+1, 0, 0, +1)
const CAAC_RUN_MAX = 1638
const caacRun = /* #__PURE__ */ (() => {
  const buf = new Uint8Array(CAAC_RUN_MAX * 5)
  for (let i = 0; i < buf.length; i += 5) {
    buf[i] = COMMA
    buf[i + 1] = 67 // C (+1)
    buf[i + 2] = CHAR_A // A (0)
    buf[i + 3] = CHAR_A // A (0)
    buf[i + 4] = 67 // C (+1)
  }
  return buf
})()

// Reusable byte buffer pool (single slot): the common non-reentrant case
// allocates nothing, while a nested encoder (e.g. inside Bundle includeContent)
// gets its own buffer so encoders never overwrite each other's pending bytes
let freeBuffer: Uint8Array | null = /* #__PURE__ */ new Uint8Array(BUFFER_SIZE)

function writeVlq(buf: Uint8Array, pos: number, num: number): number {
  if (num >= SMALL_VLQ_MIN && num <= SMALL_VLQ_MAX) {
    buf[pos] = smallVlq[num - SMALL_VLQ_MIN]
    return pos + 1
  }
  num = num < 0 ? (-num << 1) | 1 : num << 1
  do {
    let clamped = num & 0b011111
    num >>>= 5
    if (num > 0)
      clamped |= 0b100000
    buf[pos++] = intToChar[clamped]
  } while (num > 0)
  return pos
}

const decoder = /* #__PURE__ */ new TextDecoder()

// Streams VLQ-encoded segments directly into a byte buffer (or drains buffered
// segment arrays), so producing an encoded map never retains decoded segment arrays
export class MappingsEncoder {
  declare private buf: Uint8Array
  declare private out: string
  declare private pos: number
  declare private lines: FullSegment[][]
  declare private buffered: number
  declare private needsComma: boolean
  declare private prevGenColumn: number
  declare private prevSourceIndex: number
  declare private prevSourceLine: number
  declare private prevSourceColumn: number
  declare private prevNameIndex: number

  constructor() {
    if (freeBuffer !== null) {
      this.buf = freeBuffer
      freeBuffer = null
    }
    else {
      this.buf = new Uint8Array(BUFFER_SIZE)
    }
    this.out = ''
    this.pos = 0
    this.lines = []
    this.buffered = 0
    this.needsComma = false
    this.prevGenColumn = 0
    this.prevSourceIndex = 0
    this.prevSourceLine = 0
    this.prevSourceColumn = 0
    this.prevNameIndex = 0
  }

  writeSegment(
    genColumn: number,
    sourceIndex: number,
    sourceLine: number,
    sourceColumn: number,
    nameIndex: number,
  ): void {
    let pos = this.pos
    if (pos > FLUSH_THRESHOLD) {
      this.flush()
      pos = 0
    }
    const buf = this.buf
    if (this.needsComma)
      buf[pos++] = COMMA
    this.needsComma = true
    pos = writeVlq(buf, pos, genColumn - this.prevGenColumn)
    this.prevGenColumn = genColumn
    if (sourceIndex === this.prevSourceIndex) {
      buf[pos++] = CHAR_A
    }
    else {
      pos = writeVlq(buf, pos, sourceIndex - this.prevSourceIndex)
      this.prevSourceIndex = sourceIndex
    }
    if (sourceLine === this.prevSourceLine) {
      buf[pos++] = CHAR_A
    }
    else {
      pos = writeVlq(buf, pos, sourceLine - this.prevSourceLine)
      this.prevSourceLine = sourceLine
    }
    pos = writeVlq(buf, pos, sourceColumn - this.prevSourceColumn)
    this.prevSourceColumn = sourceColumn
    if (nameIndex >= 0) {
      pos = writeVlq(buf, pos, nameIndex - this.prevNameIndex)
      this.prevNameIndex = nameIndex
    }
    this.pos = pos
  }

  /**
   * Emits `count` consecutive `,CAAC` segments for adjacent characters on the
   * same line of an unedited chunk in `hires: true` mode.
   */
  writeHiresRun(count: number): void {
    this.prevGenColumn += count
    this.prevSourceColumn += count
    const buf = this.buf
    let remaining = count
    while (remaining > 0) {
      const space = Math.trunc((BUFFER_SIZE - this.pos) / 5)
      if (space === 0) {
        this.flush()
        continue
      }
      const batch = remaining < space
        ? (remaining < CAAC_RUN_MAX ? remaining : CAAC_RUN_MAX)
        : (space < CAAC_RUN_MAX ? space : CAAC_RUN_MAX)
      const bytes = batch * 5
      buf.set(caacRun.subarray(0, bytes), this.pos)
      this.pos += bytes
      remaining -= batch
    }
  }

  writeEndLine(): void {
    if (this.pos > FLUSH_THRESHOLD)
      this.flush()
    this.buf[this.pos++] = SEMICOLON
    this.needsComma = false
    this.prevGenColumn = 0
  }

  endLine(segments: FullSegment[]): void {
    this.lines.push(segments)
    // count the line itself too, so content dominated by line breaks also drains
    this.buffered += segments.length + 1
    if (this.buffered >= SEGMENTS_PER_FLUSH)
      this.drain(null)
  }

  segments(segments: FullSegment[]): void {
    this.drain(segments)
  }

  finish(segments?: FullSegment[]): string {
    if (this.lines.length > 0 || (segments !== undefined && segments.length > 0))
      this.drain(segments ?? null)
    this.flush()
    if (freeBuffer === null)
      freeBuffer = this.buf
    return this.out
  }

  private drain(trailing: FullSegment[] | null): void {
    const lines = this.lines
    const lineCount = lines.length
    const buf = this.buf

    for (let l = 0; l <= lineCount; l++) {
      const line = l < lineCount ? lines[l] : trailing
      if (line === null)
        break

      for (let i = 0; i < line.length; i++) {
        const segment = line[i]
        this.writeSegment(
          segment[0],
          segment[1],
          segment[2],
          segment[3],
          segment.length === 5 ? segment[4] : -1,
        )
      }

      if (l < lineCount) {
        if (this.pos > FLUSH_THRESHOLD)
          this.flush()
        buf[this.pos++] = SEMICOLON
        this.needsComma = false
        this.prevGenColumn = 0
      }
    }
    lines.length = 0
    this.buffered = 0
    this.flush()
  }

  private flush(): void {
    if (this.pos > 0) {
      this.out += decoder.decode(this.buf.subarray(0, this.pos))
      this.pos = 0
    }
  }
}
