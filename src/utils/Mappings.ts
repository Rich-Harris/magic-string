import type { BitSet } from '../BitSet.ts'
import type { Chunk } from '../Chunk.ts'
import type { MagicString } from '../MagicString.ts'
import type { SourceMapOptions, SourceMapRangeMappings } from '../SourceMap.ts'
import type { SourceLocation } from './getLocator.ts'
import type { FullSegment, MappingsEncoder } from './MappingsEncoder.ts'
import { LINE_TERMINATOR } from './getLocator.ts'

const LF = 10
const CR = 13

// equivalent to /\w/ without the `u` flag, which only matches ASCII word characters
const WORD_CHAR_TABLE = /* #__PURE__ */ (() => {
  const table = new Uint8Array(128)
  for (let c = 48; c <= 57; c++) table[c] = 1
  for (let c = 65; c <= 90; c++) table[c] = 1
  for (let c = 97; c <= 122; c++) table[c] = 1
  table[95] = 1
  return table
})()

function locateInto(lineOffsets: number[], index: number, out: SourceLocation): SourceLocation {
  let i = 0
  let j = lineOffsets.length
  while (i < j) {
    const m = (i + j) >> 1
    if (index < lineOffsets[m]) {
      j = m
    }
    else {
      i = m + 1
    }
  }
  const line = i - 1
  out.line = line
  out.column = index - lineOffsets[line]
  return out
}

export class Mappings {
  declare hires: SourceMapOptions['hires']
  declare generatedCodeLine: number
  declare generatedCodeColumn: number
  declare raw: FullSegment[][]
  declare rawSegments: FullSegment[]
  declare rawRangeMappings: SourceMapRangeMappings | undefined
  declare rawRangeMappingsIndices: number[]
  declare encoder: MappingsEncoder | null
  // number of segments emitted on the current generated line, needed for
  // experimental-range indices when streaming directly to an encoder
  declare private lineSegmentCount: number
  // whether the generated code so far ends with a CR, so a leading LF of the
  // next piece completes that CRLF instead of starting another line
  declare afterCR: boolean

  constructor(hires: SourceMapOptions['hires'], encoder: MappingsEncoder | null = null) {
    this.hires = hires
    this.generatedCodeLine = 0
    this.generatedCodeColumn = 0
    this.raw = []
    this.rawSegments = this.raw[this.generatedCodeLine] = []
    this.rawRangeMappingsIndices = []
    // only the experimental-range mode produces range mappings; the other modes
    // must not pay for a per-line array nor advertise an empty `rangeMappings`
    this.rawRangeMappings = hires === 'experimental-range' ? [this.rawRangeMappingsIndices] : undefined
    this.encoder = encoder
    this.lineSegmentCount = 0
    this.afterCR = false
  }

  /** Whether `code` is the LF of a CRLF whose generated line already ended. */
  private completesCRLF(code: number): boolean {
    return this.afterCR && code === LF
  }

  private emitSegment(
    genColumn: number,
    sourceIndex: number,
    sourceLine: number,
    sourceColumn: number,
    nameIndex: number,
  ): void {
    const encoder = this.encoder
    if (encoder !== null) {
      encoder.writeSegment(genColumn, sourceIndex, sourceLine, sourceColumn, nameIndex)
    }
    else if (nameIndex >= 0) {
      this.rawSegments.push([genColumn, sourceIndex, sourceLine, sourceColumn, nameIndex])
    }
    else {
      this.rawSegments.push([genColumn, sourceIndex, sourceLine, sourceColumn])
    }
    this.lineSegmentCount += 1
  }

  private nextLine(): void {
    if (this.encoder === null) {
      this.generatedCodeLine += 1
      this.raw[this.generatedCodeLine] = this.rawSegments = []
    }
    else {
      this.encoder.writeEndLine()
      this.generatedCodeLine += 1
    }
    this.generatedCodeColumn = 0
    this.lineSegmentCount = 0
    if (this.rawRangeMappings)
      this.rawRangeMappings[this.generatedCodeLine] = this.rawRangeMappingsIndices = []
  }

  /**
   * Emits the mappings for one MagicString: its intro, every chunk (with the
   * chunk's own intro/outro) and its outro. `sourceIndex === -1` means the
   * string has no source of its own, so its content only advances the
   * generated position without mapping anything.
   */
  addMagicString(magicString: MagicString, sourceIndex: number, nameIndex: Map<string, number>): void {
    const { original } = magicString
    const lineOffsets = magicString._getLineOffsets()
    const loc: SourceLocation = { line: 0, column: 0 }

    if (magicString.intro)
      this.advance(magicString.intro)

    for (let chunk: Chunk | null = magicString.firstChunk; chunk; chunk = chunk.next) {
      if (chunk.intro.length)
        this.advance(chunk.intro)

      if (sourceIndex === -1) {
        this.advance(chunk.content)
      }
      else if (chunk.edited) {
        const name = chunk.storeName ? nameIndex.get(original.slice(chunk.start, chunk.replacesUntil)) : undefined
        this.addEdit(sourceIndex, chunk.content, locateInto(lineOffsets, chunk.start, loc), name ?? -1)
      }
      else {
        this.addUneditedChunk(sourceIndex, chunk, original, lineOffsets, locateInto(lineOffsets, chunk.start, loc), magicString._getSourcemapLocations())
      }

      if (chunk.outro.length)
        this.advance(chunk.outro)
    }

    if (magicString.outro)
      this.advance(magicString.outro)
  }

