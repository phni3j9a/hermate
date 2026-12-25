// bun poc/test-today-timeline.ts — Today timeline expansion, sky palette/contrast, relative labels and the newer
// /runs execution_outcome normalization; pure TS, no network.
import assert from 'node:assert/strict';
import {
  expandToday, hourGap, nearestEventIndex, relativeLabel, skyColor, skyInkColor, todayCardBody, todaySky,
  type TodayEvent,
} from '../src/hermes/routines/today-timeline';
import { THEMES, contrast as themeContrast } from '../src/theme/tokens';
import { groupRunsToday, normalizeRuns, type RunRow } from '../src/hermes/routines/routine-format';
import { toRoutine, type Routine } from '../src/hermes/routines/routines-api';

// Wednesday 2026-12-09 noon local time, like the rest of the mock-date tests.
const now = new Date(2026, 11, 9, 12, 0);
const localAt = (day: number, hour: number, minute = 0, month = 11, year = 2026) => new Date(year, month, day, hour, minute).getTime();
const job = (id: string, over: Partial<Routine> = {}): Routine => ({
  ...toRoutine({ id, name: `[bot:haru] routine-${id}`, schedule: '0 7 * * *' })!,
  ...over,
});
const times = (events: TodayEvent[]) => events.map((e) => e.at);

// ---------------------------------------------------------------- cron: daily / weekday / weekly / monthly / hourly / steps
{
  const down = (r: Routine, at = now) => expandToday([r], at);

  const daily = down(job('daily', { schedule: '0 7 * * *' }));
  assert.deepEqual(times(daily), [localAt(9, 7)]);
  assert.equal(daily[0].hour, 7);
  assert.equal(daily[0].source, 'cron');
  assert.equal(daily[0].profile, 'haru');
  assert.equal(daily[0].routine.id, 'daily');

  const weekday = down(job('weekday', { schedule: '30 8 * * 1-5' }));
  assert.deepEqual(times(weekday), [localAt(9, 8, 30)]);
  assert.equal(weekday[0].hour, 8.5);
  assert.equal(down(job('weekday', { schedule: '30 8 * * 1-5' }), new Date(2026, 11, 12, 12, 0)).length, 0, 'Saturday is not a weekday');
  assert.equal(down(job('named-weekday', { schedule: '30 8 * * mon-fri' })).length, 1);

  // multiple days of week: Friday, Sunday, Monday (Sunday as 0 and as 7)
  const multiple = job('multi', { schedule: '0 9 * * 0,1,5' });
  assert.deepEqual(times(down(multiple, new Date(2026, 11, 11, 12, 0))), [localAt(11, 9)]); // Fri 12/11
  assert.equal(down(multiple, new Date(2026, 11, 12, 12, 0)).length, 0); // Sat 12/12
  assert.deepEqual(times(down(multiple, new Date(2026, 11, 13, 12, 0))), [localAt(13, 9)]); // Sun 12/13
  assert.deepEqual(times(down(multiple, new Date(2026, 11, 14, 12, 0))), [localAt(14, 9)]); // Mon 12/14
  assert.deepEqual(times(down(job('sun7', { schedule: '0 9 * * 7' }), new Date(2026, 11, 13, 12, 0))), [localAt(13, 9)]);
  assert.deepEqual(times(down(job('fri-name', { schedule: '0 9 * * FRI' }), new Date(2026, 11, 11, 12, 0))), [localAt(11, 9)]);

  const monthly = job('monthly', { schedule: '30 9 25 * *' });
  assert.deepEqual(times(down(monthly, new Date(2026, 11, 25, 12, 0))), [localAt(25, 9, 30)]);
  assert.equal(down(monthly).length, 0);
  assert.deepEqual(times(down(job('jan', { schedule: '0 9 1 JAN *' }), new Date(2027, 0, 1, 12, 0))), [localAt(1, 9, 0, 0, 2027)]);

  // hourly and steps
  const hourly = down(job('hourly', { schedule: '15 * * * *' }));
  assert.equal(hourly.length, 24);
  assert.equal(hourly[0].at, localAt(9, 0, 15));
  assert.equal(hourly[23].at, localAt(9, 23, 15));

  const stepMin = down(job('step-min', { schedule: '*/15 * * * *' }));
  assert.equal(stepMin.length, 96);
  assert.equal(stepMin[0].hour, 0);
  assert.equal(stepMin[1].hour, 0.25);
  assert.equal(stepMin[95].hour, 23.75);

  const stepHour = down(job('step-hour', { schedule: '0 */6 * * *' }));
  assert.deepEqual(stepHour.map((e) => e.hour), [0, 6, 12, 18]);

  // day-of-month and day-of-week are OR only when both are restricted
  const both = (schedule: string) => down(job('both', { schedule })).length;
  assert.equal(both('0 9 9 * 0'), 1, 'DOM 9 matches Wednesday even though DOW 0 does not');
  assert.equal(both('0 9 10 * 3'), 1, 'DOW Wednesday matches even though DOM 10 does not');
  assert.equal(both('0 9 10 * 0'), 0);
  assert.equal(both('0 9 9 * *'), 1, 'DOM-only is AND with the wildcard DOW');
  assert.equal(both('0 9 * * 3'), 1);

  // a paused routine still contributes its planned occurrences (the UI names it 停止中)
  const paused = down(job('paused', { schedule: '0 7 * * *', enabled: false, state: 'paused' }));
  assert.equal(paused.length, 1);
  assert.equal(paused[0].routine.enabled, false);

  // repeat limit: today's already-run slots stay, future ones stop
  const exhausted = job('limit', { schedule: '0 7,19 * * *', repeat: { times: 2, completed: 2 }, lastRunAt: localAt(9, 7) });
  assert.deepEqual(times(down(exhausted)), [localAt(9, 7)]);
  const stillOpen = job('limit', { schedule: '0 7,19 * * *', repeat: { times: 2, completed: 1 }, lastRunAt: localAt(9, 7) });
  assert.deepEqual(times(down(stillOpen)), [localAt(9, 7), localAt(9, 19)]);
  const doneYesterday = job('limit', { schedule: '0 7,19 * * *', repeat: { times: 2, completed: 2 }, lastRunAt: localAt(8, 19) });
  assert.deepEqual(times(down(doneYesterday)), []);
}

