"""紹介動画の音。曲も効果音もここで作る（素材の音源は使わない。楽器の音色だけ FluidR3 GM = MIT License を借りる）。

  python3 score.py cues.json out.wav        72秒版
  python3 score.py cues30.json out.wav 30   30秒版（曲も別に書いてある）

曲は 120 BPM、ニ長調。1拍 = 0.5 秒 = 30 フレームで、場面の変わり目はすべて拍の頭にある。
効果音は、映像が書き出した合図（cues.json）の時刻どおりに置くので、動きを直しても音がずれない。
"""
import json, sys, subprocess, tempfile, os
import numpy as np
from scipy import signal
import mido
from scipy.io import wavfile

SHORT = '30' in sys.argv[3:]; SR = 48000; LEN = 30.0 if SHORT else 72.0; N = int(SR * LEN); rng = np.random.default_rng(20)
SF = os.environ.get('SF2', '/usr/share/sounds/sf2/FluidR3_GM.sf2')
CUES = json.load(open(sys.argv[1])); OUT = sys.argv[2]
B = .5  # 1拍
NOTE = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
def m(s):  # 'F#4' → 66
    n = NOTE[s[0]]; i = 1
    if s[1] in '#b': n += 1 if s[1] == '#' else -1; i = 2
    return n + 12 * (int(s[i:]) + 1)
hz = lambda n: 440 * 2 ** ((n - 69) / 12)

# ---------- 楽器（サンプル） ----------
class Part:
    """1つの楽器。音符を並べて、まとめて鳴らす"""
    def __init__(self, prog, bank_drum=False): self.prog, self.drum, self.ev = prog, bank_drum, []
    def n(self, t, note, d=.25, v=80, hum=.004):
        note = m(note) if isinstance(note, str) else int(note); t = max(0, t + rng.normal(0, hum) if hum else t)
        self.ev += [(t, 1, note, int(np.clip(v + rng.normal(0, 3), 1, 127))), (t + d, 0, note, 0)]
    def render(self):
        mid = mido.MidiFile(ticks_per_beat=960); tr = mido.MidiTrack(); mid.tracks.append(tr); ch = 9 if self.drum else 0; tr.append(mido.MetaMessage('set_tempo', tempo=500000)); tr.append(mido.Message('program_change', channel=ch, program=self.prog)); last = 0
        for t, on, note, v in sorted(self.ev, key=lambda e: (e[0], e[1])):
            k = int(round(t * 1920)); tr.append(mido.Message('note_on' if on else 'note_off', channel=ch, note=note, velocity=v, time=max(0, k - last))); last = max(last, k)
        with tempfile.TemporaryDirectory() as d:
            mid.save(f'{d}/a.mid'); subprocess.run(['fluidsynth', '-ni', '-R', '0', '-C', '0', '-g', '.5', '-r', str(SR), '-O', 's16', '-F', f'{d}/a.wav', SF, f'{d}/a.mid'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); _, a = wavfile.read(f'{d}/a.wav')
        a = a.astype(np.float64) / 32768; r = np.zeros((N, 2)); k = min(N, len(a)); r[:k] = a[:k]; return r

# ---------- 合成の道具 ----------
def tt(d): return np.arange(int(d * SR)) / SR
def env(d, a=.004, r=None, c=5.0): t = tt(d); return np.minimum(1, t / a) * np.exp(-c * t / d) * np.minimum(1, (d - t) / .008)
def sweep(f0, f1, d, c=3.0): t = tt(d); f = f1 + (f0 - f1) * np.exp(-c * t / d); return np.sin(2 * np.pi * np.cumsum(f) / SR)
def noise(d): return rng.normal(0, 1, int(d * SR)) * .35
def bp(x, lo, hi, o=2): return signal.sosfilt(signal.butter(o, [lo / (SR / 2), min(.98, hi / (SR / 2))], 'band', output='sos'), x)
def lp(x, f, o=2): return signal.sosfilt(signal.butter(o, f / (SR / 2), 'low', output='sos'), x, axis=0)
def hp(x, f, o=2): return signal.sosfilt(signal.butter(o, f / (SR / 2), 'high', output='sos'), x, axis=0)
def moving(x, f0, f1, q=1.2, shape=None):
    """通り道が動くフィルター。風や、すれ違う音に使う"""
    n, h = len(x), 1024; out = np.zeros(n + h); w = np.hanning(h * 2)
    for i in range(0, n, h):
        u = i / n; u = shape(u) if shape else u; f = f0 * (f1 / f0) ** u; seg = x[max(0, i - h):i + h]; seg = np.pad(seg, (h * 2 - len(seg), 0) if i < h else (0, h * 2 - len(seg)))
        b, a = signal.iirpeak(min(f, SR * .45), q, SR); y = signal.lfilter(b, a, seg) * w; s = i - h; k0 = max(0, -s); e = min(len(out), s + h * 2); out[max(0, s):e] += y[k0:k0 + e - max(0, s)]
    return out[:n]
BUS = {k: np.zeros((N, 2)) for k in ('sfx', 'drum', 'low')}; WET = np.zeros((N, 2))
def put(x, t, g=1.0, pan=0.0, bus='sfx', wet=.12):
    i = int(round(t * SR)); x = np.asarray(x); k0 = max(0, -i); i = max(0, i); x = x[k0:]; k = min(len(x), N - i)
    if k <= 0: return
    a = (pan + 1) * np.pi / 4; st = x[:k, None] * np.array([np.cos(a), np.sin(a)]) * 1.2 * g if x.ndim == 1 else x[:k] * g; BUS[bus][i:i + k] += st; WET[i:i + k] += st * wet

# ---------- 打楽器 ----------
def kick(v=1.): d = .34; return (sweep(150, 46, d, 9) * env(d, .001, c=5) + bp(noise(d), 1800, 6000) * env(d, .001, c=60) * .5) * v
def boom(v=1., d=1.6): return (sweep(110, 34, d, 7) * env(d, .002, c=4) + lp(noise(d), 300) * env(d, .002, c=9) * 1.2) * v
def snap(v=1.): d = .16; x = noise(d); return (bp(x, 1400, 2600, 3) * env(d, .001, c=9) * 2.2 + bp(x, 3000, 9000) * env(d, .001, c=16) * .6) * v
def clap(v=1.):
    d = .22; x = np.zeros(int(d * SR)); y = bp(noise(d), 900, 4200)
    for o, g in ((0, .6), (.011, .7), (.023, 1.)): k = int(o * SR); e = np.exp(-tt(d) * (22 if o > .02 else 120)); x[k:] += (y * e * g)[:len(x) - k]
    return x * 1.7 * v
def hat(v=1., d=.05): return hp(noise(d), 7500) * env(d, .001, c=6) * v
def shaker(v=1.): d = .085; t = tt(d); return bp(noise(d), 5200, 13000) * np.sin(np.pi * np.minimum(1, t / d)) ** 2 * v
def tom(f=110, v=1., d=.4): return (sweep(f * 1.6, f, d, 10) * env(d, .001, c=5) + lp(noise(d), 1200) * env(d, .001, c=30) * .5) * v
def wood(f=900, v=1.): d = .09; return (np.sin(2 * np.pi * f * tt(d)) + .5 * np.sin(2 * np.pi * f * 2.42 * tt(d))) * env(d, .0008, c=8) * v

# ---------- 効果音 ----------
def pop(f=420, v=1., d=.11): t = tt(d); fr = f * (1 + 1.6 * (t / d) ** .6); return np.sin(2 * np.pi * np.cumsum(fr) / SR) * env(d, .002, c=5) * v
def drip(f=300, v=1.): d = .16; t = tt(d); fr = f * (1 + 2.2 * (t / d) ** 2); return np.sin(2 * np.pi * np.cumsum(fr) / SR) * np.exp(-14 * t) * np.minimum(1, t / .003) * v
def boing(f0, f1, d, v=1., wob=11, dep=.05): t = tt(d); f = (f0 + (f1 - f0) * (1 - np.exp(-6 * t / d))) * (1 + dep * np.sin(2 * np.pi * wob * t) * np.exp(-3 * t / d)); p = 2 * np.pi * np.cumsum(f) / SR; return (np.sin(p) + .25 * np.sin(2 * p) + .1 * np.sin(3 * p)) * env(d, .006, c=3.4) * v
def whoosh(d, f0, f1, v=1., peak=.6, q=.9): t = tt(d) / d; e = np.where(t < peak, (t / peak) ** 2, np.clip((1 - t) / (1 - peak), 0, 1) ** 1.5); return moving(noise(d), f0, f1, q) * e * 3.2 * v
def bell(f, d=1.2, v=1.): t = tt(d); return sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-c * t) for r, a, c in ((1, 1, 3.2), (2.76, .35, 6), (5.4, .16, 11))) * np.minimum(1, t / .002) * v
def gulp(v=1.): a = sweep(420, 150, .11, 3) * env(.11, .004, c=2.5); b = pop(150, 1., .13); x = np.zeros(int(.3 * SR)); x[:len(a)] += a; k = int(.1 * SR); x[k:k + len(b)] += b * 1.1; return lp(x, 1500) * v
def knock(v=1.): d = .2; t = tt(d); return (np.sin(2 * np.pi * 760 * t) * np.exp(-34 * t) + .7 * np.sin(2 * np.pi * 1830 * t) * np.exp(-48 * t) + .4 * np.sin(2 * np.pi * 3290 * t) * np.exp(-70 * t) + .9 * np.sin(2 * np.pi * 190 * t) * np.exp(-26 * t)) * v
def tick(v=1., f=2600): d = .03; return (np.sin(2 * np.pi * f * tt(d)) * .5 + noise(d)) * env(d, .0005, c=9) * v
def riser(d, f0=200, f1=6000, v=1.): t = tt(d) / d; return moving(noise(d), f0, f1, 1.4) * t ** 2.2 * 2.6 * v

