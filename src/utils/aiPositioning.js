// ============================================================================
// Tarayici ici Yapay Zeka (RF Fingerprinting) Konumlandirma Motoru
//   1) WKNN (Agirlikli K-En Yakin Komsu) — az ornekle bile aninda kararli tahmin
//   2) MLP (2 Gizli Katmanli Yapay Sinir Agi + Adam Optimizer + Veri Artirma)
//   3) Hibrit Mod (WKNN + MLP birlesimi)
// ============================================================================

export const MISSING_RSSI = -105.0;
const RSSI_MIN = -105.0;
const RSSI_MAX = -40.0;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function normalizeRssi(rssi) {
  const val = Number.isFinite(rssi) ? rssi : MISSING_RSSI;
  return clamp((val - RSSI_MIN) / (RSSI_MAX - RSSI_MIN), 0, 1);
}

// ============================================================================
// 1) WKNN (Weighted K-Nearest Neighbors)
// ============================================================================
export function predictWKNN(samples, liveRssiMap, beaconIds, room, k = 3) {
  if (!Array.isArray(samples) || samples.length === 0 || !beaconIds.length) {
    return null;
  }

  // En az 1 canli beacon sinyali olmali
  const activeLiveIds = beaconIds.filter((id) => Number.isFinite(liveRssiMap[id]));
  if (activeLiveIds.length === 0) return null;

  const scored = [];
  for (const s of samples) {
    let distSq = 0;
    let weightSum = 0;

    for (const id of beaconIds) {
      const liveVal = liveRssiMap[id];
      const refVal = s.rssiMap?.[id] ?? s.rssiMap?.[String(id)];
      const hasLive = Number.isFinite(liveVal);
      const hasRef = Number.isFinite(refVal);

      if (!hasLive && !hasRef) continue;

      const a = hasLive ? liveVal : MISSING_RSSI;
      const b = hasRef ? refVal : MISSING_RSSI;
      // Hem canli hem referansta gorulen beacon daha guvenilir (1.2x agirlik)
      const w = hasLive && hasRef ? 1.2 : 0.6;
      const diff = a - b;
      distSq += w * diff * diff;
      weightSum += w;
    }

    if (weightSum <= 0) continue;
    const rmsDb = Math.sqrt(distSq / weightSum);
    scored.push({ sample: s, rmsDb });
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => a.rmsDb - b.rmsDb);

  const topK = scored.slice(0, Math.min(k, scored.length));
  let sumW = 0;
  let predX = 0;
  let predY = 0;

  for (const item of topK) {
    // Ters kare agirlik (en yakin parmak izi en baskin)
    const w = 1.0 / (item.rmsDb * item.rmsDb + 0.5);
    predX += w * item.sample.x;
    predY += w * item.sample.y;
    sumW += w;
  }

  const x = clamp(predX / sumW, 0, room.maxX);
  const y = clamp(predY / sumW, 0, room.maxY);
  const nearestDb = topK[0].rmsDb;

  return {
    x,
    y,
    nearestDb,
    confidence: clamp(1 - nearestDb / 20, 0.05, 1)
  };
}