  addEdit(sourceIndex: number, content: string, loc: SourceLocation, nameIndex: number): void {
    if (!content.length)
      return

    let lineStart = this.completesCRLF(content.charCodeAt(0)) ? 1 : 0
    LINE_TERMINATOR.lastIndex = lineStart
    // add a segment for each line in the content, except the empty one after a
    // trailing line terminator, else code afterwards would fill one line too many
    while (lineStart < content.length) {
      this.emitSegment(this.generatedCodeColumn, sourceIndex, loc.line, loc.column, nameIndex)

      if (!LINE_TERMINATOR.test(content))
        break
      this.nextLine()
      lineStart = LINE_TERMINATOR.lastIndex
    }

    this.generatedCodeColumn += content.length - lineStart
    this.afterCR = content.charCodeAt(content.length - 1) === CR
  }

  addUneditedChunk(
    sourceIndex: number,
    chunk: Chunk,
    original: string,
    lineOffsets: number[],
    loc: SourceLocation,
    sourcemapLocations: BitSet | null,
  ): void {
    const end = chunk.end
    let i = chunk.start

    if (i < end && this.completesCRLF(original.charCodeAt(i))) {
      loc.line += 1
      loc.column = 0
      i += 1
    }

    const encoder = this.encoder
    const lineCount = lineOffsets.length

    if (!this.hires) {
      // without hires only the first character of each line and the explicitly
      // added sourcemap locations get a segment, so walk line by line
      const bits = sourcemapLocations ? sourcemapLocations.bits : null
      const bitsLength = bits ? bits.length : 0
      while (i < end) {
        const hasNextLine = loc.line + 1 < lineCount
        const nextLineStart = hasNextLine ? lineOffsets[loc.line + 1] : end
        const newline = hasNextLine
          ? Math.min(
              nextLineStart - (original.charCodeAt(nextLineStart - 1) === LF && original.charCodeAt(nextLineStart - 2) === CR ? 2 : 1),
              end,
            )
          : end
        if (newline > i) {
          if (encoder !== null) {
            encoder.writeSegment(this.generatedCodeColumn, sourceIndex, loc.line, loc.column, -1)
          }
          else {
            this.rawSegments.push([this.generatedCodeColumn, sourceIndex, loc.line, loc.column])
          }
          this.lineSegmentCount += 1
          if (bits !== null && bitsLength > 0) {
            const last = Math.min((newline - 1) >> 5, bitsLength - 1)
            for (let w = (i + 1) >> 5; w <= last; w++) {
              let word = bits[w]
              if (!word)
                continue
              const base = w << 5
              while (word) {
                const lowest = word & -word
                const index = base + 31 - Math.clz32(lowest)
                if (index > i && index < newline) {
                  const offset = index - i
                  if (encoder !== null) {
                    encoder.writeSegment(this.generatedCodeColumn + offset, sourceIndex, loc.line, loc.column + offset, -1)
                  }
                  else {
                    this.rawSegments.push([this.generatedCodeColumn + offset, sourceIndex, loc.line, loc.column + offset])
                  }
                  this.lineSegmentCount += 1
                }
                word ^= lowest
              }
            }
          }
          const len = newline - i
          loc.column += len
          this.generatedCodeColumn += len
        }
        if (newline === end)
          break
        loc.line += 1
        loc.column = 0
        this.nextLine()
        i = nextLineStart
      }
    }
    else if (this.hires === true) {
      while (i < end) {
        const hasNextLine = loc.line + 1 < lineCount
        const nextLineStart = hasNextLine ? lineOffsets[loc.line + 1] : end
        const newline = hasNextLine
          ? Math.min(
              nextLineStart - (original.charCodeAt(nextLineStart - 1) === LF && original.charCodeAt(nextLineStart - 2) === CR ? 2 : 1),
              end,
            )
          : end
        if (newline > i) {
          const len = newline - i
          if (encoder !== null) {
            encoder.writeSegment(this.generatedCodeColumn, sourceIndex, loc.line, loc.column, -1)
            if (len > 1)
              encoder.writeHiresRun(len - 1)
          }
          else {
            const rawSegments = this.rawSegments
            const genCol = this.generatedCodeColumn
            const srcLine = loc.line
            const srcCol = loc.column
            for (let k = 0; k < len; k++) {
              rawSegments.push([genCol + k, sourceIndex, srcLine, srcCol + k])
            }
          }
          this.lineSegmentCount += len
          loc.column += len
          this.generatedCodeColumn += len
        }
        if (newline === end)
          break
        loc.line += 1
        loc.column = 0
        this.nextLine()
        i = nextLineStart
      }
    }
    else if (this.hires === 'boundary') {
      while (i < end) {
        const hasNextLine = loc.line + 1 < lineCount
        const nextLineStart = hasNextLine ? lineOffsets[loc.line + 1] : end
        const newline = hasNextLine
          ? Math.min(
              nextLineStart - (original.charCodeAt(nextLineStart - 1) === LF && original.charCodeAt(nextLineStart - 2) === CR ? 2 : 1),
              end,
            )
          : end
        let charInHiresBoundary = false
        let genCol = this.generatedCodeColumn
        let srcCol = loc.column
        const srcLine = loc.line
        if (encoder !== null) {
          for (let p = i; p < newline; p++) {
            const code = original.charCodeAt(p)
            if (code < 128 && WORD_CHAR_TABLE[code] === 1) {
              if (!charInHiresBoundary) {
                encoder.writeSegment(genCol, sourceIndex, srcLine, srcCol, -1)
                this.lineSegmentCount += 1
                charInHiresBoundary = true
              }
            }
            else {
              encoder.writeSegment(genCol, sourceIndex, srcLine, srcCol, -1)
              this.lineSegmentCount += 1
              charInHiresBoundary = false
            }
            srcCol += 1
            genCol += 1
          }
        }
        else {
          const rawSegments = this.rawSegments
          for (let p = i; p < newline; p++) {
            const code = original.charCodeAt(p)
            if (code < 128 && WORD_CHAR_TABLE[code] === 1) {
              if (!charInHiresBoundary) {
                rawSegments.push([genCol, sourceIndex, srcLine, srcCol])
                this.lineSegmentCount += 1
                charInHiresBoundary = true
              }
            }
            else {
              rawSegments.push([genCol, sourceIndex, srcLine, srcCol])
              this.lineSegmentCount += 1
              charInHiresBoundary = false
            }
            srcCol += 1
            genCol += 1
          }
        }
        loc.column = srcCol
        this.generatedCodeColumn = genCol
        if (newline === end)
          break
        loc.line += 1
        loc.column = 0
        this.nextLine()
        i = nextLineStart
      }
    }
    else {
      // hires === 'experimental-range': walk line by line, emitting at most one
      // range-start segment on the first non-terminator char (when another char
      // follows) and one closing segment on the last char/terminator of the chunk
      let rangeStarted = false
      while (i < end) {
        const hasNextLine = loc.line + 1 < lineCount
        const nextLineStart = hasNextLine ? lineOffsets[loc.line + 1] : end
        const newline = hasNextLine
          ? Math.min(
              nextLineStart - (original.charCodeAt(nextLineStart - 1) === LF && original.charCodeAt(nextLineStart - 2) === CR ? 2 : 1),
              end,
            )
          : end
        if (newline > i) {
          if (!rangeStarted && i + 1 < end) {
            this.rawRangeMappingsIndices.push(this.lineSegmentCount)
            this.emitSegment(this.generatedCodeColumn, sourceIndex, loc.line, loc.column, -1)
            rangeStarted = true
          }
          const len = newline - i
          if (newline === end) {
            const lastOffset = len - 1
            this.emitSegment(this.generatedCodeColumn + lastOffset, sourceIndex, loc.line, loc.column + lastOffset, -1)
            loc.column += len
            this.generatedCodeColumn += len
            break
          }
          loc.column += len
          this.generatedCodeColumn += len
        }
        if (nextLineStart >= end) {
          this.emitSegment(this.generatedCodeColumn, sourceIndex, loc.line, loc.column, -1)
        }
        loc.line += 1
        loc.column = 0
        this.nextLine()
        i = nextLineStart
      }
    }

    if (end > chunk.start)
      this.afterCR = original.charCodeAt(end - 1) === CR
  }

  advance(str: string): void {
    if (!str)
      return

    let lineStart = this.completesCRLF(str.charCodeAt(0)) ? 1 : 0
    LINE_TERMINATOR.lastIndex = lineStart
    while (LINE_TERMINATOR.test(str)) {
      this.nextLine()
      lineStart = LINE_TERMINATOR.lastIndex
    }

    this.generatedCodeColumn += str.length - lineStart
    this.afterCR = str.charCodeAt(str.length - 1) === CR
  }
}
