// TV Divergence v3 candidates: offline backtest only (never touches the live bot).
//
// Replays the live TV Divergence rule (v2, autopilot.mjs observeTvd) on the bot's 1-second recordings, then the same
// rule with each candidate fix, alone and combined:
//
//   live        30–150 s left; Coinbase spot ≥ $35 past K for 3 readings in a row, on the other side of K within the
//               60 s before the hold began; ask for that side 50–70¢; spot not unchanged for 10 s; one per window.
//   steady      + the trigger reading's |d| is at least the previous reading's (no entry while the move pulls back)
//   oncomplete  + the trigger can only fire on the reading where the 3-reading hold completes (never later in the
//               same hold, so no waiting for an ask above 70¢ to fall back under it)
//   basis       d measured in BRTI terms: d − gap, where gap = Coinbase's average over the minute before the window
//               opens − K (the bot's "start-price gap"; known when the window opens, so no look-ahead). Used for the
//               $35 test, the hold and the cross alike.
//
//   gap         the bot's own logged "start-price gap" where the log has it (from the evening of Nov 25: exactly
//               what a live v3 would use); before that, rebuilt from Coinbase 1-minute candles: the minute before the
//               window opens, averaged as (previous close + high + low + close) / 4, minus K. The candle rebuild is
//               checked against the logged gap on the windows that have both, and the whole test is also run with
//               the candle gap everywhere. Windows with no gap are left out of every variant.
//   fill        the next reading (≤ 2 s later) has that side's ask ≤ trigger ask + 1¢, at that next ask (as the
//               forward tracker does). Real IOC orders behave differently: on Nov 26–Dec 1 this model "filled" 14
//               winners of 17 while the real orders won 10 of 16 (Dec 1 audit). So a second return is given: every
//               trigger filled at the ask it saw, which matches the real results far better.
//   fee         0.0695 × p × (1 − p) per share (what Polymarket US bills on API fills).
//   split       the fixes came from the live bets of Nov 26–Dec 1, so that period is the discovery (in-sample) set and
//               Nov 9–25 is the independent (out-of-sample) set. Nothing is fitted: each fix is on or off.
//
// Usage (on the Pi): node tvd-v3-test.mjs --lag DIR [--lag DIR] --log FILE@start=YYYY-MM-DD [--log …]
//                    [--gaplog FILE@start=YYYY-MM-DD] [--split 2026-11-26] [--json out.json]

import { readFileSync, writeFileSync } from 'node:fs';
import { loadWindows } from './recordings.mjs';

const args = process.argv.slice(2), opt = { lag: [], log: [], gaplog: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--lag') opt.lag.push(args[++i]); else if (a === '--log') opt.log.push(args[++i]);
  else if (a === '--gaplog') opt.gaplog.push(args[++i]); else if (a === '--split') opt.split = args[++i];
  else if (a === '--json') opt.json = args[++i]; else if (a === '--fee') opt.fee = +args[++i];
  else if (a === '--candles') opt.candles = args[++i]; else if (a === '--fetch-candles') opt.fetch = true;
}
const FEE = opt.fee || 0.0695, SPLIT = opt.split || '2026-11-26', CT = 'America/Chicago';
const RULE = { minLeft: 30, maxLeft: 150, B: 35, hold: 3, look: 60, cap: 0.70, floor: 0.50, flatSec: 10, tick: 0.01 };
const ctDay = (s) => new Date(s * 1000).toLocaleDateString('en-CA', { timeZone: CT });

const { windows } = loadWindows({ lagDirs: opt.lag, logs: opt.log });
const byWs = new Map(windows.map((w) => [w.Ws, w]));