// ============================================================================
// 2) 2 Gizli Katmanli Yapay Sinir Agi (MLP: Input -> 16 -> 10 -> 2)
//    Tarayicida ~100ms icinde Adam optimizasyonu ile egitilir
// ============================================================================
function randNormal() {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function initMatrix(rows, cols, scale) {
  const m = new Array(rows);
  for (let r = 0; r < rows; r++) {
    m[r] = new Array(cols);
    for (let c = 0; c < cols; c++) {
      m[r][c] = randNormal() * scale;
    }
  }
  return m;
}

function zerosMatrix(rows, cols) {
  return Array.from({ length: rows }, () => new Array(cols).fill(0));
}

function forwardSingle(net, xVec) {
  const { w1, b1, w2, b2, w3, b3 } = net;
  const h1Len = b1.length;
  const h2Len = b2.length;

  const h1 = new Array(h1Len);
  for (let j = 0; j < h1Len; j++) {
    let sum = b1[j];
    const row = w1[j];
    for (let i = 0; i < xVec.length; i++) sum += row[i] * xVec[i];
    h1[j] = Math.tanh(sum);
  }

  const h2 = new Array(h2Len);
  for (let j = 0; j < h2Len; j++) {
    let sum = b2[j];
    const row = w2[j];
    for (let i = 0; i < h1Len; i++) sum += row[i] * h1[i];
    h2[j] = Math.tanh(sum);
  }

  const out = new Array(2);
  for (let j = 0; j < 2; j++) {
    let sum = b3[j];
    const row = w3[j];
    for (let i = 0; i < h2Len; i++) sum += row[i] * h2[i];
    // Sigmoid ile [0, 1] oda sinirlari icinde yumusak cikis
    out[j] = 1 / (1 + Math.exp(-clamp(sum, -12, 12)));
  }

  return { h1, h2, out };
}

export function trainMLP(samples, beaconIds, room, opts = {}) {
  if (!Array.isArray(samples) || samples.length < 3) {
    throw new Error('Yapay sinir ağını eğitmek için en az 3 farklı referans noktası kaydetmelisiniz.');
  }
  if (!beaconIds || beaconIds.length === 0) {
    throw new Error('Aktif beacon bulunamadı.');
  }

  const epochs = opts.epochs ?? 450;
  const lr = opts.lr ?? 0.018;
  const inDim = beaconIds.length;
  const h1Dim = 16;
  const h2Dim = 10;
  const outDim = 2;

  const maxX = Math.max(1.0, Number(room?.maxX) || 4.0);
  const maxY = Math.max(1.0, Number(room?.maxY) || 3.0);

  // Xavier baslatma
  const net = {
    beaconIds: [...beaconIds],
    roomBounds: { maxX, maxY },
    w1: initMatrix(h1Dim, inDim, Math.sqrt(2 / (inDim + h1Dim))),
    b1: new Array(h1Dim).fill(0),
    w2: initMatrix(h2Dim, h1Dim, Math.sqrt(2 / (h1Dim + h2Dim))),
    b2: new Array(h2Dim).fill(0),
    w3: initMatrix(outDim, h2Dim, Math.sqrt(2 / (h2Dim + outDim))),
    b3: new Array(outDim).fill(0)
  };

  // Adam momentum & varyans durumlari
  const adam = {
    mw1: zerosMatrix(h1Dim, inDim), vw1: zerosMatrix(h1Dim, inDim),
    mb1: new Array(h1Dim).fill(0), vb1: new Array(h1Dim).fill(0),
    mw2: zerosMatrix(h2Dim, h1Dim), vw2: zerosMatrix(h2Dim, h1Dim),
    mb2: new Array(h2Dim).fill(0), vb2: new Array(h2Dim).fill(0),
    mw3: zerosMatrix(outDim, h2Dim), vw3: zerosMatrix(outDim, h2Dim),
    mb3: new Array(outDim).fill(0), vb3: new Array(outDim).fill(0)
  };

  // Egitim verisini hazirla
  const Xbase = samples.map((s) =>
    beaconIds.map((id) => normalizeRssi(s.rssiMap?.[id] ?? s.rssiMap?.[String(id)]))
  );
  const Ybase = samples.map((s) => [
    clamp(s.x / maxX, 0.005, 0.995),
    clamp(s.y / maxY, 0.005, 0.995)
  ]);

  const beta1 = 0.9;
  const beta2 = 0.999;
  const eps = 1e-8;
  const l2 = 0.0004; // Hafif regularization (overfit onleyici)
  const lossHistory = [];

  for (let ep = 1; ep <= epochs; ep++) {
    const gw1 = zerosMatrix(h1Dim, inDim);
    const gb1 = new Array(h1Dim).fill(0);
    const gw2 = zerosMatrix(h2Dim, h1Dim);
    const gb2 = new Array(h2Dim).fill(0);
    const gw3 = zerosMatrix(outDim, h2Dim);
    const gb3 = new Array(outDim).fill(0);

    let totalLoss = 0;
    const n = Xbase.length;
    // Son 60 epoch'ta gurultusuz ince ayar, oncesinde +-1.3 dBm RSSI veri artirma
    const noiseStd = ep < epochs - 60 ? 1.3 / (RSSI_MAX - RSSI_MIN) : 0;

    for (let sIdx = 0; sIdx < n; sIdx++) {
      const xIn = noiseStd > 0
        ? Xbase[sIdx].map((v) => clamp(v + randNormal() * noiseStd, 0, 1))
        : Xbase[sIdx];
      const target = Ybase[sIdx];

      const { h1, h2, out } = forwardSingle(net, xIn);

      // Cikis hatasi (MSE + sigmoid turevi)
      const dOut = new Array(2);
      for (let j = 0; j < 2; j++) {
        const diff = out[j] - target[j];
        totalLoss += diff * diff;
        dOut[j] = (2 * diff / n) * out[j] * (1 - out[j]);
      }

      // Katman 3 gradyanlari
      const dH2 = new Array(h2Dim).fill(0);
      for (let j = 0; j < 2; j++) {
        gb3[j] += dOut[j];
        for (let i = 0; i < h2Dim; i++) {
          gw3[j][i] += dOut[j] * h2[i];
          dH2[i] += net.w3[j][i] * dOut[j];
        }
      }

      // Katman 2 gradyanlari (tanh turevi: 1 - h2^2)
      const dH1 = new Array(h1Dim).fill(0);
      for (let j = 0; j < h2Dim; j++) {
        const dz2 = dH2[j] * (1 - h2[j] * h2[j]);
        gb2[j] += dz2;
        for (let i = 0; i < h1Dim; i++) {
          gw2[j][i] += dz2 * h1[i];
          dH1[i] += net.w2[j][i] * dz2;
        }
      }

      // Katman 1 gradyanlari
      for (let j = 0; j < h1Dim; j++) {
        const dz1 = dH1[j] * (1 - h1[j] * h1[j]);
        gb1[j] += dz1;
        for (let i = 0; i < inDim; i++) {
          gw1[j][i] += dz1 * xIn[i];
        }
      }
    }

    // Adam guncelleme yardimcisi
    const b1c = 1 - Math.pow(beta1, ep);
    const b2c = 1 - Math.pow(beta2, ep);

    const stepMat = (w, g, m, v) => {
      for (let r = 0; r < w.length; r++) {
        for (let c = 0; c < w[r].length; c++) {
          const gr = g[r][c] + l2 * w[r][c];
          m[r][c] = beta1 * m[r][c] + (1 - beta1) * gr;
          v[r][c] = beta2 * v[r][c] + (1 - beta2) * gr * gr;
          w[r][c] -= lr * (m[r][c] / b1c) / (Math.sqrt(v[r][c] / b2c) + eps);
        }
      }
    };

    const stepVec = (b, g, m, v) => {
      for (let i = 0; i < b.length; i++) {
        const gr = g[i];
        m[i] = beta1 * m[i] + (1 - beta1) * gr;
        v[i] = beta2 * v[i] + (1 - beta2) * gr * gr;
        b[i] -= lr * (m[i] / b1c) / (Math.sqrt(v[i] / b2c) + eps);
      }
    };

    stepMat(net.w1, gw1, adam.mw1, adam.vw1);
    stepVec(net.b1, gb1, adam.mb1, adam.vb1);
    stepMat(net.w2, gw2, adam.mw2, adam.vw2);
    stepVec(net.b2, gb2, adam.mb2, adam.vb2);
    stepMat(net.w3, gw3, adam.mw3, adam.vw3);
    stepVec(net.b3, gb3, adam.mb3, adam.vb3);

    if (ep === 1 || ep % 15 === 0 || ep === epochs) {
      lossHistory.push(Number((totalLoss / (n * 2)).toFixed(5)));
    }
  }

  // Egitim sonrasi gercek metre bazli hata metrikleri
  let sumErrM = 0;
  let maxErrM = 0;
  for (let i = 0; i < samples.length; i++) {
    const { out } = forwardSingle(net, Xbase[i]);
    const px = out[0] * maxX;
    const py = out[1] * maxY;
    const err = Math.hypot(px - samples[i].x, py - samples[i].y);
    sumErrM += err;
    if (err > maxErrM) maxErrM = err;
  }

  return {
    ...net,
    trainedAt: new Date().toISOString(),
    sampleCount: samples.length,
    epochs,
    meanErrorM: Number((sumErrM / samples.length).toFixed(3)),
    maxErrorM: Number(maxErrM.toFixed(3)),
    lossHistory
  };
}

export function predictMLP(model, liveRssiMap, room) {
  if (!model || !Array.isArray(model.beaconIds) || model.beaconIds.length === 0) {
    return null;
  }
  const hasAny = model.beaconIds.some((id) => Number.isFinite(liveRssiMap[id]));
  if (!hasAny) return null;

  const xVec = model.beaconIds.map((id) => normalizeRssi(liveRssiMap[id]));
  const { out } = forwardSingle(model, xVec);

  const maxX = Math.max(1.0, Number(room?.maxX) || model.roomBounds?.maxX || 4.0);
  const maxY = Math.max(1.0, Number(room?.maxY) || model.roomBounds?.maxY || 3.0);

  return {
    x: clamp(out[0] * maxX, 0, maxX),
    y: clamp(out[1] * maxY, 0, maxY)
  };
}

export function predictHybrid(samples, mlpModel, liveRssiMap, beaconIds, room) {
  const wknn = predictWKNN(samples, liveRssiMap, beaconIds, room, 3);
  const mlp = mlpModel ? predictMLP(mlpModel, liveRssiMap, room) : null;

  if (wknn && mlp) {
    return {
      x: clamp(0.5 * wknn.x + 0.5 * mlp.x, 0, room.maxX),
      y: clamp(0.5 * wknn.y + 0.5 * mlp.y, 0, room.maxY)
    };
  }
  return mlp || wknn || null;
}
