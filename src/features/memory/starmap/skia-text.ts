// Skia text helpers for the ported Star map renderer.
//
// Skia's `matchFont`/`drawText` path does no font fallback, so Japanese labels
// can render as tofu on Android. Labels here go through the Paragraph API,
// whose native font collection uses Skia's system font manager with fallback
// enabled (see react-native-skia JsiSkParagraphBuilder). The centre scramble
// glyphs use a single system typeface resolved once, with a glyph check so
// characters the face lacks are skipped instead of drawn as tofu.
import {
  FontSlant, FontWeight, FontWidth, Skia,
  type SkCanvas, type SkColor, type SkFont, type SkTypeface,
} from '@shopify/react-native-skia'

export type TextWeight = '400' | '500' | '600' | '700'

const WEIGHT: Record<TextWeight, FontWeight> = {
  '400': FontWeight.Normal,
  '500': FontWeight.Medium,
  '600': FontWeight.SemiBold,
  '700': FontWeight.Bold,
}

const WHITE: SkColor = Float32Array.of(1, 1, 1, 1)

export interface TextOpts {
  size: number
  weight?: TextWeight
  mono?: boolean
  color?: SkColor
}

function buildParagraph(text: string, { size, weight = '400', mono = false, color = WHITE }: TextOpts) {
  const textStyle = {
    color,
    fontFamilies: [mono ? 'monospace' : 'sans-serif'],
    fontSize: size,
    fontStyle: { weight: WEIGHT[weight], width: FontWidth.Normal, slant: FontSlant.Upright },
    locale: 'ja',
  }
  const builder = Skia.ParagraphBuilder.Make({ maxLines: 1, textStyle })
  builder.pushStyle(textStyle)
  builder.addText(text)
  return builder.build()
}

const widthCache = new Map<string, number>()

/** Advance width of a single line, via the Paragraph layout (Japanese-aware). */
export function measureText(text: string, opts: TextOpts): number {
  if (!text) return 0
  const key = `${opts.mono ? 'm' : 's'}|${opts.weight ?? '400'}|${opts.size}|${text}`
  const hit = widthCache.get(key)
  if (hit !== undefined) return hit
  const paragraph = buildParagraph(text, { ...opts, color: WHITE })
  paragraph.layout(1_000_000)
  const width = paragraph.getLongestLine()
  if (widthCache.size > 4000) widthCache.clear()
  widthCache.set(key, width)
  return width
}

export type TextAlign = 'left' | 'center' | 'right'
export type TextBaseline = 'alphabetic' | 'middle'

export interface DrawTextOpts extends TextOpts {
  align?: TextAlign
  baseline?: TextBaseline
}

/**
 * Draw one line of text. `alphabetic` puts the alphabetic baseline at `y`
 * (canvas-2D `fillText`), `middle` vertically centres the line on `y`.
 */
export function drawText(canvas: SkCanvas, text: string, x: number, y: number, opts: DrawTextOpts): void {
  if (!text) return
  const paragraph = buildParagraph(text, opts)
  paragraph.layout(1_000_000)
  const width = paragraph.getLongestLine()
  const align = opts.align ?? 'left'
  const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x
  const metrics = paragraph.getLineMetrics()[0]
  let top: number
  if ((opts.baseline ?? 'alphabetic') === 'middle') {
    // SkParagraph's ascent/descent are positive distances above/below the
    // baseline, and getHeight() is the line box, so centring the box on y is
    // y - height/2. (Subtracting (ascent+descent)/2 from the baseline would
    // push the text up by another ascent.)
    top = y - paragraph.getHeight() / 2
  } else {
    top = y - (metrics?.baseline ?? 0)
  }
  paragraph.paint(canvas, left, top)
}

// ---------------------------------------------------------------- scramble font

let typefaceResolved = false
let typefaceLoading = false
let japaneseTypeface: SkTypeface | null = null
let typefaceEpoch = 0
const typefaceListeners = new Set<() => void>()
const scrambleFonts = new Map<string, SkFont>()