// ---------- Coinbase 1-minute candles ({ minute start: [low, high, close] }, cached; --fetch-candles fills gaps)
const candles = opt.candles ? (() => { try { return JSON.parse(readFileSync(opt.candles, 'utf8')); } catch { return {}; } })() : {};
if (opt.fetch && opt.candles) {
  const lo = Math.floor((windows[0].Ws - 3600) / 60) * 60, hi = windows.at(-1).Ws + 300;
  for (let t = lo; t < hi; t += 300 * 60) {
    if (candles[t] && candles[t + 299 * 60]) continue;
    const url = `https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start=${new Date(t * 1000).toISOString()}&end=${new Date((t + 299 * 60) * 1000).toISOString()}`;
    for (let k = 0; k < 5; k++) {
      const r = await fetch(url, { headers: { 'User-Agent': 'tvd-v3-test' } });
      if (r.status === 429) { await new Promise((z) => setTimeout(z, 2000)); continue; }
      if (!r.ok) throw new Error(`candles HTTP ${r.status}`);
      for (const [ts, low, high, , close] of await r.json()) candles[ts] = [low, high, close];
      break;
    }
    await new Promise((z) => setTimeout(z, 350));
  }
  writeFileSync(opt.candles, JSON.stringify(candles));
}
function candleGap(w) {
  const c = candles[w.Ws - 60], p = candles[w.Ws - 120]; if (!c || !p || w.K == null) return null;
  const g = (p[2] + c[0] + c[1] + c[2]) / 4 - w.K;
  return Math.abs(g) < 100 ? g : null;
}
const LOGGAP = Object.assign({}, ...opt.gaplog.map((s) => parseGapLog(s)));
const SRC = process.env.GAP_SOURCE || 'log+candle';   // or 'candle'
function gapFor(w) { return SRC !== 'candle' && LOGGAP[w.Ws] != null ? LOGGAP[w.Ws] : candleGap(w); }
// the bot's own log lines, to check the rebuild ("start-price gap 9:05 AM window: Coinbase -$7.87 vs …")
function parseGapLog(spec) {
  const [file, anchor] = spec.split('@'); const m = /^start=(\d{4})-(\d\d)-(\d\d)$/.exec(anchor || '');
  if (!m) throw new Error(`--gaplog ${spec}: add @start=YYYY-MM-DD`);
  let day = Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000, prev = -1; const out = {};
  for (const l of readFileSync(file, 'latin1').split('\n')) {
    const t = /^(\d\d):(\d\d):(\d\d) start-price gap .* window: Coinbase ([+-])\$([0-9.]+)/.exec(l);
    const tt = /^(\d\d):(\d\d):(\d\d) /.exec(l); if (!tt) continue;
    const s = +tt[1] * 3600 + +tt[2] * 60 + +tt[3]; if (s < prev - 3600) day += 86400; prev = s;
    if (t) out[Math.floor((day + s) / 300) * 300] = (t[4] === '-' ? -1 : 1) * +t[5];
  }
  return out;
}

// ---------- the rule, with the fixes as switches
function replay(w, gap, fx) {
  const shift = fx.basis ? gap : 0, hist = [];
  let hold = 0, side = 0, hs = null, px = null, pxE = null, prevAbs = null;
  for (let i = 0; i < w.rows.length; i++) {
    const r = w.rows[i], d = r.S - w.K - shift, T = 300 - r.e;
    if (r.S !== px) { px = r.S; pxE = r.e; }
    hist.push({ e: r.e, d }); while (hist.length && hist[0].e < r.e - 90) hist.shift();
    const lastAbs = prevAbs; prevAbs = Math.abs(d);
    if (T > RULE.maxLeft) { hold = 0; side = 0; continue; }
    const s = d >= RULE.B ? 1 : d <= -RULE.B ? -1 : 0;
    if (s && s === side) hold++; else { hold = s ? 1 : 0; side = s; hs = r.e; }
    if (T < RULE.minLeft || !s || hold < RULE.hold) continue;
    if (fx.oncomplete && hold !== RULE.hold) continue;
    if (!hist.some((h) => h.e < hs && hs - h.e <= RULE.look && (s > 0 ? h.d < 0 : h.d > 0))) continue;
    if (fx.steady && lastAbs != null && Math.abs(d) < lastAbs - 1e-9) continue;
    const ask = s > 0 ? r.ask : 1 - r.bid;
    if (!(ask <= RULE.cap + 1e-9) || ask <= 0.02) continue;
    if (ask < RULE.floor - 1e-9 || r.e - pxE >= RULE.flatSec) continue;
    const n = w.rows[i + 1], nAsk = n && n.e - r.e <= 2 ? (s > 0 ? n.ask : 1 - n.bid) : null;
    const filled = nAsk != null && nAsk <= ask + RULE.tick + 1e-9;
    return { Ws: w.Ws, day: ctDay(w.Ws), side: s > 0 ? 'UP' : 'DOWN', e: r.e, ask, dist: Math.abs(d), filled, px: filled ? nAsk : null, won: (s > 0 ? 1 : 0) === w.won ? 1 : 0 };
  }
  return null;
}