// ---------------------------------------------------------------- device's today boundaries and ordering
{
  const dayStart = new Date(2026, 11, 9).getTime();
  const dayEnd = new Date(2026, 11, 10).getTime();
  assert.deepEqual(times(expandToday([job('midnight', { schedule: '0 0 * * *' })], now)), [dayStart]);
  assert.deepEqual(times(expandToday([job('late', { schedule: '59 23 * * *' })], now)), [dayEnd - 60_000]);
  assert.deepEqual(times(expandToday([job('once', { kind: 'once', runAt: dayStart - 1 })], now)), []);
  assert.deepEqual(times(expandToday([job('once', { kind: 'once', runAt: dayStart })], now)), [dayStart]);
  assert.deepEqual(times(expandToday([job('once', { kind: 'once', runAt: dayEnd })], now)), []);

  const events = expandToday([
    job('b', { schedule: '0 8 * * *', profile: 'beta' }),
    job('a', { schedule: '0 7 * * *', profile: 'alpha' }),
  ], now);
  assert.deepEqual(events.map((e) => [e.routine.id, e.profile]), [['a', 'alpha'], ['b', 'beta']], 'chronological, profile attached');
  assert.ok(events[0].at < events[1].at);
  assert.deepEqual(expandToday([], now), []);
}