function notifyTypeface() {
  typefaceEpoch += 1
  scrambleFonts.clear()
  for (const listener of typefaceListeners) listener()
  typefaceListeners.clear()
}

function hasKana(face: SkTypeface): boolean {
  try {
    const font = Skia.Font(face, 12)
    return !!font.getGlyphIDs('あ')[0]
  } catch {
    return false
  }
}

function scanNamedFamilies(): SkTypeface | null {
  try {
    const mgr = Skia.FontMgr.System()
    const names: string[] = []
    for (let i = 0; i < mgr.countFamilies(); i += 1) {
      try {
        names.push(mgr.getFamilyName(i))
      } catch {
        // skip a family the platform can't name
      }
    }
    const preferred = /noto sans cjk jp|noto sans jp|noto sans cjk|droid sans japanese|hiragino|gothic/i
    const ordered = [...names.filter((n) => preferred.test(n)), ...names.filter((n) => !preferred.test(n))]
    const style = { weight: FontWeight.Normal, width: FontWidth.Normal, slant: FontSlant.Upright }
    for (const name of ordered) {
      try {
        const face = mgr.matchFamilyStyle(name, style)
        if (face && hasKana(face)) return face
      } catch {
        // try the next family
      }
    }
  } catch {
    // fall through to file loading
  }
  return null
}

// Android's CJK faces live in unnamed fallback families (fonts.xml), so the
// named-family scan misses them; load the system TTC directly when possible.
// Paragraph labels don't need this (they use SkParagraph's fallback collection).
const SYSTEM_FONT_URIS = [
  'file:///system/fonts/NotoSansCJK-Regular.ttc',
  'file:///system/fonts/NotoSansCJKJP-Regular.otf',
  'file:///system/fonts/NotoSansJP-Regular.otf',
]

function startFileScan() {
  typefaceLoading = true
  void (async () => {
    for (const uri of SYSTEM_FONT_URIS) {
      try {
        const data = await Skia.Data.fromURI(uri)
        const face = Skia.Typeface.MakeFreeTypeFaceFromData(data)
        if (face && hasKana(face)) {
          japaneseTypeface = face
          break
        }
      } catch {
        // try the next candidate file
      }
    }
    typefaceResolved = true
    typefaceLoading = false
    notifyTypeface()
  })()
}

/**
 * Ask the scramble field's font resolver to run; `onReady` fires once a
 * Japanese face is available (so the caller can repaint). Safe to call often.
 */
export function ensureScrambleTypeface(onReady?: () => void): void {
  if (typefaceResolved) {
    onReady?.()
    return
  }
  if (!typefaceLoading) {
    const named = scanNamedFamilies()
    if (named) {
      japaneseTypeface = named
      typefaceResolved = true
      notifyTypeface()
      onReady?.()
      return
    }
    startFileScan()
  }
  if (onReady) typefaceListeners.add(onReady)
}

/** Bumps when a newly loaded system face replaces the default scramble font. */
export function scrambleTypefaceEpoch(): number {
  return typefaceEpoch
}

/** A system font for the scramble field, preferring a face that has kana. */
export function getScrambleFont(size: number): SkFont {
  const key = `${Math.round(size * 10)}|${typefaceEpoch}`
  let font = scrambleFonts.get(key)
  if (!font) {
    const face = japaneseTypeface
    if (face) {
      font = Skia.Font(face, size)
    } else {
      // Skia.Font(undefined, size) throws in the native binding (expects a
      // Typeface or no args), so build the default font then set its size.
      font = Skia.Font()
      font.setSize(size)
    }
    scrambleFonts.set(key, font)
  }
  return font
}

/** Keep only characters the font actually maps to a glyph (no tofu). */
export function renderableChars(font: SkFont, pool: string): string[] {
  const out: string[] = []
  for (const ch of Array.from(pool)) {
    try {
      if (font.getGlyphIDs(ch)[0]) out.push(ch)
    } catch {
      // drop unmappable glyph
    }
  }
  return out.length ? out : Array.from(pool).filter((ch) => ch.charCodeAt(0) < 128)
}
