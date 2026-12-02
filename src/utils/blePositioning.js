// ============================================================================
// Tarayici ici gercek zamanli 2 Katmanli BLE Konumlandirma Motoru
//   Katman 1: 5'li Medyan + 1D RSSI Kalman Filtresi (her beacon icin)
//   Katman 2: 2D Sabit-Hiz (Constant-Velocity) Kalman Filtresi [x, y, vx, vy]
// ============================================================================

export const DEFAULT_ROOM = {
  maxX: 4.0,
  maxY: 3.0,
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
  1:  { id: 1,  name: 'TUBITAK_B01', x: 0.0, y: 0.0, z: 1.0, enabled: true },
  2:  { id: 2,  name: 'TUBITAK_B02', x: 4.0, y: 3.0, z: 1.0, enabled: true },
  3:  { id: 3,  name: 'TUBITAK_B03', x: 0.0, y: 3.0, z: 1.0, enabled: true },
  4:  { id: 4,  name: 'TUBITAK_B04', x: 4.0, y: 0.0, z: 1.0, enabled: true },
  5:  { id: 5,  name: 'TUBITAK_B05', x: 2.0, y: 0.0, z: 1.0, enabled: false },
  6:  { id: 6,  name: 'TUBITAK_B06', x: 2.0, y: 3.0, z: 1.0, enabled: false },
  7:  { id: 7,  name: 'TUBITAK_B07', x: 0.0, y: 1.5, z: 1.0, enabled: false },
  8:  { id: 8,  name: 'TUBITAK_B08', x: 4.0, y: 1.5, z: 1.0, enabled: false },
  9:  { id: 9,  name: 'TUBITAK_B09', x: 2.0, y: 1.5, z: 1.0, enabled: false },
  10: { id: 10, name: 'TUBITAK_B10', x: 1.0, y: 1.0, z: 1.0, enabled: false }
};

const MEDIAN_WINDOW = 5;
const MAX_RSSI_STEP_DB = 11.0; // Tek pakette ani multipath sicramalarini sinirla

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

  _updateAxis(s, zMeas, dt) {
    // 1) Predict: x_k|k-1 = F * x_k-1,  P_k|k-1 = F * P * F^T + Q
    const posPred = s.pos + s.vel * dt;
    // Yavas hiz sonumleme (dururken sifir drift icin)
    const velPred = s.vel * Math.exp(-0.6 * dt);

    const dt2 = dt * dt;
    const dt3 = dt2 * dt;
    const dt4 = dt3 * dt;

    const p00 = s.p00 + dt * (s.p10 + s.p01) + dt2 * s.p11 + 0.25 * dt4 * this.q;
    const p01 = s.p01 + dt * s.p11 + 0.5 * dt3 * this.q;
    const p10 = s.p10 + dt * s.p11 + 0.5 * dt3 * this.q;
    const p11 = s.p11 + dt2 * this.q;

    // 2) Update: y = z - H*x_pred (H = [1, 0])
    const innov = zMeas - posPred;
    const S = p00 + this.r;
    const k0 = p00 / S;
    const k1 = p10 / S;

    s.pos = posPred + k0 * innov;
    s.vel = clamp(velPred + k1 * innov, -3.5, 3.5); // Insan yurume hizi siniri

    s.p00 = Math.max(1e-4, (1 - k0) * p00);
    s.p01 = (1 - k0) * p01;
    s.p10 = p10 - k1 * p00;
    s.p11 = Math.max(1e-4, p11 - k1 * p01);
  }

  update(measX, measY, nowMs = Date.now(), bounds = DEFAULT_ROOM) {
    if (!this.initialized) {
      this.sx = { pos: measX, vel: 0, p00: this.r, p01: 0, p10: 0, p11: 0.5 };
      this.sy = { pos: measY, vel: 0, p00: this.r, p01: 0, p10: 0, p11: 0.5 };
      this.lastTimeMs = nowMs;
      this.initialized = true;
    } else {
      const dt = clamp((nowMs - this.lastTimeMs) / 1000, 0.05, 2.5);
      this.lastTimeMs = nowMs;
      this._updateAxis(this.sx, measX, dt);
      this._updateAxis(this.sy, measY, dt);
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
      (b) => b.enabled && b.hasData && now - b.lastSeen <= 7500
    );

    const outBeacons = {};
    for (const b of Object.values(this.beacons)) {
      outBeacons[b.id] = {
        id: b.id,
        name: b.name,
        x: b.x,
        y: b.y,
        z: b.z,
        enabled: b.enabled,
        rssi: b.rssiFiltered,
        rssiRaw: b.rssiRaw,
        distance: b.distance,
        batteryPercent: b.batteryPercent,
        batteryVoltage: b.batteryVoltage,
        lastSeen: b.lastSeen
      };
    }

    if (active.length === 0) {
      return {
        beacons: outBeacons,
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

    // 1) Agirlikli merkez (baslangic noktasi)
    let sumW = 0;
    let cx = 0;
    let cy = 0;
    for (const b of active) {
      const w = 1.0 / (b.distance * b.distance + 0.25);
      cx += w * b.x;
      cy += w * b.y;
      sumW += w;
    }
    let px = cx / sumW;
    let py = cy / sumW;

    // 2) 2D Agirlikli Gauss-Newton Multilaterasyon (Ham konum olcumu)
    if (active.length >= 3) {
      const lambda = 0.25;
      for (let iter = 0; iter < 20; iter++) {
        let h00 = lambda;
        let h01 = 0;
        let h11 = lambda;
        let g0 = 0;
        let g1 = 0;

        for (const b of active) {
          const dx = px - b.x;
          const dy = py - b.y;
          const dist = Math.max(1e-4, Math.hypot(dx, dy));
          const err = dist - b.distance;
          const w = 1.0 / (b.distance * b.distance + 0.35);

          const jx = dx / dist;
          const jy = dy / dist;

          h00 += w * jx * jx;
          h01 += w * jx * jy;
          h11 += w * jy * jy;

          g0 -= w * jx * err;
          g1 -= w * jy * err;
        }

        const det = h00 * h11 - h01 * h01;
        if (Math.abs(det) < 1e-6) break;

        const stepX = (h11 * g0 - h01 * g1) / det;
        const stepY = (-h01 * g0 + h00 * g1) / det;

        px = clamp(px + stepX, 0, this.room.maxX);
        py = clamp(py + stepY, 0, this.room.maxY);

        if (Math.abs(stepX) + Math.abs(stepY) < 1e-3) break;
      }
    } else {
      px = clamp(px, 0, this.room.maxX);
      py = clamp(py, 0, this.room.maxY);
    }

    this.lastRawPos = { x: px, y: py };

    // 3) Katman 2: 2D Konum-Hiz Kalman Filtresi
    const kf = this.kalman2D.update(px, py, now, this.room);
    const outX = this.rf.posKalmanEnabled ? kf.x : px;
    const outY = this.rf.posKalmanEnabled ? kf.y : py;

    return {
      beacons: outBeacons,
      receiver: {
        x: outX,
        y: outY,
        rawX: px,
        rawY: py,
        vx: kf.vx,
        vy: kf.vy,
        speed: kf.speed,
        uncertainty: kf.uncertainty,
        z: this.room.fixedZ,
        activeCount: active.length,
        valid: true
      }
    };
  }
}
