import type { Chunk } from './Chunk.ts'
import type { ExclusionRange } from './MagicString.ts'
import type { DecodedSourceMap, SourceMapOptions } from './SourceMap.ts'
import { MagicString } from './MagicString.ts'
import { MagicStringError } from './MagicStringError.ts'
import { SourceMap } from './SourceMap.ts'
import { ChunkIndex } from './utils/ChunkIndex.ts'
import { getRelativePath } from './utils/getRelativePath.ts'
import { isObject } from './utils/isObject.ts'
import { Mappings } from './utils/Mappings.ts'
import { MappingsEncoder } from './utils/MappingsEncoder.ts'

const hasOwnProp = Object.prototype.hasOwnProperty
const EMPTY_NAME_INDEX = new Map<string, number>()

export interface BundleOptions {
  intro?: string
  separator?: string
}

export interface BundleSourceDescription {
  filename?: string
  content: MagicString
  ignoreList?: boolean
  indentExclusionRanges?: ExclusionRange | ExclusionRange[]
  separator?: string
}

// what `sources` holds: every field resolved once in addSource
interface BundleSource {
  filename: string | undefined
  content: MagicString
  ignoreList: boolean | undefined
  indentExclusionRanges: ExclusionRange | ExclusionRange[] | undefined
  separator: string
}

interface UniqueSource {
  filename: string
  content: string
}

export interface BundledSourceFileRecord {
  filename: string
  content: string
}

export interface BundleSourceMapOptions extends Omit<SourceMapOptions, 'includeContent'> {
  /**
   * Whether to include the original content of each source in the map's `sourcesContent` array.
   * Can also be a function that receives the source's `filename` and `content` and returns
   * whether to include it, allowing per-source control (for example, omitting content for
   * sources that are otherwise loadable at runtime, such as public http(s) urls).
   */
  includeContent?: boolean | ((source: BundledSourceFileRecord) => boolean)
}

export interface DecodedSourceMapOrMissingContent extends Omit<DecodedSourceMap, 'sourcesContent'> {
  sourcesContent: Array<string | null>
}

export class Bundle {
  /** @internal */
  declare intro: string
  /** @internal */
  declare separator: string
  /** @internal */
  declare sources: BundleSource[]
  /** @internal */
  declare uniqueSources: UniqueSource[]
  /** @internal */
  declare uniqueSourceIndexByFilename: Map<string, number>
  declare indentExclusionRanges: ExclusionRange | ExclusionRange[] | undefined

  constructor(options: BundleOptions = {}) {
    this.intro = options.intro || ''
    this.separator = options.separator !== undefined
      ? options.separator
      : '\n'
    this.sources = []
    this.uniqueSources = []
    this.uniqueSourceIndexByFilename = new Map()
  }

  /**
   * Adds the specified source to the bundle, which can either be a `MagicString` object directly,
   * or an options object that holds a magic string `content` property and optionally provides
   * a `filename` for the source within the bundle, as well as an optional `ignoreList` hint
   * (which defaults to `false`). The `filename` is used when constructing the source map for the
   * bundle, to identify this `source` in the source map's `sources` field. The `ignoreList` hint
   * is used to populate the `x_google_ignoreList` extension field in the source map, which is a
   * mechanism for tools to signal to debuggers that certain sources should be ignored by default
   * (depending on user preferences).
   */
  addSource(source: MagicString | BundleSourceDescription): this {
    if (source instanceof MagicString) {
      return this.addSource({
        content: source,
        filename: source.filename,
        separator: this.separator,
      })
    }

    if (!isObject(source) || !source.content) {
      throw new MagicStringError('addSource() requires a `content` property that is a MagicString')
    }

    const content = source.content
    const record: BundleSource = {
      content,
      filename: hasOwnProp.call(source, 'filename')
        ? source.filename
        : content.filename,
      ignoreList: hasOwnProp.call(source, 'ignoreList')
        ? source.ignoreList
        : content.ignoreList,
      indentExclusionRanges: hasOwnProp.call(source, 'indentExclusionRanges')
        ? source.indentExclusionRanges
        : content.indentExclusionRanges,
      separator: source.separator ?? this.separator,
    }

    if (record.filename) {
      const index = this.uniqueSourceIndexByFilename.get(record.filename)
      if (index === undefined) {
        this.uniqueSourceIndexByFilename.set(record.filename, this.uniqueSources.length)
        this.uniqueSources.push({ filename: record.filename, content: content.original })
      }
      else if (content.original !== this.uniqueSources[index].content) {
        throw new MagicStringError(
          `duplicate filename "${record.filename}" with different content, use unique filenames`,
        )
      }
    }

    this.sources.push(record)
    return this
  }

