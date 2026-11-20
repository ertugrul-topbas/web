// Tarayici ici gercek zamanli BLE Konumlandirma Motoru
// (alici.ino'daki 5'li Medyan + 1D Kalman + 2D Agirlikli Multilaterasyon algoritmasinin JS uyarlamasi)

export const DEFAULT_BEACONS_CONFIG = {
  1: { id: 1, name: 'TUBITAK_B01', x: 0.0, y: 0.0, z: 1.0, enabled: true },
  2: { id: 2, name: 'TUBITAK_B02', x: 4.0, y: 3.0, z: 1.0, enabled: true },
  3: { id: 3, name: 'TUBITAK_B03', x: 0.0, y: 3.0, z: 1.0, enabled: true },
  4: { id: 4, name: 'TUBITAK_B04', x: 4.0, y: 0.0, z: 1.0, enabled: false }
};

const MEDIAN_WINDOW = 5;
const KALMAN_Q = 0.04;
const KALMAN_R = 6.0;
const POS_SMOOTH_ALPHA = 0.35;
const ROOM_MIN_X = 0.0;
const ROOM_MAX_X = 4.0;
const ROOM_MIN_Y = 0.0;
const ROOM_MAX_Y = 3.0;
const FIXED_Z = 1.0;
const MAX_VALID_DIST = 6.5;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function median(arr) {
  if (!arr.length) return -85;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export class BrowserPositioningEngine {
  constructor(txPower1m = -76.0, pathLossN = 2.25) {
    this.txPower1m = txPower1m;
    this.pathLossN = pathLossN;
    this.beacons = {};
    this.hasEstPos = false;
    this.estX = 1.33;
    this.estY = 2.0;

    for (const [id, cfg] of Object.entries(DEFAULT_BEACONS_CONFIG)) {
      this.beacons[id] = {
        ...cfg,
        rssiBuf: [],
        hasData: false,
        rssiFiltered: null,
        kalmanP: 1.0,
        distance: null,
        lastSeen: 0
      };
    }
  }

  rssiToDistance(rssi) {
    const ratio = (this.txPower1m - rssi) / (10.0 * this.pathLossN);
    return clamp(Math.pow(10, ratio), 0.1, MAX_VALID_DIST);
  }

  ingestReading(id, rssi) {
    if (!Number.isFinite(rssi) || rssi > -25 || rssi < -105) return null;

    if (!this.beacons[id]) {
      // 4..10 arasi yeni beacon gelirse otomatik ekle
      this.beacons[id] = {
        id,
        name: `TUBITAK_B${String(id).padStart(2, '0')}`,
        x: 2.0,
        y: 1.5,
        z: FIXED_Z,
        enabled: true,
        rssiBuf: [],
        hasData: false,
        rssiFiltered: null,
        kalmanP: 1.0,
        distance: null,
        lastSeen: 0
      };
    }

    const b = this.beacons[id];
    if (!b.enabled) return null;

    // 1) 5'li Medyan Filtresi
    b.rssiBuf.push(rssi);
    if (b.rssiBuf.length > MEDIAN_WINDOW) b.rssiBuf.shift();
    const rssiMed = median(b.rssiBuf);

    // 2) 1D Kalman Filtresi
    if (!b.hasData) {
      b.rssiFiltered = rssiMed;
      b.kalmanP = 1.0;
      b.hasData = true;
    } else {
      const pPred = b.kalmanP + KALMAN_Q;
      const K = pPred / (pPred + KALMAN_R);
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
      (b) => b.enabled && b.hasData && now - b.lastSeen <= 7000
    );

    const outBeacons = {};
    for (const b of Object.values(this.beacons)) {
      if (!b.enabled) continue;
      outBeacons[b.id] = {
        id: b.id,
        name: b.name,
        x: b.x,
        y: b.y,
        z: b.z,
        rssi: b.rssiFiltered,
        distance: b.distance,
        lastSeen: b.lastSeen
      };
    }

    if (active.length === 0) {
      return {
        beacons: outBeacons,
        receiver: { x: this.estX, y: this.estY, z: FIXED_Z, activeCount: 0, valid: false }
      };
    }

    // Baslangic: Agirlikli merkez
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

    if (active.length >= 3) {
      if (this.hasEstPos) {
        px = 0.5 * px + 0.5 * this.estX;
        py = 0.5 * py + 0.5 * this.estY;
      }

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

        px = clamp(px + stepX, ROOM_MIN_X, ROOM_MAX_X);
        py = clamp(py + stepY, ROOM_MIN_Y, ROOM_MAX_Y);

        if (Math.abs(stepX) + Math.abs(stepY) < 1e-3) break;
      }
    } else {
      px = clamp(px, ROOM_MIN_X, ROOM_MAX_X);
      py = clamp(py, ROOM_MIN_Y, ROOM_MAX_Y);
    }

    if (!this.hasEstPos) {
      this.estX = px;
      this.estY = py;
      this.hasEstPos = true;
    } else {
      this.estX = POS_SMOOTH_ALPHA * px + (1 - POS_SMOOTH_ALPHA) * this.estX;
      this.estY = POS_SMOOTH_ALPHA * py + (1 - POS_SMOOTH_ALPHA) * this.estY;
    }

    return {
      beacons: outBeacons,
      receiver: {
        x: this.estX,
        y: this.estY,
        z: FIXED_Z,
        activeCount: active.length,
        valid: true
      }
    };
  }
}