// ---------------------------------------------------------------- timezones (UTC offsets, DST, invalid zone)
{
  // 09:00 in each zone is the same instant as `now`, so it is always on the device's today regardless of host TZ.
  const instants = [
    [Date.UTC(2026, 11, 9, 0, 0), 'Asia/Tokyo'],
    [Date.UTC(2026, 11, 9, 14, 0), 'America/New_York'], // 09:00 EST (December, no DST)
    [Date.UTC(2026, 11, 9, 3, 30), 'Asia/Kolkata'], // 09:00 IST, UTC+5:30
  ] as const;
  for (const [ms, zone] of instants) {
    const at = new Date(ms);
    const events = expandToday([job('tz', { schedule: '0 9 * * *', timezone: zone })], at);
    assert.deepEqual(times(events), [ms], `${zone} 09:00 resolves to ${new Date(ms).toISOString()}`);
    assert.equal(events[0].hour, localHourOf(ms));
    // the previous and next day's 09:00 local to that zone are outside the device day
    assert.ok(!times(events).includes(ms - 86_400_000));
    assert.ok(!times(events).includes(ms + 86_400_000));
  }

  // Spring forward: 02:30 on 2026-03-08 in New York does not exist. `now` is 08:00 EDT that day (wall date included).
  const spring = expandToday([job('spring', { schedule: '30 2 * * *', timezone: 'America/New_York' })], new Date(Date.UTC(2026, 2, 8, 12, 0)));
  assert.deepEqual(times(spring), [], 'nonexistent local time is skipped');
  const springPresent = expandToday([job('present', { schedule: '0 8 * * *', timezone: 'America/New_York' })], new Date(Date.UTC(2026, 2, 8, 12, 0)));
  assert.deepEqual(times(springPresent), [Date.UTC(2026, 2, 8, 12, 0)], 'the same wall date does expand existing times');
  assert.equal(springPresent[0].hour, localHourOf(Date.UTC(2026, 2, 8, 12, 0)));

  // Fall back: 01:30 on 2026-11-01 in New York and 02:30 on 2026-10-25 in Berlin happen twice;
  // one flag at the earlier instant (negative and positive UTC offsets pick the same earlier fold).
  const fallNow = new Date(Date.UTC(2026, 10, 1, 5, 30)); // first 01:30 in New York
  const fall = expandToday([job('fall-ny', { schedule: '30 1 * * *', timezone: 'America/New_York' })], fallNow);
  assert.deepEqual(times(fall), [Date.UTC(2026, 10, 1, 5, 30)]);
  const berlinNow = new Date(Date.UTC(2026, 9, 25, 0, 30)); // first 02:30 in Berlin
  const berlin = expandToday([job('fall-berlin', { schedule: '30 2 * * *', timezone: 'Europe/Berlin' })], berlinNow);
  assert.deepEqual(times(berlin), [Date.UTC(2026, 9, 25, 0, 30)]);

  // no timezone (or an unknown zone) reads the device's own clock
  const localNine = expandToday([job('local', { schedule: '0 9 * * *' })], now);
  assert.deepEqual(times(localNine), [localAt(9, 9)]);
  const badZone = expandToday([job('bad-zone', { schedule: '0 9 * * *', timezone: 'Mars/Olympus' })], now);
  assert.deepEqual(times(badZone), [localAt(9, 9)]);

  function localHourOf(ms: number): number {
    const d = new Date(ms);
    return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  }
}

// ---------------------------------------------------------------- intervals keep the nextRunAt phase
{
  const anchor = localAt(9, 9, 37);
  const events = expandToday([job('interval', { schedule: 'every 2h', kind: 'interval', nextRunAt: anchor })], now);
  const expected = Array.from({ length: 12 }, (_, i) => localAt(9, 1 + i * 2, 37));
  assert.deepEqual(times(events), expected);
  assert.ok(events.every((e) => e.source === 'interval'));

  const paused = expandToday([job('paused-interval', { schedule: 'every 2h', kind: 'interval', nextRunAt: anchor, enabled: false, state: 'paused' })], now);
  assert.deepEqual(times(paused), expected, 'paused interval still shows its phase');

  const every30 = expandToday([job('30m', { schedule: 'every 30m', kind: null, nextRunAt: localAt(9, 0, 10) })], now);
  assert.equal(every30.length, 48);
  assert.equal(every30[0].at, localAt(9, 0, 10));
  assert.equal(every30[47].at, localAt(9, 23, 40));

  // bare `30m` is a recurring interval; `every 90m` too
  const bare = expandToday([job('bare', { schedule: '30m', kind: null, nextRunAt: localAt(9, 0, 10) })], now);
  assert.deepEqual(times(bare), times(every30));
  const every90 = expandToday([job('90m', { schedule: 'every 90m', kind: 'interval', nextRunAt: localAt(9, 0, 0) })], now);
  assert.equal(every90.length, 16);
  assert.equal(every90[0].hour, 0);
  assert.equal(every90[15].hour, 22.5);

  // paused interval without next_run_at: continue forward from last_run_at (not backward, not midnight-aligned)
  const fromLast = expandToday([job('last', { schedule: 'every 45m', kind: 'interval', nextRunAt: null, lastRunAt: localAt(9, 10, 0) })], now);
  assert.equal(fromLast.length, 19);
  assert.equal(fromLast[0].at, localAt(9, 10, 0));
  assert.equal(fromLast[18].at, localAt(9, 23, 30));

  // no anchor: no invented midnight-aligned occurrences
  const noAnchor = expandToday([job('none', { schedule: 'every 2h', kind: 'interval', nextRunAt: null, lastRunAt: null })], now);
  assert.deepEqual(noAnchor, []);

  // nextRunAt outside today still supplies the phase for today's slots
  const tomorrow = localAt(10, 9, 37);
  const phaseOnly = expandToday([job('phase', { schedule: 'every 2h', kind: 'interval', nextRunAt: tomorrow })], now);
  assert.deepEqual(times(phaseOnly), expected);
}