  /**
   * Appends `str` as a new source without a filename. Only `options.separator` is read, and it defaults to `''`
   * rather than to the bundle separator.
   */
  append(str: string, options?: BundleOptions): this {
    this.addSource({
      content: new MagicString(str),
      separator: (options && options.separator) || '',
    })

    return this
  }

  /**
   * Returns an independent copy of the bundle: every source's `MagicString` is cloned, so later edits to either
   * bundle do not affect the other.
   */
  clone(): this {
    const bundle = new Bundle({
      intro: this.intro,
      separator: this.separator,
    })

    this.sources.forEach((source) => {
      bundle.addSource({
        filename: source.filename,
        content: source.content.clone(),
        ignoreList: source.ignoreList,
        indentExclusionRanges: source.indentExclusionRanges,
        separator: source.separator,
      })
    })

    return bundle as this
  }

  /**
   * Flattens the bundle into a single `MagicString`, so the concatenated result can be
   * processed further with the full `MagicString` API. The returned string's `original`
   * is the concatenation of every source's `original`, and all existing edits, inserts,
   * intros, outros and separators are preserved as inserted content, so its `toString()`
   * equals the bundle's `toString()` and its sourcemap maps back to that combined original.
   *
   * Because a `MagicString` maps to a single source, per-source `filename`s are not carried
   * over; generate the bundle's map before flattening if you need the multi-source mapping.
   */
  toMagicString(): MagicString {
    const combinedOriginal = this.sources.map(source => source.content.original).join('')
    const combined = new MagicString(combinedOriginal)

    let offset = 0
    let pending = this.intro
    let first: Chunk | null = null
    let last: Chunk | null = null
    let hasMovedChunks = false
    let hasRemoved = false

    for (const [i, source] of this.sources.entries()) {
      const magicString = source.content
      const separator = i > 0
        ? source.separator
        : ''

      // A source with no original contributes only inserted text (its intro, any
      // appends, its outro), which has no place in the combined coordinate space,
      // so fold it into the text waiting in front of the next real chunk.
      if (magicString.original.length === 0) {
        pending += separator + magicString.toString()
        continue
      }

      pending += separator + magicString.intro

      let sourceFirst: Chunk | null = null
      let previous: Chunk | null = null
      let originalChunk: Chunk | null = magicString._ensureChunks()
      while (originalChunk) {
        const chunk = originalChunk.clone(combinedOriginal)
        chunk.start += offset
        chunk.end += offset
        // these record positions in the source's original too
        if (chunk.replacesUntil !== -1)
          chunk.replacesUntil += offset
        if (chunk.replacedFrom !== -1)
          chunk.replacedFrom += offset
        chunk.previous = previous
        chunk.next = null
        if (previous)
          previous.next = chunk
        sourceFirst ??= chunk
        previous = chunk
        originalChunk = originalChunk.next
      }
      const sourceLast = previous!

      sourceFirst!.intro = pending + sourceFirst!.intro
      pending = ''
      sourceLast.outro += magicString.outro

      if (last) {
        last.next = sourceFirst
        sourceFirst!.previous = last
      }
      else {
        first = sourceFirst
      }
      last = sourceLast

      const locations = magicString.sourcemapLocations
      if (locations !== null) {
        locations.forEach((index) => {
          // a location past this source's end would land in the next source's range
          if (index < magicString.original.length)
            combined.addSourcemapLocation(index + offset)
        })
      }
      const names = magicString.storedNames
      if (names !== null && names.size > 0) {
        const combinedNames = (combined.storedNames ??= new Set())
        names.forEach(name => combinedNames.add(name))
      }
      if (magicString.hasMovedChunks)
        hasMovedChunks = true
      if (magicString._hasRemoved)
        hasRemoved = true

      offset += magicString.original.length
    }

    if (!first || !last) {
      // every source was empty (or there were none): keep the default empty chunk
      // and hang all the inserted text off the string-level intro
      combined.intro = pending
      return combined
    }

    if (pending)
      last.outro += pending

    combined.firstChunk = first
    combined.lastChunk = last
    combined.chunkIndex = ChunkIndex.fromChunks(first, combinedOriginal.length, !hasMovedChunks)
    combined.hasMovedChunks = hasMovedChunks
    combined._hasRemoved = hasRemoved

    return combined
  }

