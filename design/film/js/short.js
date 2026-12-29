// 30秒版の台本。左が動画の時刻、まんなかが場面の時刻、右がその瞬間の速さ（1 = 等倍）。
// あいだは滑らかにつなぐ。72秒版の場面を、見せたいところは等倍で、つなぎは早回しで通りぬける。
const TAKES = !SHORT ? [] : [
  // 夜の部屋。目がひらき、日が暮れて、画面をやぶるまで
  [[0, .47, 1], [.78, 1.25, 1], [1.65, 3.1, 1.3], [2.1, 3.7, 1.5], [2.65, 6.65, 1], [4.95, 8.95, 1]],
  // 青と珊瑚が2人になり、みんなが集まって、端末に収まる。カードを食べて、上へ抜ける
  [[4.95, 11.95, 1], [9.2, 16.2, 1], [9.2, 18.95, 1], [10.4, 20.15, 1], [10.9, 22.15, 1], [13.75, 25, 1]],
  // 朝の空は、体の色のつづき。月が一周して、目の奥へ
  [[13.75, 44, 1], [17.5, 47.75, 1]],
  // 目の墨が一滴に集まって、線になる。集まって H になり、アイコンに収まる
  [[17.5, 55.75, 1], [19.75, 58, 1], [19.95, 58.95, 1], [21, 60, 1, 4 / 3], [25.5, 66, 4 / 3, 1], [30, 70.5, 1]],
];
if (SHORT) for (const id of ['row', 'memory']) SCENES.splice(SCENES.findIndex((s) => s.id === id), 1); // この2つは出てこない
const SHOTS = TAKES.flatMap((K, take) => K.slice(1).map(([o1, f1, v1], i) => { const [o0, f0, a, b] = K[i]; return { take, o0, o1, f0, f1, v0: b ?? a, v1 }; }).map((s, i, L) => ({ ...s, first: !i, jump: i > 0 && L[i - 1].o1 === L[i - 1].o0 }))).filter((s) => s.o1 > s.o0);
/** 動画の時刻 → 場面の時刻 */
const shotAt = (o) => SHOTS.find((s) => o >= s.o0 - 1e-6 && o < s.o1 - 1e-6) || SHOTS.at(-1);
const filmAt = (o, s = shotAt(o)) => { const L = s.o1 - s.o0, u = (o - s.o0) / L, a = u * u * (3 - 2 * u), b = u * (1 - u) ** 2, c = -u * u * (1 - u); return s.f0 + (s.f1 - s.f0) * a + L * (s.v0 * b + s.v1 * c); };
/** 場面の合図を、動画の時刻に直す。通らない場面の合図は捨てる。v はその瞬間の速さ */
const cuesOut = () => !SHORT ? CUES : CUES.flatMap((c) => { const s = SHOTS.find((s) => c.t >= s.f0 - 1e-6 && c.t < s.f1 - 1e-6) || SHOTS.find((s) => Math.abs(c.t - s.f1) < 1e-6); if (!s) return []; let a = s.o0, b = s.o1; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (filmAt(m, s) < c.t) a = m; else b = m; } return [{ ...c, t: +a.toFixed(4), f: c.t, v: +((filmAt(Math.min(a + .001, s.o1), s) - filmAt(Math.max(a - .001, s.o0), s)) / (Math.min(a + .001, s.o1) - Math.max(a - .001, s.o0))).toFixed(2) }]; });