const VARIANTS = [
  ['Live rule (v2)', {}],
  ['1a No pullback entries (steady |d|)', { steady: true }],
  ['1b Fire only when the hold completes', { oncomplete: true }],
  ['2 Basis-adjusted d', { basis: true }],
  ['1a + 2', { steady: true, basis: true }],
  ['1b + 2', { oncomplete: true, basis: true }],
  ['1a + 1b + 2', { steady: true, oncomplete: true, basis: true }],
];
const usable = windows.filter((w) => w.K != null).map((w) => ({ w, gap: gapFor(w) }));
const W = usable.filter((x) => x.gap != null);
const results = VARIANTS.map(([name, fx]) => ({ name, fx, trig: W.map(({ w, gap }) => replay(w, gap, fx)).filter(Boolean) }));

// ---------- tables
const pct = (x) => (x == null || !isFinite(x) ? '—' : (x * 100).toFixed(1) + '%');
function wilson(k, n) { if (!n) return [null, null]; const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)); return [(c - h) / d, (c + h) / d]; }
const cost = (p) => p + FEE * p * (1 - p);
function boot(F, B = 4000, at = (t) => t.px) {   // 95% bootstrap range of return per $1 (resampling bets)
  if (F.length < 5) return [null, null];
  let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const v = F.map((t) => (t.won ? 1 / cost(at(t)) - 1 : -1)), out = [];
  for (let b = 0; b < B; b++) { let s = 0; for (let i = 0; i < v.length; i++) s += v[Math.floor(rnd() * v.length)]; out.push(s / v.length); }
  out.sort((a, b) => a - b); return [out[Math.floor(B * 0.025)], out[Math.floor(B * 0.975)]];
}
function stats(T) {
  const F = T.filter((t) => t.filled), w = F.filter((t) => t.won).length, [lo, hi] = wilson(w, F.length), [rl, rh] = boot(F);
  return { n: T.length, up: T.filter((t) => t.side === 'UP').length, f: F.length, fill: T.length ? F.length / T.length : null,
    winAll: T.length ? T.filter((t) => t.won).length / T.length : null, w, win: F.length ? w / F.length : null, lo, hi,
    be: F.length ? F.reduce((a, t) => a + cost(t.px), 0) / F.length : null,
    ret: F.length ? F.reduce((a, t) => a + (t.won ? 1 / cost(t.px) - 1 : -1), 0) / F.length : null, rl, rh,
    retAll: T.length ? T.reduce((a, t) => a + (t.won ? 1 / cost(t.ask) - 1 : -1), 0) / T.length : null, ra: boot(T, 4000, (t) => t.ask) };
}
const sgn = (x) => (x == null ? '—' : (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(1) + '%');
const HEAD = '| Variant | Triggers (Up/Down) | +1¢ fill rate | Won, all triggers | Won when filled (95% range) | Break-even (filled) | Return per $1, simulated fills (95% range) | Return per $1, every trigger at its ask (95% range) |\n|---|---|---|---|---|---|---|---|';
const line = (name, T) => { const s = stats(T); return `| ${name} | ${s.n} (${s.up}/${s.n - s.up}) | ${pct(s.fill)} | ${pct(s.winAll)} | ${s.f ? `${s.w}/${s.f} = ${pct(s.win)} (${pct(s.lo)}–${pct(s.hi)})` : '—'} | ${pct(s.be)} | ${sgn(s.ret)}${s.rl != null ? ` (${sgn(s.rl)} to ${sgn(s.rh)})` : ''} | ${sgn(s.retAll)}${s.ra[0] != null ? ` (${sgn(s.ra[0])} to ${sgn(s.ra[1])})` : ''} |`; };
const isIn = (t) => t.day >= SPLIT, days = [...new Set(usable.map((x) => ctDay(x.w.Ws)))].sort();
const out = [];
out.push(`# TV Divergence v3 candidates: offline backtest\n\nRecordings ${days[0]} to ${days.at(-1)} (CT). ${usable.length} windows with an outcome; ${W.length} have a start gap (source: ${SRC === 'candle' ? 'Coinbase candles everywhere' : 'the bot log where it has one, else Coinbase candles'}), and every variant runs on those ${W.length}. Fee ${FEE} × p(1−p). Out-of-sample: before ${SPLIT}. In-sample (where the fixes came from): ${SPLIT} on.\n`);
for (const [label, f] of [['Out-of-sample (independent): ' + days[0] + ' to the day before ' + SPLIT, (t) => !isIn(t)], ['In-sample (discovery: the live bets): ' + SPLIT + ' to ' + days.at(-1), isIn], ['All days', () => true]]) {
  out.push(`## ${label}\n\n${HEAD}\n${results.map((r) => line(r.name, r.trig.filter(f))).join('\n')}\n`);
}
// overlap: what each fix removes and adds relative to the live rule (all days)
const key = (t) => t.Ws;
const base = new Map(results[0].trig.map((t) => [key(t), t]));
out.push('## What each fix changes against the live rule (all days)\n\n| Variant | Live triggers kept | dropped (won when filled / filled) | new triggers (won when filled / filled) | same window, different side |\n|---|---|---|---|---|');
for (const r of results.slice(1)) {
  const m = new Map(r.trig.map((t) => [key(t), t]));
  const kept = [...base.keys()].filter((k) => m.has(k)), dropped = [...base.values()].filter((t) => !m.has(key(t))), added = r.trig.filter((t) => !base.has(key(t)));
  const flip = kept.filter((k) => m.get(k).side !== base.get(k).side).length;
  const fw = (T) => { const F = T.filter((t) => t.filled); return `${F.filter((t) => t.won).length} / ${F.length}`; };
  out.push(`| ${r.name} | ${kept.length} | ${dropped.length} (${fw(dropped)}) | ${added.length} (${fw(added)}) | ${flip} |`);
}
// gap check against the bot's log
if (opt.gaplog.length) {
  const diffs = [];
  for (const { w } of usable) { const c = candleGap(w); if (LOGGAP[w.Ws] != null && c != null) diffs.push(c - LOGGAP[w.Ws]); }
  diffs.sort((a, b) => a - b);
  const q = (p) => diffs[Math.floor(p * (diffs.length - 1))];
  out.push(`\n## Candle gap vs the bot's logged gap\n\n${diffs.length} windows have both. Candle − logged: median ${q(0.5)?.toFixed(2)}, 10th–90th percentile ${q(0.1)?.toFixed(2)} to ${q(0.9)?.toFixed(2)}, mean |difference| ${(diffs.reduce((a, x) => a + Math.abs(x), 0) / (diffs.length || 1)).toFixed(2)}.`);
}
const gaps = W.map((x) => x.gap).sort((a, b) => a - b), byDay = {};
for (const { w, gap } of W) (byDay[ctDay(w.Ws)] = byDay[ctDay(w.Ws)] || []).push(gap);
out.push('\n## Coinbase − BRTI start gap by day (as used)\n\n| Day (CT) | Windows | Median | Share below 0 |\n|---|---|---|---|');
for (const d of Object.keys(byDay).sort()) { const a = byDay[d].sort((x, y) => x - y); out.push(`| ${d} | ${a.length} | ${a[a.length >> 1] >= 0 ? '+' : '−'}$${Math.abs(a[a.length >> 1]).toFixed(2)} | ${pct(a.filter((x) => x < 0).length / a.length)} |`); }
out.push(`\nAll windows: median ${gaps[gaps.length >> 1].toFixed(2)}, ${pct(gaps.filter((x) => x < 0).length / gaps.length)} below 0.`);
const text = out.join('\n');
console.log(text);
if (opt.json) writeFileSync(opt.json, JSON.stringify(results.map((r) => ({ name: r.name, trig: r.trig }))));