  /**
   * Generates a sourcemap object with raw mappings in array form, rather than encoded as a string.
   * Takes the same options as `generateMap`.
   */
  generateDecodedMap(options: BundleSourceMapOptions = {}): DecodedSourceMapOrMissingContent {
    const mappings = new Mappings(options.hires)
    const { names, x_google_ignoreList } = this._generateMappings(mappings)

    return {
      ...this._mapProperties(options, names, x_google_ignoreList),
      mappings: mappings.raw,
      rangeMappings: mappings.rawRangeMappings,
    }
  }

  /**
   * Generates a version 3 sourcemap covering every source that has a `filename`.
   * Options are as per `MagicString#generateMap`, except that `includeContent` can also be a per-source function.
   */
  generateMap(
    options: BundleSourceMapOptions = {},
  ): Omit<SourceMap, 'sourcesContent'> & { sourcesContent: Array<string | null> } {
    const encoder = new MappingsEncoder()
    const mappings = new Mappings(options.hires, encoder)
    const { names, x_google_ignoreList } = this._generateMappings(mappings)

    // bundle maps always provide sourcesContent, while SourceMap types it as optional
    return new SourceMap({
      ...this._mapProperties(options, names, x_google_ignoreList),
      mappings: encoder.finish(mappings.rawSegments),
      rangeMappings: mappings.rawRangeMappings,
    }) as Omit<SourceMap, 'sourcesContent'> & {
      sourcesContent: Array<string | null>
    }
  }

  /** @internal */
  _generateMappings(mappings: Mappings): { names: string[], x_google_ignoreList: number[] | undefined } {
    let ignoreList: Set<number> | undefined
    let storedNames: Set<string> | null = null
    for (let i = 0; i < this.sources.length; i++) {
      const sourceNames = this.sources[i].content.storedNames
      if (sourceNames !== null && sourceNames.size > 0) {
        storedNames ??= new Set()
        sourceNames.forEach(name => storedNames!.add(name))
      }
    }
    const names = storedNames
      ? [...storedNames]
      : []
    const nameIndex = names.length > 0
      ? new Map(names.map((name, i) => [name, i]))
      : EMPTY_NAME_INDEX

    if (this.intro) {
      mappings.advance(this.intro)
    }

    this.sources.forEach((source, i) => {
      if (i > 0) {
        // mirrors toString(): a source can override the bundle separator
        mappings.advance(source.separator)
      }

      // addSource() registers every truthy filename in uniqueSourceIndexByFilename
      const sourceIndex = source.filename
        ? this.uniqueSourceIndexByFilename.get(source.filename)!
        : -1
      mappings.addMagicString(source.content, sourceIndex, nameIndex)

      if (source.ignoreList && sourceIndex !== -1) {
        ignoreList ??= new Set()
        ignoreList.add(sourceIndex)
      }
    })

    return {
      names,
      x_google_ignoreList: ignoreList
        ? [...ignoreList]
        : undefined,
    }
  }

  /** @internal */
  _mapProperties(
    options: BundleSourceMapOptions,
    names: string[],
    x_google_ignoreList: number[] | undefined,
  ): Omit<DecodedSourceMapOrMissingContent, 'mappings' | 'rangeMappings'> {
    return {
      file: options.file
        ? options.file.split(/[/\\]/).pop()
        : undefined,
      sources: this.uniqueSources.map((source) => {
        return options.file
          ? getRelativePath(options.file, source.filename)
          : source.filename
      }),
      sourcesContent: this.uniqueSources.map((source) => {
        const includeContent = typeof options.includeContent === 'function'
          ? options.includeContent(source)
          : options.includeContent

        return includeContent ? source.content : null
      }),
      names,
      x_google_ignoreList,
    }
  }

  /**
   * Returns the most common indent string among the sources, falling back to a tab.
   */
  getIndentString(): string {
    const indentStringCounts = new Map<string, number>()

    this.sources.forEach((source) => {
      const indentStr = source.content._getRawIndentString()

      if (indentStr == null)
        return

      indentStringCounts.set(indentStr, (indentStringCounts.get(indentStr) ?? 0) + 1)
    })

    return [
      ...indentStringCounts.entries(),
    ].sort(([, a], [, b]) => b - a)[0]?.[0] ?? '\t'
  }

