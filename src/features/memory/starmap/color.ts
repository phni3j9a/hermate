// Ported from hermes-agent/apps/desktop/src/app/starmap/color.ts
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// RN adaptation: the desktop resolved CSS variables through a 1x1 canvas
// (getComputedStyle + getImageData). Here the palette is a pure function of
// hermate's theme tokens: pass { primary: theme.blue, background: theme.bg,
// foreground: theme.fg } and theme.dark. The colour derivation math (mixes,
// luminance, HSL complementary ink, MODE_DEFAULTS) is unchanged.
import { BLACK, MODE_DEFAULTS } from './constants'
import { clamp } from './geometry'
import type { Palette, Rgb } from './types'

export interface StarmapThemeColors {
  background: string
  foreground: string
  primary: string
}

/** Parse a hex / rgb() theme token into sRGB bytes; unknown values use the desktop probe fallback. */
export function resolveRgb(color: string): Rgb {
  const value = typeof color === 'string' ? color.trim().toLowerCase() : ''
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)

  if (hex) {
    const h = hex[1]!

    if (h.length === 3 || h.length === 4) {
      return {
        b: parseInt(h[2]! + h[2]!, 16),
        g: parseInt(h[1]! + h[1]!, 16),
        r: parseInt(h[0]! + h[0]!, 16)
      }
    }

    if (h.length === 6 || h.length === 8) {
      return {
        b: parseInt(h.slice(4, 6), 16),
        g: parseInt(h.slice(2, 4), 16),
        r: parseInt(h.slice(0, 2), 16)
      }
    }
  }

  const rgb = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)/.exec(value)

  if (rgb) {
    return {
      b: clamp(Math.round(Number(rgb[3])), 0, 255),
      g: clamp(Math.round(Number(rgb[2])), 0, 255),
      r: clamp(Math.round(Number(rgb[1])), 0, 255)
    }
  }

  return { b: 184, g: 163, r: 148 }
}

export function rgba(c: Rgb, a: number): string {
  return `rgba(${c.r},${c.g},${c.b},${a})`
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const p = clamp(t, 0, 1)

  return {
    b: Math.round(a.b + (b.b - a.b) * p),
    g: Math.round(a.g + (b.g - a.g) * p),
    r: Math.round(a.r + (b.r - a.r) * p)
  }
}

export function darken(c: Rgb, amount: number): Rgb {
  return mixRgb(c, BLACK, amount)
}

export function luminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.114 * b) / 255
}

function rgbToHsl(c: Rgb): [number, number, number] {
  const r = c.r / 255
  const g = c.g / 255
  const b = c.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0

  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    h = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60
  }

  return [h, s, l]
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hue = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = l - c / 2

  const [r, g, b] =
    hue < 60
      ? [c, x, 0]
      : hue < 120
        ? [x, c, 0]
        : hue < 180
          ? [0, c, x]
          : hue < 240
            ? [0, x, c]
            : hue < 300
              ? [x, 0, c]
              : [c, 0, x]

  return { b: Math.round((b + m) * 255), g: Math.round((g + m) * 255), r: Math.round((r + m) * 255) }
}

// Complementary ink: rotate the source hue (the theme primary) and keep it vivid
// so memories read as a distinct color from skills, in any theme.
function complementaryInk(c: Rgb): Rgb {
  const [h, s, l] = rgbToHsl(c)

  return hslToRgb(h + 165, Math.max(s, 0.5), clamp(l, 0.5, 0.7))
}

// Memory ink: the complementary hue muted toward the overlay background so it
// reads as a distinct-but-quiet color (fake alpha), not a loud full-sat pop.
export function memoryInkFor(primary: Rgb, bg: Rgb): Rgb {
  return mixRgb(complementaryInk(primary), bg, 0.45)
}

// Resolve the theme-derived palette once per theme change — pure in hermate so
// it stays out of the per-frame path. Node groups borrow restrained tint from
// the theme; structure stays foreground ink.
export function computePalette(colors: StarmapThemeColors, darkTheme?: boolean): Palette {
  const fg = resolveRgb(colors.foreground)
  const isDark = typeof darkTheme === 'boolean' ? darkTheme : luminance(fg.r, fg.g, fg.b) > 0.55
  const base: Rgb = isDark ? { b: 255, g: 255, r: 255 } : { b: 0, g: 0, r: 0 }
  const primary = resolveRgb(colors.primary || colors.foreground)
  const bg = resolveRgb(colors.background || (isDark ? '#000' : '#fff'))

  return {
    // Band tint derives from the theme primary so rings read consistently in
    // both modes (foreground ink would go white on dark / black on light).
    bandInk: mixRgb(primary, base, isDark ? 0.3 : 0),
    base,
    bg,
    c: MODE_DEFAULTS[isDark ? 'dark' : 'light'],
    chipBg: isDark ? 'rgba(0,0,0,0.72)' : 'rgba(255,255,255,0.85)',
    darkTheme: isDark,
    inkInv: isDark ? 'rgba(0,0,0,1)' : 'rgba(255,255,255,1)',
    memoryInk: memoryInkFor(primary, bg),
    primary,
    skillInk: mixRgb(primary, base, isDark ? 0.12 : 0.18)
  }
}