PENTA = [m(x) for x in ('D4', 'E4', 'F#4', 'A4', 'B4', 'D5', 'E5', 'F#5', 'A5', 'B5', 'D6', 'E6', 'F#6', 'A6', 'B6', 'D7')]
mar, vib, cel, pizz, bass, strs, ep, glo, gtr, mbox, harp, choir = Part(12), Part(11), Part(8), Part(45), Part(32), Part(48), Part(4), Part(9), Part(24), Part(10), Part(46), Part(52)
LOGO_MEL = ['D5', 'E5', 'F#5', 'A5', 'B5', 'D6', 'F#6']; HOURS = ['D5', 'F#5', 'A5', 'C#6', 'B5'] if SHORT else ['D5', 'F#5', 'A5', 'B5', 'A5', 'F#5', 'E5', 'F#5', 'D5']
kk = lambda c, d=0: c.get('i', d)
for c in CUES:
    t, k, i, f_, v_ = c['t'], c['k'], kk(c), c.get('f', c['t']), c.get('v', 1) if SHORT else 1  # f_ = 場面の時刻、v_ = その瞬間の早回し
    if SHORT and 'v' in c: c = {q: x for q, x in c.items() if q != 'v'}
    if k == 'open': put(boing(220, 520, .3, .35), t, .5); mbox.n(t, 'F#5', 1, 62)
    elif k == 'blink': put(tick(.5, 1800), t, .5)
    elif k == 'look': put(wood(620 if f_ < 1.5 else 780, .4), t, .4, -.3 if f_ < 1.5 else .3)
    elif k == 'pull': put(whoosh(1.2 / v_ ** .7, 180, 900, .5), t - .2 / v_, .5, wet=.3)
    elif k == 'log': n = int((f_ - 2.75) / .375 + .5); put(tick(.5), t, .5, -.2); mbox.n(t, ['A5', 'B5', 'D6'][n], .8, 58)
    elif k == 'switch': put(tick(1., 900), t, .8, -.5); put(tick(.7, 600), t + .05, .6, -.5)
    elif k == 'door': put(whoosh(.35, 300, 140, .5), t - .1, .5, -.7); put(tom(62, .9, .5), t + .25, .7, -.7, wet=.5); put(tick(.5, 700), t + .28, .5, -.7, wet=.4)
    elif k == 'card': put(whoosh(.28, 900, 2600, .4), t - .08, .5); vib.n(t, 'B5', .8, 64); vib.n(t + .125, 'E6', 1, 60)
    elif k == 'lapse': put(whoosh(2.1 / v_ ** .75, 240, 520 * v_ ** .6, .4 * v_ ** .3, .5), t, .5, wet=.5)
    elif k == 'knock': j = {6.75: 0, 7.25: 1, 7.5: 2, 7.75: 3}.get(f_, 0); put(knock(.6 + j * .16), t, .75, wet=.25); put(tom(74, .5 + j * .15), t, .6)
    elif k == 'burst': put(riser(.9, 200, 4000, .5), t - .85, .55); put(pop(180, 1., .2), t, .9)
    elif k == 'drop': put(boom(1.), t, .85, bus='low'); put(whoosh(.7, 3000, 300, .6, .1), t, .6, wet=.3)
    elif k == 'slam': v = c.get('v', 1); put(boom(1.), t, .8 * v, bus='low'); put(clap(1.), t, .7 * v, wet=.4); put(hp(noise(1.4), 4000) * env(1.4, .002, c=5), t, .3 * v, wet=.4); put(tom(88, 1.), t, .7 * v)
    elif k == 'pop': f = 300 + 70 * i; put(pop(f, 1., .13), t, .6 * c.get('v', 1), -.6 + .3 * i if f_ > 12 else 0); (mar.n(t, PENTA[2 + i], .3, 88) if f_ > 12 else mar.n(t, 'D5', .4, 96))
    elif k == 'dent': put(boing(520 + 160 * i, 230 + 90 * i, .26, .8, 16, .08), t, .5); put(tom(120 + 40 * i, .7, .2), t, .5)
    elif k == 'letter': n = LOGO_MEL[i]; mar.n(t, n, .35, 98, 0); glo.n(t, n, .6, 62, 0); put(pop(360 + i * 60, .6, .08), t, .35, -.5 + i / 6)
    elif k == 'fall': n = m(LOGO_MEL[6 - i]); mar.n(t, n, .2, 74 - i * 4, 0); put(sweep(700 - i * 60, 260, .2, 2) * env(.2, c=4), t, .12, .5 - i / 6)
    elif k == 'whoosh': put(whoosh(.55, 400, 2600, .8), t - .12, .55, wet=.2)
    elif k == 'melt': put(boom(1., 1.2), t, .6, bus='low'); put(boing(90, 260, .5, .8, 7, .1), t, .4)
    elif k == 'wall': put(tom([98, 87, 73][i], 1., .5), t, 1.); put(clap(1.), t, .5, [.6, -.6, 0][i]); put(boom(.8, .9), t, .7, bus='low'); put(wood(420 - i * 60, .9), t, .5, [-.6, .6, 0][i])
    elif k == 'phone': put(tick(1., 1500), t + .02, .6, .4); put(tick(1., 2300), t + .09, .5, .4)
    elif k == 'grow': put(boing(150 + 40 * i, 420 + 90 * i, .5, .8, 9, .09), t - .02, .5, .35); mar.n(t, ['D4', 'F#4', 'A4'][i], .4, 88)
    elif k == 'tap': put(tick(.8, 1300), t, .5, .4); put(pop(520, .5, .07), t, .4, .4)
    elif k == 'flood': n = c.get('n', 0); put(whoosh(.7, 260, 1500, .8, .45), t - .05, .55, .1, wet=.3); put(boing(80, 210, .6, .9, 5, .05), t, .45); harp.ev or None; [harp.n(t + j * .045, x, .8, 62 + j * 2) for j, x in enumerate([('G4', 'B4', 'D5', 'F#5', 'A5', 'B5'), ('G4', 'B4', 'D5', 'F#5', 'A5', 'D6'), (), ('E4', 'G4', 'B4', 'D5', 'F#5', 'B5')][n if n != 2 else 0])]
    elif k == 'hold': d = .73; t0 = tt(d); f = 220 * 2 ** (t0 / d * 1.5); p = 2 * np.pi * np.cumsum(f) / SR; put((np.sin(p) + .3 * np.sin(2 * p)) * (.25 + .75 * t0 / d) * np.minimum(1, (d - t0) / .02) * np.minimum(1, t0 / .02), t, .2, .3); put(riser(d, 500, 4000, .5), t, .4, .3)
    elif k == 'ok': [glo.n(t + j * .07, n, 1., 84, 0) for j, n in enumerate(('A5', 'D6', 'F#6'))]; put(bell(hz(m('D6')), 1., .4), t, .25, .3, wet=.4); put(tick(1., 1700), t, .6, .3)
    elif k == 'gulp': put(gulp(1.), t - .03, .95, -.2 if f_ < 30 else .4); put(boom(.6, .6), t + .06, .5, bus='low')
    elif k == 'smile':
        [cel.n(t + j * .055, n, .5, 70 - j * 2) for j, n in enumerate(('A5', 'D6', 'F#6', 'A6'))]
    elif k == 'shrink': put(whoosh(.55, 1500, 260, .7, .35), t, .5, wet=.2); put(boing(230, 90, .4, .6), t, .35)
    elif k == 'key': put(tick(.7, rng.uniform(1500, 2600)), t, .34, rng.uniform(-.4, .1)); put(wood(rng.uniform(420, 560), .3), t, .22, -.2)
    elif k == 'fly': put(whoosh(.62, 500, 2200, .8, .5), t, .55, .1)
    elif k == 'slide': put(whoosh(.45, 250, 900, .7), t - .05, .5, -.4); put(tom(80, .6, .3), t + .28, .5, -.4)
    elif k == 'take': put(tick(1., 900), t, .6, .3); [vib.n(t + j * .06, n, .7, 78) for j, n in enumerate(('E5', 'A5', 'C#6'))]
    elif k == 'click': put(tick(1., 2100), t, .7, -.2); put(tick(.8, 1500), t + .06, .5, -.2); vib.n(t + .03, 'F#6', .6, 74)
    elif k == 'whip': put(whoosh(.34, 700, 3400, 1., .55), t - .2, .62, [-.5, .5][i % 2]); put(clap(1.), t, .45); put(tom(92 - 4 * (i % 4), 1., .3), t, .6)
    elif k == 'dark': put(sweep(900, 70, .32, 2) * env(.32, .01, c=2), t, .3, .3); put(tick(1., 800), t, .6, .3)
    elif k == 'rise': put(whoosh(1., 160, 900, .7, .7), t - .1, .5, wet=.4)
    elif k == 'hour': n = HOURS[i]; mar.n(t, n, .4, 104, 0); vib.n(t, n, .9, 84, 0); glo.n(t, m(n) + 12, .6, 54, 0); put(wood(1100, .5), t, .3); put(pop(300 + 30 * i, .5, .09), t, .35)
    elif k == 'dive': put(whoosh(.95, 2400, 120, 1., .75), t - .05, .7, wet=.4); put(sweep(320, 42, 1., 2) * env(1., .05, c=2.2), t, .5, bus='low')
    elif k == 'star': n = [m(x) for x in ('D5', 'F#5', 'A5', 'C#6', 'E6', 'C#6', 'A5', 'F#5', 'B5', 'D6', 'F#6', 'A6', 'C#7', 'E7')][i]; cel.n(t, n, 1.4, 92, 0); mbox.n(t, n, 1.4, 74, 0); put(bell(hz(n), 1.4, .3), t, .1, (-1) ** i * .5, wet=.9); [cel.n(t + .1875 * j, n, .8, int(58 / j), 0) for j in (1, 2)]
    elif k == 'bloom': put(riser(.5, 600, 7000, .8), t, .7, wet=.3); put(whoosh(.5, 300, 3000, .8, .9), t, .5)
    elif k == 'draw':
        d = c['d']; t0 = tt(d); s = np.abs(np.sin(t0 * 21) * .5 + np.sin(t0 * 8.3) * .5) * .6 + .4; put(bp(noise(d), 1900, 5200) * s * np.minimum(1, t0 / .05) * np.minimum(1, (d - t0) / .05), t, .34, 0); put(np.sin(2 * np.pi * np.cumsum(300 + 240 * t0 / d + 40 * np.sin(t0 * 9)) / SR) * np.minimum(1, t0 / .1) * np.minimum(1, (d - t0) / .1), t, .05)
    elif k == 'fill': put(pop(210, 1., .18), t, .9); put(boom(.8, .8), t, .6, bus='low'); [mar.n(t, n, .5, 92) for n in ('D4', 'F#4', 'A4')]
    elif k == 'morph': put(pop([300, 340, 380, 430, 480, 540][i], 1., .13), t, .6, [-.4, .4][i % 2]); mar.n(t, ['D5', 'E5', 'F#5', 'A5', 'B5', 'D6'][i], .3, 98, 0); put(boing(200 + 40 * i, 320 + 60 * i, .2, .5, 18, .1), t, .3)
    elif k == 'zoomout': d = 3.9 / v_; put(riser(d, 140, 5200, .8), t, .6, wet=.3); put(sweep(60, 180, d - .1, -1.) * np.linspace(0, 1, int((d - .1) * SR)) ** 2, t, .13)
    elif k == 'crowd':
        for j in range(min(4, c['n'])): put(pop(rng.uniform(300, 880), 1., rng.uniform(.06, .12)), t + rng.uniform(0, .05), .26, rng.uniform(-.8, .8))
        mar.n(t, PENTA[min(len(PENTA) - 1, int(i * .42)) if i % 2 == 0 else min(len(PENTA) - 1, int(i * .42) + 2)], .2, 64 + min(30, i))
    elif k == 'eyes': put(wood(520, 1.), t, .7); put(wood(700, 1.), t + .125, .7); put(tom(130, .8, .25), t, .6)
    elif k == 'merge': put(whoosh(.5, 300, 5000, 1., .96), t, .85, wet=.1)
    elif k == 'icon': put(whoosh(.5, 2600, 300, .9, .3), t - .02, .6, wet=.2); put(boing(330, 160, .3, .7), t, .4); put(clap(1.), t, .5); put(tick(1., 1500), t + .2, .5)
    elif k == 'ink': put(whoosh(.42, 2600, 500, .7, .2), t - .04, .5, wet=.3); put(drip(340, 1.), t + .3, .5, -.05, wet=.5)
    elif k == 'final': put(boom(1., 2.4), t, .6, bus='low'); put(hp(noise(2.6), 5000) * env(2.6, .002, c=5), t, .2, wet=.5)
    elif k == 'peek': put(pop(280 + 45 * i, 1., .11), t, .45, -.8 + i * .23); pizz.n(t, PENTA[3 + i], .3, 88, 0)

