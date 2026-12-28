// 40 m koridorda yuruyus simulasyonu: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateTenPointPlan } from '../src/utils/aiPositioning.js';
import {
  BrowserPositioningEngine,
  DEFAULT_BEACONS_CONFIG,
  DEFAULT_RF_CONFIG
} from '../src/utils/blePositioning.js';

const ROOM = { maxX: 2.45, maxY: 40, fixedZ: 1 };
const BEACONS = Object.fromEntries(
  Object.entries(DEFAULT_BEACONS_CONFIG).filter(([, b]) => b.enabled)
);

// Tekrarlanabilir rastgele sayi
function rng(seed) {
  let s = seed;
  const u = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s + 0.5) / 4294967296;
  };
  return { u, n: () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()) };
}

// Son beacon'a (36.63 m) kadar yurur; otesinde konumu sinirlayan beacon yok, hata buyur.
// 5 sn dur -> 1.2 m/s ile sona yuru -> 8 sn dur. Telefon ve govde etkisi: ortak dB kaymasi.
export function walk({ seed = 1, hz = 4, offset = 0, n = 2.35, rangeDbm = -92, bias = {}, fingerprints = [], beacons = BEACONS, end = 36.63, turnAt = Infinity } = {}) {
  const r = rng(seed);
  const eng = new BrowserPositioningEngine(DEFAULT_RF_CONFIG, ROOM, beacons);
  eng.fingerprints = fingerprints;
  const shadow = {};
  const realNow = Date.now;
  let now = 1_700_000_000_000;
  Date.now = () => now;
  const out = [];
  try {
    const dt = 0.05;
    for (let t = 0; t < (turnAt < 46 ? turnAt + 30 : 46); t += dt) {
      now += dt * 1000;
      const y = Math.min(end, Math.max(0, (t - 5) * 1.2)) - Math.max(0, t - turnAt) * 1.2;
      let res = null;
      for (const b of Object.values(beacons)) {
        // Yavas degisen golgeleme (3 dB) + paket basina sonumleme (3.5 dB)
        shadow[b.id] = (shadow[b.id] ?? r.n() * 3) * 0.98 + r.n() * 3 * Math.sqrt(1 - 0.98 ** 2);
        if (r.u() > hz * dt) continue;
        const d = Math.max(0.5, Math.hypot(1.22 - b.x, y - b.y));
        const rssi = Math.round(-64 + offset + (bias[b.id] ?? 0) - 10 * n * Math.log10(d) + shadow[b.id] + r.n() * 3.5);
        if (rssi < rangeDbm) continue;
        res = eng.ingestReading(b.id, rssi) || res;
      }
      if (res) out.push({ t, y, est: res.receiver.y });
    }
  } finally {
    Date.now = realNow;
  }
  const errs = out.filter((p) => p.t > 3).map((p) => Math.abs(p.est - p.y)).sort((a, b) => a - b);
  let back = 0;
  let jump = 0;
  for (let i = 1; i < out.length; i++) {
    const d = out[i].est - out[i - 1].est;
    const half = out.findLast((p) => p.t <= out[i].t - 0.5);
    if (out[i].t > 6 && out[i].y < end) back += Math.max(0, -d);
    if (out[i].t > 3 && half) jump = Math.max(jump, Math.abs(out[i].est - half.est));
  }
  const mid = out.find((p) => p.y >= 20);
  return {
    mae: errs.reduce((a, b) => a + b, 0) / errs.length,
    p95: errs[Math.floor(errs.length * 0.95)],
    back,
    jump,
    mid: mid.est,
    end: out.at(-1).est
  };
}

const SCENARIOS = {
  normal: {},
  'zayif telefon (-10 dB)': { offset: -10 },
  'guclu telefon (+8 dB)': { offset: 8 },
  'seyrek paket (1 Hz)': { hz: 1 },
  'koridor n=1.8': { n: 1.8 }
};

for (const [name, opts] of Object.entries(SCENARIOS)) {
  test(`koridor yuruyusu: ${name}`, () => {
    const runs = Array.from({ length: 20 }, (_, i) => walk({ ...opts, seed: i * 7919 + 1 }));
    const avg = (k) => runs.reduce((s, r) => s + r[k], 0) / runs.length;
    const m = Object.fromEntries(Object.keys(runs[0]).map((k) => [k, +avg(k).toFixed(2)]));
    console.log(name, JSON.stringify(m), 'maxJump', Math.max(...runs.map((r) => r.jump)).toFixed(2));
    assert.ok(m.mae < 2.5, `ortalama hata ${m.mae} m`);
    assert.ok(m.p95 < 5, `p95 hata ${m.p95} m`);
    assert.ok(Math.abs(m.mid - 20) < 3, `ortada ${m.mid} m gosteriyor`);
    assert.ok(m.back < 3, `geri kayma ${m.back} m`);
    assert.ok(m.jump < 3, `0.5 sn icinde ziplama ${m.jump} m`);
  });
}

test('son beacon otesinden donuste konum uca kilitlenmez', () => {
  const { 9: _, ...beacons } = BEACONS; // B09'suz: 28 m'den sonrasi acik uc
  for (let i = 0; i < 20; i++) {
    const { end } = walk({ beacons, n: 2, offset: -10, end: 40, turnAt: 42, seed: i * 7919 + 1 });
    assert.ok(Math.abs(end - 4) < 6, `4 m'de ${end} m gosteriyor`);
  }
});

test('AI plani koridorun tamamini kapsar, oda plani degismez', () => {
  const ys = generateTenPointPlan(ROOM).map((p) => p.y);
  assert.equal(new Set(ys).size, 10);
  assert.ok(ys[0] < 1 && ys[9] > 39);
  assert.equal(generateTenPointPlan({ maxX: 4, maxY: 3 })[0].id, 'plan_1');
});

test('AI haritasi beacon farklarini ogrenir', () => {
  const bias = { 1: 5, 2: -6, 3: 4, 4: -5, 5: -4, 7: 6, 8: -5, 9: 4 };
  const fingerprints = generateTenPointPlan(ROOM).map((p) => ({
    ...p,
    rssiMap: Object.fromEntries(
      Object.values(BEACONS).map((b) => {
        const d = Math.max(0.5, Math.hypot(p.x - b.x, p.y - b.y));
        return [b.id, -64 + bias[b.id] - 23.5 * Math.log10(d)];
      })
    )
  }));
  const mae = (opts) =>
    Array.from({ length: 10 }, (_, i) => walk({ bias, ...opts, seed: i * 7919 + 1 }).mae)
      .reduce((a, b) => a + b, 0) / 10;
  const plain = mae({});
  const learned = mae({ fingerprints });
  console.log('AI haritasi', learned.toFixed(2), 'haritasiz', plain.toFixed(2));
  assert.ok(learned < 1.5 && learned < plain * 0.85);
});
