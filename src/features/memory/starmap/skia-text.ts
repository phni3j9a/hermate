// Skia text helpers for the ported Star map renderer.
//
// Skia's `matchFont`/`drawText` path does no font fallback, so Japanese labels
// can render as tofu on Android. Labels here go through the Paragraph API,
// whose native font collection uses Skia's system font manager with fallback
// enabled (see react-native-skia JsiSkParagraphBuilder).
import {
  FontSlant, FontWeight, FontWidth, Skia,
  type SkCanvas, type SkColor, type SkParagraph,
} from '@shopify/react-native-skia'

export type TextWeight = '400' | '500' | '600' | '700'

const WEIGHT: Record<TextWeight, FontWeight> = {
  '400': FontWeight.Normal,
  '500': FontWeight.Medium,
  '600': FontWeight.SemiBold,
  '700': FontWeight.Bold,
}

const WHITE: SkColor = Float32Array.of(1, 1, 1, 1)
/** Continuous label alpha (e.g. Star map depth dimming) is snapped to 0.05 steps. */
const ALPHA_STEPS = 20
/** Upper bound for laid-out SkParagraphs kept for drawText. */
export const PARAGRAPH_CACHE_LIMIT = 256

export interface TextOpts {
  size: number
  weight?: TextWeight
  mono?: boolean
  color?: SkColor
}

function safeDispose(obj: { dispose?: () => void } | null | undefined): void {
  if (typeof obj?.dispose === 'function') obj.dispose()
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
  const paragraph = builder.build()
  safeDispose(builder)
  return paragraph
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
  safeDispose(paragraph)
  if (widthCache.size > 4000) widthCache.clear()
  widthCache.set(key, width)
  return width
}

interface LaidOutParagraph {
  paragraph: SkParagraph
  width: number
  height: number
  baseline: number
}

const paragraphCache = new Map<string, LaidOutParagraph>()

function laidOutParagraph(text: string, opts: DrawTextOpts): LaidOutParagraph {
  const color = opts.color ?? WHITE
  const alpha = opts.dynamicAlpha ? Math.round(color[3] * ALPHA_STEPS) / ALPHA_STEPS : color[3]
  const weight = opts.weight ?? '400'
  const key = `${opts.mono ? 'm' : 's'}|${weight}|${opts.size}|${color[0]},${color[1]},${color[2]},${alpha}|${text.length}:${text}`
  const hit = paragraphCache.get(key)
  if (hit) {
    // Refresh LRU order.
    paragraphCache.delete(key)
    paragraphCache.set(key, hit)
    return hit
  }
  const quantizedColor = Float32Array.of(color[0], color[1], color[2], alpha)
  const paragraph = buildParagraph(text, { ...opts, weight, color: quantizedColor })
  paragraph.layout(1_000_000)
  const entry: LaidOutParagraph = {
    paragraph,
    width: paragraph.getLongestLine(),
    height: paragraph.getHeight(),
    baseline: paragraph.getLineMetrics()[0]?.baseline ?? 0,
  }
  if (paragraphCache.size >= PARAGRAPH_CACHE_LIMIT) {
    const oldest = paragraphCache.keys().next().value
    if (oldest !== undefined) {
      const evicted = paragraphCache.get(oldest)
      paragraphCache.delete(oldest)
      safeDispose(evicted?.paragraph)
    }
  }
  paragraphCache.set(key, entry)
  return entry
}

/** Number of laid-out paragraphs currently cached (bounded by PARAGRAPH_CACHE_LIMIT). */
export function textParagraphCacheSize(): number {
  return paragraphCache.size
}

/** Drop all cached paragraphs; call when tearing down text resources. */
export function clearParagraphCache(): void {
  for (const entry of paragraphCache.values()) safeDispose(entry.paragraph)
  paragraphCache.clear()
}

export type TextAlign = 'left' | 'center' | 'right'
export type TextBaseline = 'alphabetic' | 'middle'

export interface DrawTextOpts extends TextOpts {
  align?: TextAlign
  baseline?: TextBaseline
  dynamicAlpha?: boolean
}

/**
 * Draw one line of text. `alphabetic` puts the alphabetic baseline at `y`
 * (canvas-2D `fillText`), `middle` vertically centres the line on `y`.
 */
export function drawText(canvas: SkCanvas, text: string, x: number, y: number, opts: DrawTextOpts): void {
  if (!text) return
  const { paragraph, width, height, baseline } = laidOutParagraph(text, opts)
  const align = opts.align ?? 'left'
  const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x
  let top: number
  if ((opts.baseline ?? 'alphabetic') === 'middle') {
    // SkParagraph's ascent/descent are positive distances above/below the
    // baseline, and getHeight() is the line box, so centring the box on y is
    // y - height/2. (Subtracting (ascent+descent)/2 from the baseline would
    // push the text up by another ascent.)
    top = y - height / 2
  } else {
    top = y - baseline
  }
  paragraph.paint(canvas, left, top)
}
