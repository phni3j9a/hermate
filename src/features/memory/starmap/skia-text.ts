// Skia text helpers for the ported Star map renderer.
//
// Skia's `matchFont`/`drawText` path does no font fallback, so Japanese labels
// can render as tofu on Android. Labels here go through the Paragraph API,
// whose native font collection uses Skia's system font manager with fallback
// enabled (see react-native-skia JsiSkParagraphBuilder).
import {
  FontSlant, FontWeight, FontWidth, Skia,
  type SkCanvas, type SkColor,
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
  let top: number
  if ((opts.baseline ?? 'alphabetic') === 'middle') {
    // SkParagraph's ascent/descent are positive distances above/below the
    // baseline, and getHeight() is the line box, so centring the box on y is
    // y - height/2. (Subtracting (ascent+descent)/2 from the baseline would
    // push the text up by another ascent.)
    top = y - paragraph.getHeight() / 2
  } else {
    top = y - (paragraph.getLineMetrics()[0]?.baseline ?? 0)
  }
  paragraph.paint(canvas, left, top)
  safeDispose(paragraph)
}
