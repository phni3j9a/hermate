// Ported from hermes-agent/apps/desktop/src/app/starmap/text.ts
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// RN adaptations:
// - `fmtDate` is replaced by a locale-independent Japanese date formatter with
//   the same year/month/day granularity (and a UTC month label for ring dates).
// - `wrapText` / `ellipsize` take a `measure(text) => width` callback instead of
//   a canvas context, and `wrapText` understands Japanese: it can break between
//   CJK characters, keeps Latin words intact where possible, and avoids line
//   starts with closing punctuation / line ends with opening punctuation.
// - User-visible labels/badges are Japanese with the same information.
import type { StarmapNode } from './types'

export function formatDate(ts?: null | number): string {
  if (!ts || typeof ts !== 'number' || !Number.isFinite(ts)) {
    return '不明'
  }

  const d = new Date(ts * 1000)

  if (Number.isNaN(d.getTime())) {
    return '不明'
  }

  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

/** UTC calendar month / year label for a ring bucket start (desktop `bucketLabel` month branch). */
export function formatYearMonth(ts: number, yearOnly = false): string {
  const d = new Date(ts * 1000)

  if (Number.isNaN(d.getTime())) {
    return formatDate(ts)
  }

  return yearOnly ? `${d.getUTCFullYear()}年` : `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月`
}

// Tag-style badge items for the hover tooltip — date first. Use-count is NOT a
// badge (rendered separately, right-aligned) so it's excluded here.
export function metaBadges(n: StarmapNode): string[] {
  const out: string[] = [formatDate(n.timestamp)]

  if (n.kind === 'memory') {
    out.push(n.memorySource === 'profile' ? 'プロフィールメモリー' : 'メモリー')
  } else {
    out.push(n.category)

    if (n.createdBy === 'agent' || n.createdBy === 'learn') {
      out.push('学習済み')
    }

    if (n.pinned) {
      out.push('ピン留め')
    }
  }

  return out.filter(Boolean)
}

// Bare "xN" use-count, last in the badge row. Null when never used.
export function countLabel(n: StarmapNode): null | string {
  return n.kind === 'skill' && n.useCount > 0 ? `x${n.useCount}` : null
}

// Footer-row content for the tooltip. Reserved primitive — returns nothing for
// now (skills have no UUID; their id is just the name). Wire real detail here
// later and the tooltip lays it out automatically.
export function nodeFooter(node: StarmapNode): null | string {
  void node

  return null
}

// Characters that may each start a new line (CJK ideographs, kana, CJK/fullwidth
// punctuation, emoji). Everything else accumulates into a word (Latin etc.).
const BREAKABLE_CHAR =
  /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]|[\u{1f000}-\u{1faff}]|[\u{20000}-\u{2fa1f}]/u

// Japanese line-start prohibition: closing punctuation, prolonged sound mark and
// small kana stay attached to the preceding character.
const NO_LINE_START = new Set(
  Array.from('、。，．・：；？！）］｝」』】〕〉》”’)]}ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ')
)

// Line-end prohibition: opening punctuation stays attached to the next character.
const NO_LINE_END = new Set(Array.from('（［｛「『【〔〈《“‘([{'))

interface Token {
  spaceBefore: boolean
  text: string
}

const isClosingRun = (text: string): boolean => {
  const chars = Array.from(text)

  return chars.length > 0 && chars.every((ch) => NO_LINE_START.has(ch))
}