  /**
   * Prefixes each line of every source and of the intro with `indentStr`, guessed with `getIndentString()`
   * when not supplied. Each source's `indentExclusionRanges` are left unindented.
   */
  indent(indentStr?: string): this {
    if (indentStr === undefined) {
      indentStr = this.getIndentString()
    }

    if (indentStr === '')
      return this // noop

    // every ECMAScript line terminator ends a line, not only `\n`
    let trailingNewline = !this.intro || /[\n\r\u2028\u2029]$/.test(this.intro)

    this.sources.forEach((source, i) => {
      // `trailingNewline` tracks whether the output so far ends a line. A
      // separator is output too: one ending in a line terminator starts a
      // line, and one with other visible text continues it
      if (i > 0) {
        if (/[\n\r\u2028\u2029]$/.test(source.separator))
          trailingNewline = true
        else if (/\S/.test(source.separator))
          trailingNewline = false
      }

      source.content.indent(indentStr, {
        exclude: source.indentExclusionRanges,
        indentStart: trailingNewline,
      })

      // an empty source leaves the output as it was
      const lastChar = source.content.lastChar()
      if (lastChar !== '')
        trailingNewline = /[\n\r\u2028\u2029]/.test(lastChar)
    })

    if (this.intro) {
      this.intro = this.intro.replace(/^[^\r\n]/gm, match => indentStr + match)
    }

    return this
  }

  /**
   * Prepends `str` to the bundle's intro.
   */
  prepend(str: string): this {
    this.intro = str + this.intro
    return this
  }

  /**
   * Returns the intro followed by every source's generated string, joined by their separators.
   */
  toString(): string {
    const body = this.sources
      .map((source, i) => {
        const str = (i > 0
          ? source.separator
          : '') + source.content.toString()

        return str
      })
      .join('')

    return this.intro + body
  }

  /**
   * Returns true if the bundle's output is empty (disregarding white space).
   */
  isEmpty(): boolean {
    if (this.intro.length && this.intro.trim())
      return false
    if (this.sources.some((source, i) => {
      // mirrors toString(): every source but the first is preceded by a separator
      return (i > 0 && source.separator.trim() !== '') || !source.content.isEmpty()
    })) {
      return false
    }
    return true
  }

  /**
   * Returns the length of the bundle's output; unlike `MagicString#length`, this equals `bundle.toString().length`.
   */
  length(): number {
    return this.sources.reduce((length, source, i) => {
      // mirrors toString(): every source but the first is preceded by a separator
      return length + (i > 0
        ? source.separator.length
        : 0) + source.content.length() + source.content.intro.length + source.content.outro.length
    }, this.intro.length)
  }

  /**
   * Removes empty lines from the start and end.
   */
  trimLines(): this {
    return this.trim('[\\r\\n]')
  }

  /**
   * Trims content matching `charType` (defaults to `\s`, i.e. whitespace) from the start and end.
   */
  trim(charType?: string): this {
    return this.trimStart(charType).trimEnd(charType)
  }

  /**
   * Trims content matching `charType` (defaults to `\s`, i.e. whitespace) from the start.
   */
  trimStart(charType?: string): this {
    const rx = new RegExp(`^(?:${charType || '\\s'})+`)
    this.intro = this.intro.replace(rx, '')

    if (!this.intro) {
      for (let i = 0; i < this.sources.length; i += 1) {
        const source = this.sources[i]

        if (i > 0) {
          // mirrors toString(): every source but the first is preceded by a separator
          source.separator = source.separator.replace(rx, '')

          if (source.separator) {
            break
          }
        }

        if (source.content.trimStartAborted(charType)) {
          break
        }
      }
    }

    return this
  }

  /**
   * Trims content matching `charType` (defaults to `\s`, i.e. whitespace) from the end.
   */
  trimEnd(charType?: string): this {
    const rx = new RegExp(`(?:${charType || '\\s'})+$`)

    for (let i = this.sources.length - 1; i >= 0; i -= 1) {
      const source = this.sources[i]

      if (source.content.trimEndAborted(charType)) {
        return this
      }

      if (i > 0) {
        // mirrors toString(): every source but the first is preceded by a separator
        source.separator = source.separator.replace(rx, '')

        if (source.separator) {
          return this
        }
      }
    }

    this.intro = this.intro.replace(rx, '')

    return this
  }
}
