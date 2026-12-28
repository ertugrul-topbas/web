// ============================================================================
// Tarayici ici gercek zamanli 2 Katmanli BLE Konumlandirma Motoru
//   Katman 1: 3'lu Medyan + 1D RSSI Kalman Filtresi (her beacon icin; gosterge ve AI girdisi)
//   Olcum   : Son 0.5 sn'nin ham paketlerinden izgara uzerinde en olasi konum
//   Katman 2: 2D Sabit-Hiz (Constant-Velocity) Kalman Filtresi [x, y, vx, vy]
// ============================================================================

export const DEFAULT_ROOM = {
  maxX: 2.45,
  maxY: 40.0,
  fixedZ: 1.0
};

export const DEFAULT_RF_CONFIG = {
  txPower1m: -64.0,
  pathLossN: 2.35,
  rssiKalmanQ: 0.25,
  rssiKalmanR: 2.0,
  posKalmanEnabled: true,
  posKalmanQ: 0.55,     // Surec gurultusu (hizli yurume tepkisi)
  posKalmanR: 0.25      // Olcum gurultusu (dengeli yumusatma)
};

export const DEFAULT_BEACONS_CONFIG = {
  1:  { id: 1,  name: 'TUBITAK_B01', x: 2.45, y: 0.00, z: 1.0, enabled: true },
  2:  { id: 2,  name: 'TUBITAK_B02', x: 2.45, y: 9.41, z: 1.0, enabled: true },
  3:  { id: 3,  name: 'TUBITAK_B03', x: 2.45, y: 18.82, z: 1.0, enabled: true },
  4:  { id: 4,  name: 'TUBITAK_B04', x: 2.45, y: 28.23, z: 1.0, enabled: true },
  5:  { id: 5,  name: 'TUBITAK_B05', x: 0.00, y: 4.44, z: 1.0, enabled: true },
  6:  { id: 6,  name: 'TUBITAK_B06', x: 0.0,  y: 0.0,   z: 1.0, enabled: false },
  7:  { id: 7,  name: 'TUBITAK_B07', x: 0.00, y: 15.28, z: 1.0, enabled: true },
  8:  { id: 8,  name: 'TUBITAK_B08', x: 0.00, y: 26.28, z: 1.0, enabled: true },
  9:  { id: 9,  name: 'TUBITAK_B09', x: 0.00, y: 36.63, z: 1.0, enabled: true },
  10: { id: 10, name: 'TUBITAK_B10', x: 1.22, y: 25.0,  z: 1.0, enabled: false }
};

const MEDIAN_WINDOW = 3;
const MAX_RSSI_STEP_DB = 11.0; // Tek pakette ani multipath sicramalarini sinirla

// Bu sureden uzun duyulmayan beacon'in eski RSSI'si konumu geride tutar
export const BEACON_STALE_MS = 4000;
// Her paket konuma tam bir kez girer; paket basina cozmek ayni veriyi tekrar tekrar sayiyordu
const SOLVE_INTERVAL_MS = 500;
const SHADOW_VAR_DB2 = 25.0; // Golgeleme + model hatasi (ortalama ile azalmaz)
const PACKET_VAR_DB2 = 16.0; // Paket basina sonumleme
const PRIOR_VAR = 9.0;       // Kalman ongorusune eklenen pay (m^2)
const PRIOR_FLOOR = 1e-2;
const AI_WINDOW_MS = 1500; // Uzun pencere yururken AI modlarini geride birakir
const OFFSET_VAR_DB2 = 9.0;  // Pencere basina ortak kayma belirsizligi (telefon / govde)
const MAX_OFFSET_DB = 20.0;
const MAP_LENGTH_M = 3.0;    // Bir parmak izinin etkiledigi mesafe
const MAP_SHRINK = 0.3;      // Kayitsiz bolgede beacon'in ortalama sapmasina donus