# ---------- 曲 ----------
CH = {'G': ('G2', ['B3', 'D4', 'F#4', 'A4']), 'A': ('A2', ['A3', 'C#4', 'E4', 'B4']), 'F#m': ('F#2', ['A3', 'C#4', 'E4', 'F#4']), 'Bm': ('B2', ['A3', 'B3', 'D4', 'F#4']), 'D': ('D3', ['A3', 'D4', 'E4', 'F#4']), 'Em': ('E2', ['G3', 'B3', 'D4', 'F#4']), 'E9': ('E2', ['G#3', 'B3', 'D4', 'F#4']), 'Asus': ('A2', ['G3', 'B3', 'D4', 'E4']), 'D/F#': ('F#2', ['A3', 'D4', 'E4', 'F#4']), 'F#7': ('F#2', ['A#3', 'C#4', 'E4', 'F#4'])}
pads = np.zeros((N, 2))
def pad(t0, t1, notes, g, cut=1800, att=.25):
    d = t1 - t0 + .5; t = tt(d); x = np.zeros((len(t), 2))
    for n in notes:
        for det, pan in ((-.07, -.7), (.0, 0), (.08, .7)):
            f = hz(m(n) + det); ph = rng.uniform(0, 1); s = signal.sawtooth(2 * np.pi * (f * t + ph)) * .5 + np.sin(2 * np.pi * f * t); a = (pan + 1) * np.pi / 4; x += s[:, None] * np.array([np.cos(a), np.sin(a)])
    e = np.minimum(1, t / att) * np.minimum(1, (d - t) / .5); x = lp(x, cut) * e[:, None] * g * .05; i = int(t0 * SR); k = min(len(x), N - i); pads[i:i + k] += x[:k]
