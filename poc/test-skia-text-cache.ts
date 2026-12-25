// bun poc/test-skia-text-cache.ts — bounded drawText paragraph cache, alpha quantization and JSI-safe dispose.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

let makes = 0;
let builds = 0;
let layouts = 0;
let paints = 0;
const paragraphs: any[] = [];

const makeParagraphBuilder = () => ({
  text: '',
  style: null as any,
  pushStyle(style: any) { this.style = style; return this; },
  addText(text: string) { this.text += text; return this; },
  build() {
    builds++;
    const paragraph = {
      text: this.text,
      style: this.style,
      paint: (_canvas: unknown, _x: number, _y: number) => { paints++; },
      layout: (_width: number) => { layouts++; },
      getLongestLine: () => this.text.length * (this.style?.fontSize ?? 12),
      getHeight: () => (this.style?.fontSize ?? 12) + 2,
      getLineMetrics: () => [{ baseline: (this.style?.fontSize ?? 12) }],
      // Skia 2.14.0 JSI has no dispose(); the helper must guard every call.
    };
    paragraphs.push(paragraph);
    return paragraph;
  },
});

mock.module('@shopify/react-native-skia', () => ({
  FontSlant: { Upright: 0 },
  FontWeight: { Normal: 400, Medium: 500, SemiBold: 600, Bold: 700 },
  FontWidth: { Normal: 100 },
  Skia: {
    ParagraphBuilder: {
      Make: (_style: any) => { makes++; return makeParagraphBuilder(); },
    },
  },
}));

const {
  PARAGRAPH_CACHE_LIMIT, clearParagraphCache, drawText, measureText, textParagraphCacheSize,
} = await import('../src/features/memory/starmap/skia-text');
type DrawTextOpts = import('../src/features/memory/starmap/skia-text').DrawTextOpts;

const canvas = {} as any;
const color = (r: number, g: number, b: number, a: number) => Float32Array.of(r, g, b, a);
const reset = () => {
  clearParagraphCache();
  makes = builds = layouts = paints = 0;
  paragraphs.length = 0;
};

// MoonRing's 8 hour numbers + "現在" do zero Make/layout work after the first frame.
{
  reset();
  const ink = color(56 / 255, 58 / 255, 66 / 255, 0.86);
  const white = color(1, 1, 1, 1);
  const drawFrame = () => {
    for (let h = 0; h < 24; h += 3) {
      drawText(canvas, String(h), 0, 0, { size: 13, weight: '700', color: ink, align: 'center', baseline: 'middle' });
    }
    drawText(canvas, '現在', 0, 0, { size: 13, weight: '700', color: white, align: 'center', baseline: 'middle' });
  };
  drawFrame();
  assert.equal(makes, 9);
  assert.equal(builds, 9);
  assert.equal(layouts, 9);
  assert.equal(paints, 9);
  assert.ok(Math.abs(paragraphs[0].style.color[3] - 0.86) < 1e-6, 'fixed colours stay exact');
  assert.equal(textParagraphCacheSize(), 9);
  for (let f = 0; f < 6; f++) drawFrame();
  assert.equal(makes, 9, 'no ParagraphBuilder.Make after warm-up');
  assert.equal(builds, 9, 'no Paragraph.build after warm-up');
  assert.equal(layouts, 9, 'no Paragraph.layout after warm-up');
  assert.equal(paints, 63, 'cached paragraphs still paint every frame');
}

// Continuous alpha (Star map depth dimming) snaps to 0.05 steps, so nearby frames share entries.
{
  reset();
  const opts = (a: number): DrawTextOpts => ({
    size: 12, weight: '700', dynamicAlpha: true, color: color(220 / 255, 223 / 255, 228 / 255, a),
    align: 'center', baseline: 'middle',
  });
  drawText(canvas, '星', 10, 10, opts(0.401));
  drawText(canvas, '星', 10, 10, opts(0.412));
  drawText(canvas, '星', 10, 10, opts(0.422));
  assert.equal(builds, 1, '0.401/0.412/0.422 all quantize to 0.40');
  assert.equal(layouts, 1);
  drawText(canvas, '星', 10, 10, opts(0.43));
  assert.equal(builds, 2, '0.43 quantizes to 0.45');
  assert.ok(Math.abs(paragraphs[0].style.color[3] - 0.4) < 1e-6);
  assert.ok(Math.abs(paragraphs[1].style.color[3] - 0.45) < 1e-6);
  for (let i = 0; i < 20; i++) {
    drawText(canvas, '星', 10, 10, opts(0.4 + (i % 10) / 1000));
  }
  assert.ok(builds <= 2, `nearby continuous alphas stay cached (builds=${builds})`);
}

// The cache has a hard upper bound and evicts oldest entries (and refreshes LRU hits).
{
  reset();
  const opts: DrawTextOpts = { size: 12, weight: '400', color: color(1, 1, 1, 1) };
  for (let i = 0; i < PARAGRAPH_CACHE_LIMIT; i++) drawText(canvas, `label-${i}`, 0, 0, opts);
  assert.equal(textParagraphCacheSize(), PARAGRAPH_CACHE_LIMIT);
  assert.equal(builds, PARAGRAPH_CACHE_LIMIT);
  // Touch the oldest entry so it is no longer evicted first.
  drawText(canvas, 'label-0', 0, 0, opts);
  assert.equal(builds, PARAGRAPH_CACHE_LIMIT, 'LRU hit does not rebuild');
  drawText(canvas, 'overflow', 0, 0, opts);
  assert.equal(textParagraphCacheSize(), PARAGRAPH_CACHE_LIMIT);
  assert.equal(builds, PARAGRAPH_CACHE_LIMIT + 1);
  drawText(canvas, 'label-0', 0, 0, opts);
  assert.equal(builds, PARAGRAPH_CACHE_LIMIT + 1, 'recently touched entry survived');
  drawText(canvas, 'label-1', 0, 0, opts);
  assert.equal(builds, PARAGRAPH_CACHE_LIMIT + 2, 'oldest untouched entry was evicted');
}

// measureText keeps its own width cache and missing dispose() is tolerated.
{
  reset();
  const opts: DrawTextOpts = { size: 12, weight: '700', color: color(1, 1, 1, 1) };
  assert.equal(measureText('abc', opts), 36);
  assert.equal(measureText('abc', opts), 36);
  assert.equal(makes, 1);
  assert.equal(builds, 1);
  assert.equal(layouts, 1);
  clearParagraphCache();
  clearParagraphCache();
  assert.equal(textParagraphCacheSize(), 0);
}

console.log('skia-text: paragraph cache bound, LRU, 0.05 alpha steps, zero Make/layout and dispose guards passed');