// AI tahmininin olcum varyansi: oda kosegeninin %5'i kadar hata
export function aiMeasurementVar(room) {
  return (0.05 * Math.hypot(room.maxX, room.maxY)) ** 2;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function median(arr) {
  if (!arr.length) return -85;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// ============================================================================
// 2D Constant-Velocity Kalman Filter:
//   Durum vektoru: x = [px, py, vx, vy]^T
//   X ve Y eksenleri bagimsiz 2x2 bloklar halinde cozulur (hizli, kararli, sifir drift)
// ============================================================================
export class KalmanFilter2D {
  constructor(q = 0.25, r = 0.45) {
    this.q = q;
    this.r = r;
    this.initialized = false;
    this.lastTimeMs = 0;

    // [pos, vel] ve 2x2 kovaryans matrisi [p00, p01, p10, p11]
    this.sx = { pos: 0, vel: 0, p00: 1, p01: 0, p10: 0, p11: 1 };
    this.sy = { pos: 0, vel: 0, p00: 1, p01: 0, p10: 0, p11: 1 };
  }

  setParams(q, r) {
    this.q = Math.max(0.005, q);
    this.r = Math.max(0.01, r);
  }

  reset() {
    this.initialized = false;
    this.lastTimeMs = 0;
  }

  _updateAxis(s, zMeas, dt, r) {
    // 1) Predict: x_k|k-1 = F * x_k-1,  P_k|k-1 = F * P * F^T + Q
    const posPred = s.pos + s.vel * dt;
    // Yavas hiz sonumleme (dururken sifir drift icin)
    const velPred = s.vel * Math.exp(-0.1 * dt);

    const dt2 = dt * dt;
    const dt3 = dt2 * dt;
    const dt4 = dt3 * dt;

    const p00 = s.p00 + dt * (s.p10 + s.p01) + dt2 * s.p11 + 0.25 * dt4 * this.q;
    const p01 = s.p01 + dt * s.p11 + 0.5 * dt3 * this.q;
    const p10 = s.p10 + dt * s.p11 + 0.5 * dt3 * this.q;
    const p11 = s.p11 + dt2 * this.q;

    // 2) Update: y = z - H*x_pred (H = [1, 0])
    const innov = zMeas - posPred;
    const S = p00 + r;
    const k0 = p00 / S;
    const k1 = p10 / S;

    s.pos = posPred + k0 * innov;
    s.vel = clamp(velPred + k1 * innov, -3.5, 3.5); // Insan yurume hizi siniri

    s.p00 = Math.max(1e-4, (1 - k0) * p00);
    s.p01 = (1 - k0) * p01;
    s.p10 = p10 - k1 * p00;
    s.p11 = Math.max(1e-4, p11 - k1 * p01);
  }

  // Bir sonraki olcumden once beklenen konum ve belirsizligi
  predict(nowMs) {
    if (!this.initialized) return null;
    const dt = clamp((nowMs - this.lastTimeMs) / 1000, 0, 2.5);
    const axis = (s) => ({
      pos: s.pos + s.vel * dt,
      varPos: s.p00 + 2 * dt * s.p01 + dt * dt * s.p11 + 0.25 * dt ** 4 * this.q
    });
    return { x: axis(this.sx), y: axis(this.sy) };
  }

  // varX/varY verilirse olcumun kendi belirsizligi kullanilir; R ayari onu olcekler
  update(measX, measY, nowMs = Date.now(), bounds = DEFAULT_ROOM, varX = null, varY = varX) {
    const scale = this.r / DEFAULT_RF_CONFIG.posKalmanR;
    const rx = varX === null ? this.r : varX * scale;
    const ry = varY === null ? this.r : varY * scale;
    if (!this.initialized) {
      this.sx = { pos: measX, vel: 0, p00: rx, p01: 0, p10: 0, p11: 0.5 };
      this.sy = { pos: measY, vel: 0, p00: ry, p01: 0, p10: 0, p11: 0.5 };
      this.lastTimeMs = nowMs;
      this.initialized = true;
    } else {
      const dt = clamp((nowMs - this.lastTimeMs) / 1000, 0, 2.5);
      this.lastTimeMs = nowMs;
      this._updateAxis(this.sx, measX, dt, rx);
      this._updateAxis(this.sy, measY, dt, ry);
      this.sx.pos = clamp(this.sx.pos, 0, bounds.maxX);
      this.sy.pos = clamp(this.sy.pos, 0, bounds.maxY);
    }

    // 1-sigma belirsizlik yaricapi (metre)
    const uncertainty = Math.sqrt(Math.max(0.01, (this.sx.p00 + this.sy.p00) / 2));

    return {
      x: this.sx.pos,
      y: this.sy.pos,
      vx: this.sx.vel,
      vy: this.sy.vel,
      speed: Math.hypot(this.sx.vel, this.sy.vel),
      uncertainty
    };
  }
}

export class BrowserPositioningEngine {
  constructor(rfConfig = DEFAULT_RF_CONFIG, room = DEFAULT_ROOM, beaconsConfig = DEFAULT_BEACONS_CONFIG) {
    this.rf = { ...DEFAULT_RF_CONFIG, ...rfConfig };
    this.room = { ...DEFAULT_ROOM, ...room };
    this.beacons = {};
    this.kalman2D = new KalmanFilter2D(this.rf.posKalmanQ, this.rf.posKalmanR);
    this.lastRawPos = { x: this.room.maxX / 2, y: this.room.maxY / 2 };
    this.rssiOffset = 0; // Telefonun kalibrasyona gore ortak dB kaymasi (canli ogrenilir)
    this.lastSolveMs = 0;
    this.lastReceiver = null;
    this.fingerprints = []; // Dolu ise beklenen RSSI egitim noktalarindan ogrenilir

    this.applyBeaconsConfig(beaconsConfig);
  }

  updateConfig(rfConfig, room, beaconsConfig) {
    if (rfConfig) {
      this.rf = { ...this.rf, ...rfConfig };
      this.kalman2D.setParams(this.rf.posKalmanQ, this.rf.posKalmanR);
    }
    if (room) {
      this.room = { ...this.room, ...room };
    }
    if (beaconsConfig) {
      this.applyBeaconsConfig(beaconsConfig);
    }
  }

  applyBeaconsConfig(beaconsConfig) {
    for (const [idStr, cfg] of Object.entries(beaconsConfig)) {
      const id = Number(idStr);
      const prev = this.beacons[id];
      this.beacons[id] = {
        id,
        name: cfg.name || `TUBITAK_B${String(id).padStart(2, '0')}`,
        x: Number(cfg.x) || 0,
        y: Number(cfg.y) || 0,
        z: Number(cfg.z) || this.room.fixedZ,
        enabled: Boolean(cfg.enabled),
        rssiBuf: prev ? prev.rssiBuf : [],
        pending: prev ? prev.pending : [],
        recent: prev ? prev.recent : [],
        hasData: prev ? prev.hasData : false,
        rssiRaw: prev ? prev.rssiRaw : null,
        rssiFiltered: prev ? prev.rssiFiltered : null,
        kalmanP: prev ? prev.kalmanP : 1.0,
        distance: prev ? prev.distance : null,
        batteryPercent: prev ? prev.batteryPercent : null,
        batteryVoltage: prev ? prev.batteryVoltage : null,
        lastSeen: prev ? prev.lastSeen : 0
      };
    }
  }

  rssiToDistance(rssi) {
    const maxDiag = Math.hypot(this.room.maxX, this.room.maxY) * 1.35;
    const ratio = (this.rf.txPower1m - rssi) / (10.0 * this.rf.pathLossN);
    return clamp(Math.pow(10, ratio), 0.1, Math.max(6.5, maxDiag));
  }

  ingestReading(id, rssi, battery = null) {
    if (!Number.isFinite(rssi) || rssi > -15 || rssi < -110) return null;

    if (!this.beacons[id]) {
      this.beacons[id] = {
        id,
        name: `TUBITAK_B${String(id).padStart(2, '0')}`,
        x: this.room.maxX / 2,
        y: this.room.maxY / 2,
        z: this.room.fixedZ,
        enabled: true,
        rssiBuf: [],
        pending: [],
        recent: [],
        hasData: false,
        rssiRaw: null,
        rssiFiltered: null,
        kalmanP: 1.0,
        distance: null,
        batteryPercent: null,
        batteryVoltage: null,
        lastSeen: 0
      };
    }

    const b = this.beacons[id];
    if (!b.enabled) return null;

    if (battery && typeof battery.percent === 'number') {
      b.batteryPercent = clamp(Math.round(battery.percent), 0, 100);
      if (typeof battery.voltage === 'number') {
        b.batteryVoltage = battery.voltage;
      }
    }

    b.rssiRaw = rssi;
    b.pending.push(rssi);
    b.recent.push({ t: Date.now(), rssi });

    // Ani RSSI sicrama kapisi (Outlier / Jump Gate):
    // Tek pakette aniden +15 / -15 dBm sicrayan yansima gurultusunu yumusat
    let gatedRssi = rssi;
    if (b.hasData && Number.isFinite(b.rssiFiltered)) {
      const delta = rssi - b.rssiFiltered;
      if (Math.abs(delta) > MAX_RSSI_STEP_DB) {
        gatedRssi = b.rssiFiltered + Math.sign(delta) * MAX_RSSI_STEP_DB;
      }
    }

    // Katman 1: 5'li Medyan + 1D RSSI Kalman Filtresi
    b.rssiBuf.push(gatedRssi);
    if (b.rssiBuf.length > MEDIAN_WINDOW) b.rssiBuf.shift();
    const rssiMed = median(b.rssiBuf);

    if (!b.hasData) {
      b.rssiFiltered = rssiMed;
      b.kalmanP = 1.0;
      b.hasData = true;
    } else {
      const pPred = b.kalmanP + this.rf.rssiKalmanQ;
      const K = pPred / (pPred + this.rf.rssiKalmanR);
      b.rssiFiltered = b.rssiFiltered + K * (rssiMed - b.rssiFiltered);
      b.kalmanP = (1.0 - K) * pPred;
    }

    b.distance = this.rssiToDistance(b.rssiFiltered);
    b.lastSeen = Date.now();
    return this.computeState();
  }

  computeState() {
    const now = Date.now();
    const active = Object.values(this.beacons).filter(
      (b) => b.enabled && b.hasData && now - b.lastSeen <= BEACON_STALE_MS
    );

    const outBeacons = {};
    for (const b of Object.values(this.beacons)) {
      b.recent = b.recent.filter((p) => now - p.t <= AI_WINDOW_MS);
      outBeacons[b.id] = {
        id: b.id,
        name: b.name,
        x: b.x,
        y: b.y,
        z: b.z,
        enabled: b.enabled,
        rssi: b.rssiFiltered,
        rssiRaw: b.rssiRaw,
        // AI girdisi: zaman penceresi, paket hizi dusunce geride kalmaz
        rssiAvg: b.recent.length
          ? b.recent.reduce((sum, p) => sum + p.rssi, 0) / b.recent.length
          : null,
        distance: b.distance,
        batteryPercent: b.batteryPercent,
        batteryVoltage: b.batteryVoltage,
        lastSeen: b.lastSeen
      };
    }

    if (active.length === 0) {
      return {
        beacons: outBeacons,
        updated: false,
        receiver: {
          x: this.lastRawPos.x,
          y: this.lastRawPos.y,
          rawX: this.lastRawPos.x,
          rawY: this.lastRawPos.y,
          vx: 0,
          vy: 0,
          speed: 0,
          uncertainty: 0.6,
          z: this.room.fixedZ,
          activeCount: 0,
          valid: false
        }
      };
    }

    if (this.lastReceiver && now - this.lastSolveMs < SOLVE_INTERVAL_MS) {
      return {
        beacons: outBeacons,
        updated: false,
        receiver: { ...this.lastReceiver, activeCount: active.length }
      };
    }
    this.lastSolveMs = now;

    const fix = this.solvePosition(this.kalman2D.predict(now));
    const { x: px, y: py } = fix;
    this.lastRawPos = { x: px, y: py };

    // 3) Katman 2: 2D Konum-Hiz Kalman Filtresi
    const kf = this.kalman2D.update(px, py, now, this.room, fix.varX, fix.varY);
    const outX = this.rf.posKalmanEnabled ? kf.x : px;
    const outY = this.rf.posKalmanEnabled ? kf.y : py;

    this.lastReceiver = {
      x: outX,
      y: outY,
      rawX: px,
      rawY: py,
      rawVarX: fix.varX,
      rawVarY: fix.varY,
      vx: kf.vx,
      vy: kf.vy,
      speed: kf.speed,
      uncertainty: kf.uncertainty,
      z: this.room.fixedZ,
      activeCount: active.length,
      valid: true
    };
    return { beacons: outBeacons, updated: true, receiver: this.lastReceiver };
  }

  modelRssi(b, x, y) {
    const d = Math.max(0.5, Math.hypot(x - b.x, y - b.y));
    return this.rf.txPower1m - 10 * this.rf.pathLossN * Math.log10(d);
  }

  // Ogrenilmis RSSI haritasi: yol kaybi modelinin egitim noktalarindaki hatasini
  // cekirdek regresyonuyla ara konumlara yayar (beacon/anten farki + koridor yansimalari)
  learnCorrection(b) {
    const pts = [];
    for (const f of this.fingerprints) {
      const rssi = f.rssiMap?.[b.id];
      if (Number.isFinite(rssi)) pts.push({ x: f.x, y: f.y, r: rssi - this.modelRssi(b, f.x, f.y) });
    }
    if (pts.length === 0) return () => 0;
    const mean = pts.reduce((s, p) => s + p.r, 0) / (pts.length + 0.5);
    return (x, y) => {
      let sw = MAP_SHRINK;
      let sr = MAP_SHRINK * mean;
      for (const p of pts) {
        const w = Math.exp(-0.5 * ((x - p.x) ** 2 + (y - p.y) ** 2) / MAP_LENGTH_M ** 2);
        sw += w;
        sr += w * p.r;
      }
      return sr / sw;
    };
  }

  // Son cozumden beri gelen paketlere gore izgaradaki her noktanin olasiligi -> ortalama + varyans.
  // RSSI dB olarak karsilastirilir: uzak beacon'in 3 dB hatasi metrelerce mesafe hatasina donusmez.
  solvePosition(prior) {
    const obs = [];
    for (const b of Object.values(this.beacons)) {
      if (b.enabled && b.pending.length > 0) {
        const mean = b.pending.reduce((s, v) => s + v, 0) / b.pending.length;
        obs.push({ b, mean, correction: this.learnCorrection(b), w: 1 / (SHADOW_VAR_DB2 + PACKET_VAR_DB2 / b.pending.length) });
      }
      b.pending = [];
    }

    const { maxX, maxY } = this.room;
    const nx = clamp(Math.ceil(maxX / 0.25), 4, 40);
    const ny = clamp(Math.ceil(maxY / 0.25), 4, 240);
    const sumW = obs.reduce((s, o) => s + o.w, 0) + 1 / OFFSET_VAR_DB2;

    const cells = [];
    let best = Infinity;
    for (let i = 0; i <= nx; i++) {
      for (let j = 0; j <= ny; j++) {
        const x = (i / nx) * maxX;
        const y = (j / ny) * maxY;
        let sr = 0;
        let srr = 0;
        for (const { b, mean, correction, w } of obs) {
          const r = mean - this.rssiOffset - this.modelRssi(b, x, y) - correction(x, y);
          sr += w * r;
          srr += w * r * r;
        }
        const offset = sr / sumW; // Bu hucre icin en uygun ortak dB kaymasi
        let cost = srr - sr * offset;
        if (prior) {
          // Gevsek on bilgi uzak ikinci tepeleri eler; taban deger yanlis yere kilitlenmeyi onler
          const e =
            (x - prior.x.pos) ** 2 / (prior.x.varPos + PRIOR_VAR) +
            (y - prior.y.pos) ** 2 / (prior.y.varPos + PRIOR_VAR);
          cost -= 2 * Math.log(Math.exp(-0.5 * e) + PRIOR_FLOOR);
        }
        if (cost < best) best = cost;
        cells.push({ x, y, cost, offset });
      }
    }

    let p = 0;
    let mx = 0;
    let my = 0;
    let mo = 0;
    let xx = 0;
    let yy = 0;
    for (const c of cells) {
      const l = Math.exp(-0.5 * (c.cost - best));
      p += l;
      mx += l * c.x;
      my += l * c.y;
      mo += l * c.offset;
      xx += l * c.x * c.x;
      yy += l * c.y * c.y;
    }
    const x = mx / p;
    const y = my / p;

    // Tek-iki beacon'la ya da son beacon'in otesinde kayma ile mesafe ayirt edilemez;
    // orada ogrenilirse donuste konum koridorun ucuna kilitlenir
    if (obs.length >= 3 && obs.some((o) => o.b.y >= y) && obs.some((o) => o.b.y <= y)) {
      this.rssiOffset = clamp(this.rssiOffset + 0.3 * (mo / p), -MAX_OFFSET_DB, MAX_OFFSET_DB);
    }
    return {
      x,
      y,
      varX: Math.max(0.05, xx / p - x * x),
      varY: Math.max(0.05, yy / p - y * y)
    };
  }
}
