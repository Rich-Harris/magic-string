export function guessIndent(code: string): string | null {
  // one pass over the line starts, instead of splitting into lines and
  // filtering them with regexps
  let tabbed = 0
  let spaced = 0
  let min = Infinity

  // A lone `\r`, `\u2028` or `\u2029` starts a line just like `\n` does, so
  // line starts after one count too. Without any of them (the LF and CRLF
  // cases) the walk stays on `indexOf`.
  const terminatorRx = /[\u2028\u2029]|\r(?!\n)/.test(code)
    ? /[\n\r\u2028\u2029]/g
    : null

  let start = 0
  while (true) {
    const char = code.charCodeAt(start)
    if (char === 9 /* \t */) {
      tabbed++
    }
    else if (char === 32 /* space */ && code.charCodeAt(start + 1) === 32) {
      spaced++
      let end = start + 2
      while (code.charCodeAt(end) === 32) end++
      if (end - start < min)
        min = end - start
    }

    let next: number
    if (terminatorRx) {
      terminatorRx.lastIndex = start
      const match = terminatorRx.exec(code)
      next = match ? match.index : -1
    }
    else {
      next = code.indexOf('\n', start)
    }
    if (next === -1)
      break
    start = next + 1
  }

  if (tabbed === 0 && spaced === 0) {
    return null
  }

  // More lines tabbed than spaced? Assume tabs, and
  // default to tabs in the case of a tie (or nothing
  // to go on)
  if (tabbed >= spaced) {
    return '\t'
  }

  // Otherwise, we need to guess the multiple
  return ' '.repeat(min)
}
