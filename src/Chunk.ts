export class Chunk {
  declare start: number
  declare end: number
  declare intro: string
  declare outro: string
  declare storeName: boolean | undefined
  declare edited: boolean
  // An overwrite that spans several chunks stores its replacement on the first
  // of them and empties the rest. The first records where the overwritten range
  // ends in `replacesUntil`, and the rest record where it starts in
  // `replacedFrom`. Both are -1 otherwise
  declare replacesUntil: number
  declare replacedFrom: number
  declare previous: Chunk | null
  declare next: Chunk | null
  // When backed by the root `MagicString#original` string, `_source` holds a
  // reference to that root string so `split()` needs zero `.slice()` allocations
  // and `original`/`content` slice `[start, end)` lazily when unedited.
  /** @internal */
  declare _source: string | null
  /** @internal */
  declare _original: string
  /** @internal */
  declare _content: string

  constructor(start: number, end: number, content: string, source: string | null = null) {
    this.start = start
    this.end = end
    this._source = source
    if (source !== null) {
      this._original = ''
      this._content = ''
    }
    else {
      this._original = content
      this._content = content
    }

    this.intro = ''
    this.outro = ''

    this.storeName = false
    this.edited = false
    this.replacesUntil = -1
    this.replacedFrom = -1

    this.previous = null
    this.next = null
  }

  get original(): string {
    return this._source !== null ? this._source.slice(this.start, this.end) : this._original
  }

  set original(value: string) {
    this._source = null
    this._original = value
  }

  get content(): string {
    return this.edited || this._source === null
      ? this._content
      : this._source.slice(this.start, this.end)
  }

  set content(value: string) {
    this._content = value
  }

  /** @internal */
  get contentLength(): number {
    return this.edited || this._source === null ? this._content.length : this.end - this.start
  }

  appendLeft(content: string): void {
    this.outro += content
  }

  appendRight(content: string): void {
    this.intro = this.intro + content
  }

  clone(sourceOverride?: string): Chunk {
    const source = sourceOverride !== undefined ? sourceOverride : this._source
    const chunk = source !== null
      ? new Chunk(this.start, this.end, '', source)
      : new Chunk(this.start, this.end, this._original)

    chunk.intro = this.intro
    chunk.outro = this.outro
    chunk._content = this._content
    chunk.storeName = this.storeName
    chunk.edited = this.edited
    chunk.replacesUntil = this.replacesUntil
    chunk.replacedFrom = this.replacedFrom

    return chunk
  }

  contains(index: number): boolean {
    return this.start < index && index < this.end
  }

  eachNext(fn: (chunk: Chunk) => void): void {
    fn(this)

    let chunk = this.next
    while (chunk) {
      fn(chunk)
      chunk = chunk.next
    }
  }

  eachPrevious(fn: (chunk: Chunk) => void): void {
    fn(this)

    let chunk = this.previous
    while (chunk) {
      fn(chunk)
      chunk = chunk.previous
    }
  }

  edit(content: string, storeName?: boolean, contentOnly?: boolean): this {
    this._content = content
    if (!contentOnly) {
      this.intro = ''
      this.outro = ''
    }
    this.storeName = storeName

    this.edited = true

    return this
  }

  prependLeft(content: string): void {
    this.outro = content + this.outro
  }

  prependRight(content: string): void {
    this.intro = content + this.intro
  }

  reset(): void {
    this.intro = ''
    this.outro = ''
    this.replacesUntil = -1
    this.replacedFrom = -1
    if (this.edited) {
      this._content = this._source === null ? this._original : ''
      this.storeName = false
      this.edited = false
    }
  }

  split(index: number): Chunk {
    let newChunk: Chunk
    if (this._source !== null) {
      newChunk = new Chunk(index, this.end, '', this._source)
    }
    else {
      const sliceIndex = index - this.start
      const originalBefore = this._original.slice(0, sliceIndex)
      const originalAfter = this._original.slice(sliceIndex)
      this._original = originalBefore
      newChunk = new Chunk(index, this.end, originalAfter)
      if (!this.edited)
        this._content = originalBefore
    }

    newChunk.outro = this.outro
    this.outro = ''

    this.end = index

    if (this.edited) {
      // only an emptied edited chunk can be split (see MagicString#_splitChunk);
      // the new chunk must stay empty too, or it would resurrect removed text.
      // Content only, so the outro moved over above is kept
      newChunk.edit('', false, true)
      // if an overwrite emptied this chunk, its replacement stands for both halves
      newChunk.replacedFrom = this.replacedFrom
    }

    newChunk.next = this.next
    if (newChunk.next)
      newChunk.next.previous = newChunk
    newChunk.previous = this
    this.next = newChunk

    return newChunk
  }

  toString(): string {
    const content = this.edited || this._source === null
      ? this._content
      : this._source.slice(this.start, this.end)
    if (!this.intro.length && !this.outro.length)
      return content
    return this.intro + content + this.outro
  }

  trimEnd(rx: RegExp): boolean | undefined {
    this.outro = this.outro.replace(rx, '')
    if (this.outro.length)
      return true

    const content = this.content
    const trimmed = content.replace(rx, '')

    if (trimmed.length) {
      if (trimmed !== content) {
        if (this.edited) {
          // the content of an edited chunk no longer lines up with its range in the
          // original string, so there is no index to split at - trim it in place
          this.edit(trimmed, this.storeName, true)
        }
        else {
          this.split(this.start + trimmed.length).edit('', undefined, true)
        }
      }
      return true
    }
    else {
      this.edit('', undefined, true)

      this.intro = this.intro.replace(rx, '')
      if (this.intro.length)
        return true
    }
  }

  trimStart(rx: RegExp): boolean | undefined {
    this.intro = this.intro.replace(rx, '')
    if (this.intro.length)
      return true

    const content = this.content
    const trimmed = content.replace(rx, '')

    if (trimmed.length) {
      if (trimmed !== content) {
        if (this.edited) {
          // the content of an edited chunk no longer lines up with its range in the
          // original string, so there is no index to split at - trim it in place
          this.edit(trimmed, this.storeName, true)
        }
        else {
          this.split(this.end - trimmed.length)
          this.edit('', undefined, true)
        }
      }
      return true
    }
    else {
      this.edit('', undefined, true)

      this.outro = this.outro.replace(rx, '')
      if (this.outro.length)
        return true
    }
  }
}