function tokenize(text: string): Token[] {
  const units: Token[] = []
  let i = 0
  let pendingSpace = false

  while (i < text.length) {
    const code = text.codePointAt(i)!
    const ch = String.fromCodePoint(code)

    if (/\s/.test(ch)) {
      pendingSpace = true
      i += ch.length

      continue
    }

    if (BREAKABLE_CHAR.test(ch)) {
      units.push({ spaceBefore: pendingSpace, text: ch })
      pendingSpace = false
      i += ch.length

      continue
    }

    let word = ''

    while (i < text.length) {
      const nextCode = text.codePointAt(i)!
      const next = String.fromCodePoint(nextCode)

      if (/\s/.test(next) || BREAKABLE_CHAR.test(next)) {
        break
      }

      word += next
      i += next.length
    }

    units.push({ spaceBefore: pendingSpace, text: word })
    pendingSpace = false
  }

  // Glue punctuation so lines never start with closing punctuation / small kana
  // and never end with opening punctuation.
  const tokens: Token[] = []
  let opening = ''
  let openingSpace = false

  for (let idx = 0; idx < units.length; idx += 1) {
    const unit = units[idx]!
    let text = unit.text
    let spaceBefore = unit.spaceBefore

    if (opening) {
      text = opening + text
      spaceBefore = openingSpace
      opening = ''
    }

    if (Array.from(text).length === 1 && NO_LINE_END.has(text) && idx + 1 < units.length) {
      opening = text
      openingSpace = spaceBefore

      continue
    }

    if (isClosingRun(text) && tokens.length) {
      tokens[tokens.length - 1]!.text += text

      continue
    }

    tokens.push({ spaceBefore, text })
  }

  if (opening) {
    tokens.push({ spaceBefore: openingSpace, text: opening })
  }

  return tokens
}

// Split a single token that cannot fit on a line by itself into code-point chunks.
function splitToWidth(measure: (text: string) => number, text: string, maxW: number): string[] {
  const chars = Array.from(text)
  const out: string[] = []
  let current = ''

  for (const ch of chars) {
    const next = current + ch
    const last = current ? Array.from(current).at(-1)! : ''
    // Keep kinsoku glue even when a single token overflows: never break before
    // closing punctuation / small kana, never break right after opening punctuation.
    const glued = NO_LINE_START.has(ch) || (last !== '' && NO_LINE_END.has(last))

    if (current && measure(next) > maxW && !glued) {
      out.push(current)
      current = ch
    } else {
      current = next
    }
  }

  if (current) {
    out.push(current)
  }

  return out
}

// Greedy wrap for the tooltip title so long memory lines don't blow out.
// Breaks at spaces and between CJK characters; Latin words stay whole unless a
// single word is wider than maxW (then it is split by code point).
export function wrapText(measure: (text: string) => number, text: string, maxW: number): string[] {
  const tokens = tokenize(typeof text === 'string' ? text : '')

  if (!tokens.length) {
    return []
  }

  if (!(maxW > 0)) {
    return tokens.map((token) => token.text)
  }

  const lines: string[] = []
  let line = ''

  const startToken = (token: Token) => {
    if (measure(token.text) <= maxW) {
      line = token.text

      return
    }

    const pieces = splitToWidth(measure, token.text, maxW)

    for (let i = 0; i < pieces.length - 1; i += 1) {
      lines.push(pieces[i]!)
    }

    line = pieces.at(-1) ?? ''
  }

  for (const token of tokens) {
    if (!line) {
      startToken(token)

      continue
    }

    const separator = token.spaceBefore ? ' ' : ''
    const candidate = `${line}${separator}${token.text}`

    if (measure(candidate) <= maxW) {
      line = candidate

      continue
    }

    lines.push(line)
    line = ''
    startToken(token)
  }

  if (line) {
    lines.push(line)
  }

  return lines
}

// Trim to fit maxW, appending an ellipsis (keeps floating labels compact so they
// don't span the overlay). Code-point safe for Japanese/emoji.
export function ellipsize(measure: (text: string) => number, text: string, maxW: number): string {
  if (measure(text) <= maxW) {
    return text
  }

  let chars = Array.from(text)

  while (chars.length > 1 && measure(`${chars.join('')}…`) > maxW) {
    chars = chars.slice(0, -1)
  }

  return `${chars.join('').trimEnd()}…`
}