// ---------------------------------------------------------------- once and unparseable fallbacks
{
  const runAt = localAt(9, 10, 30);
  const once = expandToday([job('once', { kind: 'once', schedule: 'once in 30m', runAt })], now);
  assert.deepEqual(times(once), [runAt]);
  assert.equal(once[0].hour, 10.5);
  assert.equal(once[0].source, 'once');
  assert.deepEqual(times(expandToday([job('once', { kind: 'once', runAt: localAt(10, 10, 30) })], now)), []);
  const pausedOnce = expandToday([job('once-paused', { kind: 'once', runAt, enabled: false, state: 'paused' })], now);
  assert.deepEqual(times(pausedOnce), [runAt], 'paused one-off still appears in today');

  // RPC `once at` (no runAt) reads the wall clock in the job's timezone
  const atNow = new Date(Date.UTC(2026, 11, 9, 0, 0)); // 09:00 Asia/Tokyo
  const parsed = expandToday([job('once-at', { schedule: 'once at 2026-12-09 09:00', timezone: 'Asia/Tokyo' })], atNow);
  assert.deepEqual(times(parsed), [atNow.getTime()]);

  // relative `once in 30m` without runAt is stale: nextRunAt is the only trustworthy time
  const next = localAt(9, 14, 0);
  const stale = expandToday([job('stale-in', { schedule: 'once in 30m', nextRunAt: next })], now);
  assert.deepEqual(times(stale), [next]);
  assert.equal(stale[0].source, 'fallback');

  // invalid calendar date falls back too
  const badDate = expandToday([job('bad-once', { schedule: 'once at 2026-02-30 09:00', nextRunAt: next })], now);
  assert.deepEqual(times(badDate), [next]);
  assert.equal(badDate[0].source, 'fallback');

  // unparseable schedules (natural language, 6 fields, macros, invalid values) fall back to nextRunAt today only
  const fallbackJobs = [
    job('natural', { schedule: 'every monday 9am', nextRunAt: localAt(9, 9) }),
    job('six', { schedule: '0 0 7 * * *', kind: 'cron', nextRunAt: localAt(9, 7) }),
    job('macro', { schedule: '@daily', kind: 'cron', nextRunAt: localAt(9, 8) }),
    job('invalid', { schedule: '61 7 * * *', kind: 'cron', nextRunAt: localAt(9, 6) }),
  ];
  const fallback = expandToday(fallbackJobs, now);
  assert.deepEqual(fallback.map((e) => [e.routine.id, e.at, e.source]), [
    ['invalid', localAt(9, 6), 'fallback'],
    ['six', localAt(9, 7), 'fallback'],
    ['macro', localAt(9, 8), 'fallback'],
    ['natural', localAt(9, 9), 'fallback'],
  ]);
  assert.equal(expandToday([job('natural', { schedule: 'every monday 9am', nextRunAt: localAt(10, 9) })], now).length, 0);
  assert.equal(expandToday([job('natural', { schedule: 'every monday 9am', nextRunAt: null })], now).length, 0);
}

// ---------------------------------------------------------------- many routines stay cheap and correct
{
  const many: Routine[] = [];
  for (let i = 0; i < 150; i++) many.push(job(`local-${i}`, { schedule: '0 7 * * *', profile: `p${i % 7}` }));
  for (let i = 0; i < 50; i++) many.push(job(`tokyo-${i}`, { schedule: '0 9 * * *', timezone: 'Asia/Tokyo' }));
  const tokyoNow = new Date(Date.UTC(2026, 11, 9, 0, 0)); // 09:00 JST; local 07:00 still today in the host TZ check
  const events = expandToday(many, tokyoNow);
  assert.equal(events.length, 200, '150 host-local + 50 Tokyo routines each expand once');
  assert.ok(events.every((e, i) => i === 0 || e.at >= events[i - 1].at));
}