def tune(part, L, v=84, up=0):
    for t, n, d in L: part.n(t, m(n) + up, d, v)
A1 = [(0, 'F#5', .45), (.5, 'E5', .2), (.75, 'D5', .4), (1.25, 'A5', .7), (2, 'B5', .4), (2.5, 'A5', .2), (2.75, 'F#5', .6)]

def song72():
    PROG = [(0, 4, 'Bm'), (4, 6, 'G'), (6, 8, 'Asus'), (8, 10, 'G'), (10, 11, 'D'), (11, 12, 'A'), (12, 14, 'G'), (14, 16, 'A'), (16, 18, 'F#m'), (18, 20, 'Bm'), (20, 22, 'G'), (22, 24, 'A'), (24, 26, 'D'), (26, 28, 'Bm'), (28, 30, 'Em'), (30, 32, 'A'), (32, 34, 'F#m'), (34, 36, 'G'), (36, 38, 'A'), (38, 39, 'F#m'), (39, 40, 'Bm'),
            (40, 41, 'G'), (41, 42, 'A'), (42, 42.5, 'F#m'), (42.5, 43, 'F#7'), (43, 43.5, 'Bm'), (43.5, 44, 'E9'), (44, 46, 'G'), (46, 48, 'A'), (48, 49.15, 'Bm'), (49.9, 52, 'G'), (52, 54, 'D/F#'), (54, 55.95, 'Em'), (56, 58, 'Bm'), (58, 59, 'E9'), (59, 60, 'Asus'), (60, 62, 'G'), (62, 63.5, 'A'), (64, 65, 'G'), (65, 66, 'A'), (66, 67, 'D/F#'), (67, 68, 'Asus'), (68, 72, 'D')]
    at = lambda t: next((c for a, b, c in PROG if a <= t + 1e-6 < b), None)
    sec = lambda t: 'night' if t < 8 else 'drop' if t < 12 else 'team' if t < 20 else 'talk' if t < 28 else 'ask' if t < 34 else 'live' if t < 40 else 'cuts' if t < 44 else 'day' if t < 49 else 'mem' if t < 56 else 'draw' if t < 60 else 'build' if t < 64 else 'final' if t < 68 else 'end'
    for a, b, c in PROG:
        s = sec(a); g, cut = {'night': (.55, 700), 'drop': (.5, 2200), 'team': (.4, 1700), 'talk': (.75, 1500), 'ask': (.5, 1600), 'live': (.5, 1900), 'cuts': (.0, 1000), 'day': (.75, 2600), 'mem': (1., 1100), 'draw': (.35, 900), 'build': (.8, 2400), 'final': (.75, 3000), 'end': (.8, 1800)}[s]
        if g: pad(a, b, CH[c][1] + ([CH[c][0]] if s in ('night', 'mem') else []), g, cut, 1.2 if s in ('night', 'mem') else .12)
        if s in ('day', 'build', 'final'): [strs.n(a, x, b - a, 60 if s != 'build' else 52 + int((a - 60) * 9)) for x in CH[c][1]]; strs.n(a, m(CH[c][1][3]) + 12, b - a, 58)
        if s == 'mem': [choir.n(a, x, b - a, 44) for x in CH[c][1][1:]]
        if s == 'end': [harp.n(68 + j * .06, x, 3, 84) for j, x in enumerate(('D3', 'A3', 'D4', 'F#4', 'A4', 'D5', 'E5', 'A5', 'D6'))]; [ep.n(68, x, 3.4, 66) for x in ('D3', 'A3', 'D4', 'F#4', 'E5')]; bass.n(68, 'D2', 2.6, 96)
        if s == 'cuts':
            for q in np.arange(a, b, .5): [ep.n(q, x, .22, 98) for x in CH[c][1]]; [gtr.n(q + .25, m(x) + 12, .1, 64) for x in CH[c][1][1:]]; bass.n(q, CH[c][0], .3, 112); bass.n(q + .375, m(CH[c][0]) + 12, .1, 88)

    # 低音・伴奏・拍。場面ごとに、鳴らす楽器の数で高さをつくる
    for i in range(int(72 / .125)):
        t = i * .125; s = sec(t); c = at(t); st = i % 16; beat = i % 4 == 0
        if not c: continue
        root, up = CH[c]
        if s in ('drop', 'team', 'live', 'day', 'final', 'ask', 'talk'):
            lay = {'drop': 3, 'team': 3, 'live': 3, 'day': 4, 'final': 4, 'ask': 2, 'talk': 1}[s]; quiet = 14 <= t < 15.5 or 23 <= t < 24 or 11.5 <= t < 12
            if not quiet:
                if lay >= 3 and st in (0, 3, 6, 10, 12, 14): bass.n(t, m(root) + (12 if st in (3, 14) else 7 if st == 10 else 0), .2, 100 if st in (0, 6) else 82)
                if lay == 2 and st in (0, 6, 10): bass.n(t, m(root) + (7 if st == 10 else 0), .3, 90)
                if lay == 1 and st in (0, 10): bass.n(t, m(root) + (7 if st == 10 else 0), .6, 82)
                if lay >= 3 and st in (2, 5, 8, 11, 13) or lay == 2 and st in (2, 6, 10, 14): [gtr.n(t, m(x) + 12, .12, 50 if lay == 2 else 58) for x in up[1:]]
                if lay == 1 and st in (0, 6, 12): ep.n(t, m(up[(st // 6) % 4]) + 12, .8, 54); ep.n(t, up[(st // 6 + 1) % 4], .8, 50)
                if lay >= 3: mar.n(t, m(up[[0, 2, 1, 3, 2, 1, 3, 2][i % 8]]) + 12, .14, 56 + (10 if i % 3 == 0 else 0))
                if lay == 2 and i % 2 == 0: pizz.n(t, m(up[[0, 2, 3, 1][(i // 2) % 4]]) + 12, .2, 66)
                if lay >= 2 and beat: put(kick(1.), t, .72 if lay >= 3 else .5, bus='low')
                if lay == 1 and st in (0, 10): put(kick(.8), t, .45, bus='low')
                if i % 8 == 4: put(snap(1.), t, .5 if lay >= 3 else .34, .1, 'drum', .3)
                if lay >= 3 and i % 8 == 4: put(clap(1.), t, .22, -.1, 'drum', .3)
                put(shaker(1.), t, (.2 if i % 4 == 2 else .1) * (1 if lay > 1 else .7), .35, 'drum')
                if lay >= 3 and i % 4 == 2: put(hat(1., .07), t, .2, -.3, 'drum')
                if lay == 4 and i % 16 in (3, 11): put(wood(840, .7), t, .2, .5, 'drum', .3)
        if s == 'cuts':
            if beat: put(kick(1.), t, .85, bus='low')
            put(hat(1., .05), t, .22 if i % 2 else .1, -.3, 'drum'); put(shaker(1.), t, .16, .4, 'drum')
            if i % 4 == 3 and t > 42: put(snap(.8), t, .3, .2, 'drum', .3)
        if s == 'night' and 2 <= t < 4 and i % 4 == 0: put(tick(.4, 1900 if i % 8 else 1500), t, .22, .6, 'drum', .4)
        if s == 'night' and 4.75 <= t < 6.6 and i % 2 == 0: put(tick(.4, 1900 if i % 4 else 1500), t, .2, .6, 'drum', .4)
        if s == 'draw' and t >= 57.5: (pizz.n(t, m(up[(i // 2) % 4]) + 12, .2, 70) if i % 2 == 0 else None); (put(kick(1.), t, .5, bus='low') if beat else None); (put(snap(1.), t, .34, .1, 'drum', .3) if i % 8 == 4 else None); put(shaker(1.), t, .1, .35, 'drum')
        if s == 'draw' and t < 57.5 and i % 4 == 0: pizz.n(t, m(up[(i // 4) % 4]) + 12, .2, 52)
        if s == 'build' and t < 63.5:
            q = (t - 60) / 3.5; (put(kick(1.), t, .5 + q * .3, bus='low') if beat else None); put(shaker(1.), t, .12 + q * .12, .35, 'drum')
            if (t < 62 and beat) or (62 <= t < 63 and i % 2 == 0) or t >= 63: put(snap(1.), t, .18 + q * .34, 0, 'drum', .3); put(tom(180 + q * 90, 1., .12), t, .1 + q * .3, 0, 'drum')
            if i % 2 == 0: bass.n(t, m(root) + (12 if i % 4 else 0), .2, 78 + int(q * 26))
            if t >= 63 and i % 1 == 0: put(snap(.7), t + .0625, .3, .2, 'drum', .3)

    # 主旋律。「席にいなくても、進む」で初めて歌い、月の一日、しめくくりで戻ってくる
    tune(vib, [(24 + a, n, d) for a, n, d in A1], 80); tune(vib, [(26, 'D5', .3), (26.375, 'E5', .3), (26.75, 'F#5', .5), (27.25, 'E5', .5)], 74)
    tune(mar, [(16, 'A5', .2), (16.375, 'F#5', .2), (16.75, 'E5', .2), (17.25, 'C#5', .3), (18, 'D5', .2), (18.375, 'E5', .2), (18.75, 'F#5', .4)], 88)
    tune(vib, [(32, 'E5', .3), (32.375, 'F#5', .3), (32.75, 'A5', .6), (33.375, 'C#6', .4)], 72)
    tune(mar, [(34.5, 'B4', .2), (34.75, 'D5', .2), (35, 'F#5', .2), (35.375, 'E5', .2), (35.75, 'D5', .3), (37, 'E5', .2), (37.375, 'C#5', .2), (37.75, 'A4', .3), (39, 'D5', .2), (39.25, 'F#5', .2), (39.5, 'A5', .3)], 88)
    tune(strs, [(44.75, 'D5', 1.), (45.75, 'A5', 1.), (46.75, 'A5', .5), (47.25, 'F#5', .5), (47.75, 'E5', .5), (48.25, 'F#5', .5)], 70)
    tune(vib, [(64 + a, n, d) for a, n, d in A1 if a < 2], 100); tune(mar, [(64 + a, n, .3) for a, n, d in A1 if a < 2], 108); tune(vib, [(65, 'B5', .4), (65.5, 'A5', .2), (65.75, 'C#6', .4)], 96)
    tune(cel, [(70, 'A5', .5), (70.125, 'D6', .5), (70.25, 'F#6', 1.4)], 84); tune(mbox, [(70.25, 'A6', 1.6)], 66); tune(mbox, [(.5, 'F#5', 1), (1.25, 'E5', 1), (1.75, 'C#5', 1.4), (4.25, 'D5', 1.2), (5, 'F#5', 1), (5.75, 'E5', 1.6)], 50)

def song30():
    """夜の静けさ → 4秒で弾ける → 手のひらの歌 → 月の一日 → 一滴の間 → 集まって、鳴りきる"""
    PROG = [(0, 2.2, 'Bm'), (2.2, 3, 'G'), (3, 3.95, 'Asus'), (4, 5, 'G'), (5, 6, 'A'), (6, 7, 'F#m'), (7, 8, 'Bm'), (8, 9, 'G'), (9, 10, 'A'), (10, 11, 'D/F#'), (11, 11.75, 'Em'), (11.75, 12.5, 'Asus'), (12.5, 13.25, 'D'), (13.25, 14, 'E9'), (14, 15, 'G'), (15, 16, 'A'), (16, 16.5, 'F#m'), (16.5, 17.2, 'Bm'), (17.6, 18.5, 'Em'), (18.5, 19.25, 'Asus'), (19.25, 20, 'Bm'), (20, 20.5, 'E9'), (20.5, 21, 'Asus'), (21, 22, 'G'), (22, 23.6, 'A'), (24, 25, 'G'), (25, 26, 'A'), (26, 26.5, 'D/F#'), (26.5, 27, 'Asus'), (27, 30, 'D')]
    at = lambda t: next((c for a, b, c in PROG if a <= t + 1e-6 < b), None)
    #      始まり  重なり  和音の厚み  明るさ
    PART = [(0, 0, .55, 700), (4, 3, .5, 2200), (7, 0, .35, 1500), (8, 3, .45, 1900), (9.75, 1, .7, 1600), (11.5, 0, .7, 1500), (13, 0, .6, 2400), (14, 4, .8, 2700), (17, 0, .8, 1000), (19.25, 2, .4, 1500), (21, 5, .8, 2500), (24, 4, .75, 3000), (26, 0, .6, 2600), (27, 0, .85, 1900)]
    now = lambda t: [q for q in PART if q[0] <= t + 1e-6][-1]
    for a, b, c in PROG:
        _, lay, g, cut = now(a); quiet = a < 4 or 17 <= a < 19; pad(a, b, CH[c][1] + ([CH[c][0]] if quiet else []), g, cut, .9 if quiet else .1)
        if lay >= 4 or a in (13.25, 26, 26.5): [strs.n(a, x, b - a, 58 if lay != 5 else 52 + int((a - 21) * 10)) for x in CH[c][1]]; strs.n(a, m(CH[c][1][3]) + 12, b - a, 58)
    for i in range(int(27 / .125)):
        t = i * .125; lay = now(t)[1]; c = at(t); st = i % 16; beat = i % 4 == 0
        if not c: continue
        root, up = CH[c]
        if lay == 5:  # 集まってくる。最後の半秒は連打
            q = (t - 21) / 2.6
            if t < 23.6:
                if beat: put(kick(1.), t, .5 + q * .3, bus='low')
                put(shaker(1.), t, .12 + q * .12, .35, 'drum'); bass.n(t, m(root) + (12 if i % 4 else 0), .2, 78 + int(q * 26)) if i % 2 == 0 else None
                if (t < 22 and beat) or (22 <= t < 23 and i % 2 == 0) or t >= 23: put(snap(1.), t, .18 + q * .34, 0, 'drum', .3); put(tom(180 + q * 90, 1., .12), t, .1 + q * .3, 0, 'drum')
                if t >= 23: put(snap(.7), t + .0625, .3, .2, 'drum', .3)
            continue
        if not lay: continue
        if lay >= 3 and st in (0, 3, 6, 10, 12, 14): bass.n(t, m(root) + (12 if st in (3, 14) else 7 if st == 10 else 0), .2, 100 if st in (0, 6) else 82)
        if lay < 3 and st in (0, 6, 10): bass.n(t, m(root) + (7 if st == 10 else 0), .3, 88)
        if lay >= 3 and st in (2, 5, 8, 11, 13) or lay == 2 and st in (2, 6, 10, 14): [gtr.n(t, m(x) + 12, .12, 56) for x in up[1:]]
        if lay == 1 and i % 3 == 0: ep.n(t, m(up[(i // 3) % 4]) + 12, .8, 54)
        if lay >= 3: mar.n(t, m(up[[0, 2, 1, 3, 2, 1, 3, 2][i % 8]]) + 12, .14, 54 + (10 if i % 3 == 0 else 0))
        if lay == 2 and i % 2 == 0: pizz.n(t, m(up[[0, 2, 3, 1][(i // 2) % 4]]) + 12, .2, 68)
        if beat and (lay >= 2 or st == 0): put(kick(1.), t, .72 if lay >= 3 else .5, bus='low')
        if i % 8 == 4: put(snap(1.), t, .5 if lay >= 3 else .32, .1, 'drum', .3); put(clap(1.), t, .22 if lay >= 3 else 0, -.1, 'drum', .3)
        put(shaker(1.), t, (.2 if i % 4 == 2 else .1) * (1 if lay > 1 else .7), .35, 'drum')
        if lay >= 3 and i % 4 == 2: put(hat(1., .07), t, .2, -.3, 'drum')
        if lay == 4 and i % 16 in (3, 11): put(wood(840, .7), t, .2, .5, 'drum', .3)
    # はじまりは、オルゴールだけ
    tune(mbox, [(.03, 'F#5', 1), (.53, 'D5', 1), (.78, 'E5', 1.2), (1.5, 'A4', 1.4), (1.5, 'D5', 1.4)], 56)
    # 主題。手のひらで初めて歌い、月で大きくなり、H で戻ってくる
    tune(vib, [(8 + a, n, d) for a, n, d in A1], 90); tune(mar, [(8 + a, n, .3) for a, n, d in A1 if a < 2], 84)
    tune(strs, [(14.5, 'D5', .5), (15, 'F#5', .5), (15.5, 'A5', .5), (16, 'C#6', .5), (16.5, 'B5', .8)], 78); tune(cel, [(14.75, 'A5', .4), (15.25, 'C#6', .4), (15.75, 'E6', .4), (16.25, 'F#6', .4), (16.75, 'D6', .4), (16.875, 'F#6', .8)], 70)
    tune(cel, [(17.9, 'B5', .9), (18.15, 'D6', .9), (18.4, 'F#6', .9), (18.65, 'E6', .9), (18.9, 'D6', .9)], 62); tune(harp, [(19 + j * .035, n, .6) for j, n in enumerate(('A4', 'B4', 'D5', 'E5', 'G5', 'A5', 'B5'))], 58)
    tune(vib, [(24 + a, n, d) for a, n, d in A1 if a < 2], 100); tune(mar, [(24 + a, n, .3) for a, n, d in A1 if a < 2], 108); tune(vib, [(25.5, 'C#6', .4), (25.75, 'B5', .3)], 88)
    # おわり
    [harp.n(27 + j * .05, x, 3, 84) for j, x in enumerate(('D3', 'A3', 'D4', 'F#4', 'A4', 'D5', 'E5', 'A5', 'D6'))]; [ep.n(27, x, 2.8, 66) for x in ('D3', 'A3', 'D4', 'F#4', 'E5')]; bass.n(27, 'D2', 2.4, 96)
    tune(cel, [(28.5, 'A5', .5), (28.625, 'D6', .5), (28.75, 'F#6', 1.2)], 84); tune(mbox, [(28.75, 'A6', 1.2)], 66)

(song30 if SHORT else song72)()

# ---------- まとめる ----------
def gain(x, db): return x * 10 ** (db / 20)
stems = {'mar': (mar, 0, .22), 'vib': (vib, 2.5, .4), 'cel': (cel, 1, .55), 'pizz': (pizz, 0, .3), 'bass': (bass, 1.5, 0), 'strs': (strs, -9, .4), 'ep': (ep, -2, .25), 'glo': (glo, -5, .4), 'gtr': (gtr, -5, .2), 'mbox': (mbox, 1, .6), 'harp': (harp, 0, .4), 'choir': (choir, -10, .6)}
from concurrent.futures import ThreadPoolExecutor
music = np.zeros((N, 2)); wet = WET.copy()
with ThreadPoolExecutor(3) as ex: dry = dict(zip(stems, ex.map(lambda q: q[0].render(), stems.values())))
for k, (p, db, w) in stems.items():
    x = gain(dry[k], db + 6); x = hp(x, 120 if k != 'bass' else 38); x = lp(x, 900) if k == 'bass' else x; music += x; wet += x * w
music += pads; wet += pads * .35
# 低い打音が鳴るたびに、伴奏をひと息ゆずる
duck = np.ones(N); e = np.abs(BUS['low']).max(1); e = signal.lfilter([1 - np.exp(-1 / (SR * .012))], [1, -np.exp(-1 / (SR * .012))], e); duck = 1 - np.clip(e * 1.1, 0, .42)
music *= duck[:, None]
# 響き：部屋の残響を、その場で作る
ir_t = tt(2.2); ir = np.stack([rng.normal(0, 1, len(ir_t)) * np.exp(-ir_t * 3.4) * np.minimum(1, ir_t / .008) for _ in range(2)], 1); ir = hp(lp(ir, 6800), 260); ir /= np.sqrt((ir ** 2).sum(0)); room = np.stack([signal.fftconvolve(wet[:, j], ir[:, j])[:N] for j in range(2)], 1)
low = np.tanh(BUS['low'] * 1.25) / 1.25  # 低い打音は角を丸める。倍音が出て、小さなスピーカーでも聞こえる
def knee(x, a=.42, b=.3): y = np.abs(x); return np.sign(x) * np.where(y < a, y, a + b * np.tanh((y - a) / b))  # 打音の先だけを丸める
drum, sfx = knee(BUS['drum'] * 2.6), knee(BUS['sfx'] * .9)
mix = music * .95 + drum + low * .8 + sfx + room * .5
mix = hp(mix, 28); mix *= np.minimum(1, (LEN - np.arange(N) / SR) / 1.1)[:, None] ** 1.5
def lufs(x):
    f = tempfile.mktemp('.wav'); wavfile.write(f, SR, x.astype(np.float32)); r = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', f, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr; os.unlink(f); s = r[r.rindex('Summary'):]; g = lambda k: float(s.split(k)[1].split()[0]); return g('I:'), g('Peak:'), g('LRA:')
def limit(x, c=.78, look=.004, rel=.09):
    """先読みで山をおさえる。戻りはゆっくりにして、低い音を歪ませない"""
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    h = 48; k = len(x) // h; p = np.abs(x[:k * h]).max(1).reshape(k, h).max(1); need = minimum_filter1d(np.minimum(1, c / np.maximum(p, 1e-9)), int(look * SR / h) * 2 + 1); g_ = np.empty(k); v = 1.; q = np.exp(-h / SR / rel)
    for i in range(k): v = need[i] if need[i] < v else 1 - (1 - v) * q if 1 - (1 - v) * q < need[i] else need[i]; g_[i] = v
    g_ = uniform_filter1d(g_, int(look * SR / h) * 2 + 1); return np.clip(x * np.interp(np.arange(len(x)), np.arange(k) * h + h / 2, g_)[:, None], -c, c)
for _ in range(4): i0, pk, lra = lufs(limit(mix)); mix *= 10 ** ((-14 - i0) / 20)
pre = np.abs(mix).max(1); print('limiter: %.2f%% of samples, max %.1f dB' % ((pre > .78).mean() * 100, 20 * np.log10(pre.max() / .78))); mix = limit(mix); print('LUFS %.1f  TP %.1f  LRA %.1f' % lufs(mix)); wavfile.write(OUT, SR, (mix * 32767).astype(np.int16))
if 'v' in sys.argv[3:]:
    for k, x in {'music': music, **BUS, 'room': room}.items(): print(k, 'rms by section', [float(round(20 * np.log10(np.sqrt((x[int(a * SR):int(b * SR)] ** 2).mean()) + 1e-9), 1)) for a, b in (((0, 4), (4, 7), (7, 8), (8, 9.75), (9.75, 11.75), (11.75, 14), (14, 17), (17, 19.25), (19.25, 21), (21, 24), (24, 26), (26, 27), (27, 30)) if SHORT else ((0, 8), (8, 12), (12, 20), (20, 28), (28, 34), (34, 40), (40, 44), (44, 49), (50, 56), (56, 60), (60, 64), (64, 68), (68, 72)))])