// ---------------------------------------------------------------- sky palette: exact interpolation, ink contrast >= 4.5
{
  const SKY: [number, [number, number, number]][] = [
    [0, [40, 44, 52]], [4.6, [62, 68, 81]], [6, [243, 200, 190]], [7.4, [242, 228, 202]], [9.5, [208, 230, 240]],
    [15.2, [190, 220, 236]], [17.2, [240, 214, 170]], [18.4, [238, 188, 177]], [20, [78, 82, 104]],
    [22, [40, 44, 52]], [24, [40, 44, 52]],
  ];
  const hex = (rgb: [number, number, number]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  const referenceSky = (hour: number) => {
    const h = ((hour % 24) + 24) % 24;
    for (let i = 1; i < SKY.length; i++) {
      const [b, cb] = SKY[i];
      const [a, ca] = SKY[i - 1];
      if (h <= b) {
        const t = (h - a) / (b - a);
        return hex([ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t]);
      }
    }
    return hex(SKY[0][1]);
  };

  const anchors: [number, string][] = [
    [0, '#282c34'], [4.6, '#3e4451'], [6, '#f3c8be'], [7.4, '#f2e4ca'], [9.5, '#d0e6f0'],
    [15.2, '#bedcec'], [17.2, '#f0d6aa'], [18.4, '#eebcb1'], [20, '#4e5268'], [22, '#282c34'], [24, '#282c34'],
  ];
  for (const [h, color] of anchors) assert.equal(skyColor(h), color, `anchor ${h}`);
  for (let i = 0; i <= 2400; i++) {
    const h = i / 100;
    assert.equal(skyColor(h), referenceSky(h), `interpolation at ${h}`);
    assert.match(skyColor(h), /^#[0-9a-f]{6}$/);
  }
  assert.equal(skyColor(-6.5), skyColor(17.5), 'negative hours wrap');
  assert.equal(skyColor(30.5), skyColor(6.5), 'hours over 24 wrap');
  assert.equal(skyColor(24), skyColor(0));

  const rgb = (h: string): [number, number, number] => [
    parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16),
  ];
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = (c: [number, number, number]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const contrast = (a: string, b: string) => {
    const la = lum(rgb(a));
    const lb = lum(rgb(b));
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };
  assert.equal(skyInkColor('#f3c8be'), '#383a42', 'daylight keeps the paper ink');
  assert.equal(skyInkColor('#282c34'), '#dcdfe4', 'night keeps the night ink');
  let worst = Infinity;
  for (let i = 0; i <= 4800; i++) {
    const bg = skyColor(i / 200);
    const ink = skyInkColor(bg);
    assert.match(ink, /^#[0-9a-f]{6}$/);
    const ratio = contrast(bg, ink);
    worst = Math.min(worst, ratio);
    assert.ok(ratio >= 4.5, `${bg} on ${ink} is ${ratio.toFixed(2)}:1 at ${(i / 200).toFixed(2)}h`);
  }
  assert.ok(worst >= 4.5, `minimum sky contrast ${worst.toFixed(2)}:1`);
  for (const bg of ['#777777', '#808080', '#8a8a8a', '#000000', '#ffffff', '#4e5268', '#eebcb1']) {
    const ink = skyInkColor(bg);
    assert.match(ink, /^#[0-9a-f]{6}$/);
    assert.ok(contrast(bg, ink) >= 4.5, `${bg} needs a readable ink, got ${ink}`);
  }
}

// ---------------------------------------------------------------- hourGap / nearestEventIndex
{
  assert.equal(hourGap(1, 23), 2);
  assert.equal(hourGap(23, 1), -2);
  assert.equal(hourGap(0, 12), -12);
  assert.equal(hourGap(12, 0), 12);
  assert.equal(hourGap(13, 0), -11);
  assert.equal(hourGap(0, 13), 11);
  assert.equal(hourGap(6.5, 5), 1.5);
  assert.equal(hourGap(0.5, 23.5), 1);
  assert.equal(hourGap(23.5, 0.5), -1);
  assert.equal(hourGap(9, 9), 0);
  assert.ok(Object.is(hourGap(24, 0), 0), 'no negative zero');

  const events = [{ hour: 6.5 }, { hour: 8 }, { hour: 21 }];
  assert.equal(nearestEventIndex(events, 7.2), 0);
  assert.equal(nearestEventIndex(events, 7.6), 1);
  assert.equal(nearestEventIndex(events, 21.4), 2);
  assert.equal(nearestEventIndex([{ hour: 1 }, { hour: 3 }], 2), 0, 'ties keep the earlier index');
  assert.equal(nearestEventIndex([{ hour: 23.5 }, { hour: 0.5 }], 23.9), 0);
  assert.equal(nearestEventIndex([{ hour: 23.5 }, { hour: 0.5 }], 0.1), 1);
  assert.equal(nearestEventIndex([], 12), -1);
}

// ---------------------------------------------------------------- relativeLabel
{
  const event = (offsetMin: number, over: Partial<Routine> = {}) => ({
    at: now.getTime() + offsetMin * 60_000,
    routine: job('rel', over),
  });
  assert.equal(relativeLabel(event(30), now), '30分後');
  assert.equal(relativeLabel(event(90), now), '1時間30分後');
  assert.equal(relativeLabel(event(120), now), '2時間後');
  assert.equal(relativeLabel(event(-30), now), '30分前');
  const success = { lastRunAt: event(-30).at + 5_000, lastStatus: 'ok' };
  assert.equal(relativeLabel(event(-30, success), now), '30分前に完了');
  assert.equal(relativeLabel(event(-31, success), now), '31分前');
  assert.equal(relativeLabel(event(-90), now), '1時間30分前');
  assert.equal(relativeLabel(event(-120), now), '2時間前');
  assert.equal(relativeLabel(event(0), now), 'ついさっき');
  assert.equal(relativeLabel(event(-1), now), 'ついさっき');
  assert.ok(!relativeLabel(event(-90), now).includes('完了'), 'a past slot does not assert completion');
  assert.equal(relativeLabel(event(30, { enabled: false, state: 'paused' }), now), '停止中');
  assert.equal(relativeLabel(event(-30, { enabled: false, state: 'paused' }), now), '停止中');
  assert.equal(relativeLabel(event(-60, { enabled: false, state: 'completed' }), now), '1時間前', 'completed means not paused');
}

// ---------------------------------------------------------------- normalizeRuns: execution_outcome first, legacy kept
{
  const base = Date.UTC(2026, 11, 9, 0, 0);
  const sec = (ms: number) => ms / 1000;
  const row = (id: string, offsetMin: number, extra: Record<string, unknown> = {}) => ({
    id, source: 'cron', started_at: sec(base + offsetMin * 60_000), ended_at: sec(base + offsetMin * 60_000 + 40_000),
    title: 'Routine', preview: '…', ...extra,
  });
  const byId = (rows: RunRow[]) => Object.fromEntries(rows.map((r) => [r.id, r]));

  // Old server rows (no execution_outcome): exact previous behavior, including the newest-run lastStatus stamp
  const legacyRaw = {
    runs: [
      row('legacy-old', 0),
      row('legacy-ok', 10, { preview: ' おはよう ' }),
      row('legacy-running', 20, { ended_at: null, is_active: true, scheduler_owned: true }),
      row('legacy-dead', 5, { ended_at: null, is_active: true, scheduler_owned: false }),
      row('legacy-failed', 7, { title: 'FAILED · provider busy', preview: 'provider busy' }),
      row('legacy-cancelled', 8, { title: 'CANCELLED · Routine', end_reason: 'user' }),
      row('legacy-end-error', 3, { end_reason: 'error' }),
      row('script', 6, { source: 'cron_output', title: 'FAILED · timeout' }),
    ],
  };
  const legacy = normalizeRuns(legacyRaw, { lastStatus: 'delivery_failed' });
  assert.equal(byId(legacy)['legacy-ok'].status, 'half', 'newest finished legacy row carries delivery_failed');
  assert.equal(byId(legacy)['legacy-ok'].preview, 'おはよう');
  assert.equal(byId(legacy)['legacy-running'].status, 'running');
  assert.equal(byId(legacy)['legacy-dead'].status, 'error');
  assert.equal(byId(legacy)['legacy-failed'].status, 'error');
  assert.equal(byId(legacy)['legacy-failed'].reason, 'provider busy');
  assert.equal(byId(legacy)['legacy-cancelled'].status, 'error');
  assert.equal(byId(legacy)['legacy-end-error'].status, 'error');
  assert.equal(byId(legacy)['script'].sessionId, null);
  assert.equal(byId(legacy)['legacy-old'].status, 'ok');
  assert.equal(normalizeRuns(legacyRaw, { lastStatus: 'ok' }).find((r) => r.id === 'legacy-ok')?.status, 'ok');
  assert.equal(normalizeRuns(legacyRaw.runs).find((r) => r.id === 'legacy-ok')?.status, 'ok', 'bare array works too');
  assert.deepEqual(normalizeRuns(null), []);

  // legacy title extensions
  const legacyTitles = normalizeRuns({
    runs: [
      row('err-title', 1, { title: 'ERROR · boom' }),
      row('delivery-title', 2, { title: 'DELIVERY FAILED · smtp down' }),
      row('missed-title', 3, { title: 'MISSED · rate limit' }),
    ],
  });
  assert.equal(byId(legacyTitles)['err-title'].status, 'error');
  assert.equal(byId(legacyTitles)['err-title'].reason, 'boom');
  assert.equal(byId(legacyTitles)['delivery-title'].status, 'half');
  assert.equal(byId(legacyTitles)['delivery-title'].reason, 'smtp down');
  assert.equal(byId(legacyTitles)['missed-title'].status, 'error');
  assert.equal(byId(legacyTitles)['missed-title'].reason, 'rate limit');

  // execution_outcome: completed + delivery_outcome variants, and execution failures kept apart from delivery failures
  const outcomes = normalizeRuns({
    runs: [
      row('done', 1, { execution_outcome: { status: 'completed' } }),
      row('done-delivered', 2, { execution_outcome: { status: 'completed', delivery_outcome: 'delivered' } }),
      row('done-queued', 3, { execution_outcome: { status: 'completed', delivery_outcome: 'queued' } }),
      row('done-suppressed', 4, { execution_outcome: { status: 'completed', delivery_outcome: 'suppressed' } }),
      row('done-suppressed-acked', 5, { execution_outcome: { status: 'completed', delivery_outcome: 'suppressed_acked' } }),
      row('done-not-configured', 6, { execution_outcome: { status: 'completed', delivery_outcome: 'not_configured' } }),
      row('delivery-failed', 7, { title: 'COMPLETED · script', execution_outcome: { status: 'completed', delivery_outcome: 'failed' } }),
      row('delivery-failed-reason', 8, { title: 'DELIVERY FAILED · smtp down', execution_outcome: { status: 'completed', delivery_outcome: 'failed' } }),
      row('exec-failed', 9, { execution_outcome: { status: 'failed', delivery_outcome: 'delivered' } }),
      row('both-failed', 10, { title: 'FAILED · provider busy', execution_outcome: { status: 'failed', delivery_outcome: 'failed' } }),
      row('cancelled', 11, { execution_outcome: { status: 'cancelled' } }),
      row('missed', 12, { execution_outcome: { status: 'missed' } }),
      row('unknown-outcome', 13, { end_reason: 'error', execution_outcome: { status: 'mystery' } }),
    ],
  });
  const o = byId(outcomes);
  for (const id of ['done', 'done-delivered', 'done-queued', 'done-suppressed', 'done-suppressed-acked', 'done-not-configured']) {
    assert.equal(o[id].status, 'ok', `${id} is a successfully delivered/completed run`);
  }
  assert.equal(o['delivery-failed'].status, 'half');
  assert.equal(o['delivery-failed'].reason, null, 'COMPLETED summary is not an error reason');
  assert.equal(o['delivery-failed-reason'].status, 'half');
  assert.equal(o['delivery-failed-reason'].reason, 'smtp down');
  assert.equal(o['exec-failed'].status, 'error', 'execution failed is not delivery half');
  assert.equal(o['both-failed'].status, 'error', 'execution failure wins over delivery failure');
  assert.equal(o['both-failed'].reason, 'provider busy');
  assert.equal(o['cancelled'].status, 'error');
  assert.equal(o['missed'].status, 'error');
  assert.equal(o['unknown-outcome'].status, 'error', 'unknown outcome status falls back to legacy heuristics');
  assert.equal(outcomes.length, 13);

  // the job's last_status must not overwrite an outcome-derived row (even when the outcome says ok and lastStatus says error)
  const notOverwritten = normalizeRuns({
    runs: [
      row('legacy', 1),
      row('outcome-ok', 2, { execution_outcome: { status: 'completed', delivery_outcome: 'delivered' } }),
    ],
  }, { lastStatus: 'delivery_failed' });
  assert.equal(byId(notOverwritten)['outcome-ok'].status, 'ok');
  assert.equal(byId(notOverwritten)['legacy'].status, 'ok', 'no legacy row gets the stamp when the newest finished row has an outcome');

  // a delivery-failed outcome is also never turned into a generic error by last_status
  const halfKept = normalizeRuns({
    runs: [row('only', 1, { execution_outcome: { status: 'completed', delivery_outcome: 'failed' } })],
  }, { lastStatus: 'error' });
  assert.equal(halfKept[0].status, 'half');

  // script-only rows with an outcome keep half/error too, without a session transcript
  const scriptOutcome = normalizeRuns({
    runs: [row('cron_output:job:exec:2', 1, { source: 'cron_output', title: 'COMPLETED · script', execution_outcome: { status: 'completed', delivery_outcome: 'failed' } })],
  });
  assert.equal(scriptOutcome[0].status, 'half');
  assert.equal(scriptOutcome[0].sessionId, null);
}

// ---------------------------------------------------------------- groupRunsToday: 今日 / 今週 / それ以前
{
  const rows = [
    { id: 'today-7', startedAt: new Date(2026, 11, 9, 7, 0).getTime() },
    { id: 'today-11', startedAt: new Date(2026, 11, 9, 11, 30).getTime() },
    { id: 'tue', startedAt: new Date(2026, 11, 8, 17, 0).getTime() },
    { id: 'mon', startedAt: new Date(2026, 11, 7, 9, 0).getTime() },
    { id: 'last-week', startedAt: new Date(2026, 11, 6, 23, 59).getTime() },
  ];
  assert.deepEqual(groupRunsToday(rows, now).map((g) => [g.name, g.runs.map((r) => r.id)]), [
    ['今日', ['today-11', 'today-7']],
    ['今週', ['tue', 'mon']],
    ['それ以前', ['last-week']],
  ]);
  assert.deepEqual(groupRunsToday([], now), []);
}


// Results win; without them only describe the schedule, never guess which prompt fragments are safe.
{
  const attendance = job('attendance', {
    title: '平日の日次勤怠', schedule: '30 8 * * 1-5',
    prompt: '【平日の日次勤怠】company-daily-attendance スキルと references/cutover.json を読み、勤怠表を作成してください。',
  });
  assert.equal(todayCardBody(attendance, '  勤怠をまとめました。  '), '勤怠をまとめました。');
  assert.equal(todayCardBody(attendance, null), '月曜〜金曜の 8:30 に実行します');
  assert.equal(todayCardBody({ ...attendance, timezone: 'Asia/Tokyo' }, ' '), '月曜〜金曜の 8:30 に実行します（Asia/Tokyo）');
  assert.equal(todayCardBody(job('interval', { schedule: 'every 2h' }), ''), '2 時間ごとに実行します');
  for (const props of [{ schedule: '5,35 8 * * *' }, { enabled: false }, { state: 'completed' }]) {
    assert.equal(todayCardBody({ ...attendance, ...props }, null), '実行内容は「詳細」で確認できます。');
  }
}

for (const theme of Object.values(THEMES)) {
  for (const listed of [false, true]) {
    for (let i = 0; i < 24 * 12; i++) {
      const sky = skyColor(i / 12);
      const ground = todaySky(sky, theme, listed);
      assert.ok(themeContrast(skyInkColor(ground), ground) >= 4.5, `sky ${theme.scheme}, ${i / 12}h`);
      if (!theme.dark) assert.equal(ground, sky);
    }
  }
}
const noon = skyColor(12);
const darkList = todaySky(noon, THEMES.dark, true);
assert.notEqual(darkList, THEMES.dark.bg);
assert.notEqual(darkList, todaySky(skyColor(6), THEMES.dark, true));
assert.ok(themeContrast(darkList, THEMES.dark.bg) < themeContrast(todaySky(noon, THEMES.dark), THEMES.dark.bg));

console.log('today timeline: cron/tz/interval/once/fallback, sky contrast, relative labels, outcomes & groups: ok');
