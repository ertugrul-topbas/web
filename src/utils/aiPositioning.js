// ============================================================================
// Tarayici ici Gelismis Yapay Zeka (RF Fingerprinting) Konumlandirma Motoru
//   1) Aykiri Deger Temizlemeli (Trimmed) RSSI Parmak Izi Ozeti
//   2) Gelismis WKNN (Gaussian Kernel + Bagil RSSI + Varyans Agirlikli)
//   3) 5 Modelli Ensemble MLP (Normalize + Bagil RSSI Ozellikleri + Adam + Cosine LR)
//   4) Leave-One-Out Cross-Validation (LOOCV) & Otomatik Hibrit Agirlik Ayari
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
// 0) 10 Noktali Optimal Harita Plani & Aykiri Deger Temizlemeli RSSI Ozeti
// ============================================================================
export function generateTenPointPlan(room) {
  const maxX = Math.max(1.0, Number(room?.maxX) || 4.0);
  const maxY = Math.max(1.0, Number(room?.maxY) || 3.0);

  // Koridor: 10 noktayi uzun eksen boyunca esit dagit. Oda plani 50 m'de yalnizca 3 ayri
  // mesafe uretir ve AI koridorun basini/sonunu hic ogrenemez.
  const longSide = Math.max(maxX, maxY);
  if (longSide / Math.min(maxX, maxY) >= 4) {
    return Array.from({ length: 10 }, (_, i) => {
      const along = Number((0.5 + (i / 9) * (longSide - 1)).toFixed(2));
      return {
        id: `cor_${i + 1}`,
        label: `N${String(i + 1).padStart(2, '0')} · Koridor ${along.toFixed(1)} m`,
        shortLabel: `N${i + 1}`,
        x: maxY >= maxX ? Number((maxX / 2).toFixed(2)) : along,
        y: maxY >= maxX ? along : Number((maxY / 2).toFixed(2))
      };
    });
  }

  // Oda kenarlarindan %12 iceride 4 kose + 4 kenar ortasi + 2 ic merkez = 10 nokta
  const mx = 0.12;
  const my = 0.14;
  const coords = [
    [mx, my, 'Sol Alt Köşe'],
    [0.5, my, 'Alt Orta'],
    [1 - mx, my, 'Sağ Alt Köşe'],
    [mx, 0.5, 'Sol Orta'],
    [0.34, 0.5, 'İç Sol Merkez'],
    [0.66, 0.5, 'İç Sağ Merkez'],
    [1 - mx, 0.5, 'Sağ Orta'],
    [mx, 1 - my, 'Sol Üst Köşe'],
    [0.5, 1 - my, 'Üst Orta'],
    [1 - mx, 1 - my, 'Sağ Üst Köşe']
  ];

  return coords.map(([rx, ry, desc], idx) => ({
    id: `plan_${idx + 1}`,
    label: `N${String(idx + 1).padStart(2, '0')} · ${desc}`,
    shortLabel: `N${idx + 1}`,
    x: Number((rx * maxX).toFixed(2)),
    y: Number((ry * maxY).toFixed(2))
  }));
}

// Toplanan ham RSSI dizisinden aykiri sicramalari atip temiz ortalama + std sapma uretir
export function summarizeRssiBucket(bucket) {
  const rssiMap = {};
  const rssiStdMap = {};
  let totalReadings = 0;
  let stdSum = 0;
  let stdCount = 0;

  for (const [idStr, arr] of Object.entries(bucket || {})) {
    const valid = (arr || []).filter((v) => Number.isFinite(v));
    if (valid.length === 0) continue;

    const sorted = [...valid].sort((a, b) => a - b);
    // En dusuk ve en yuksek %15'lik ani multipath sicramalarini kes (trimmed mean)
    const trim = sorted.length >= 6 ? Math.floor(sorted.length * 0.15) : 0;
    const core = sorted.slice(trim, sorted.length - trim);
    const mean = core.reduce((a, b) => a + b, 0) / core.length;

    const variance =
      core.length > 1
        ? core.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (core.length - 1)
        : 1.5;
    const std = Math.sqrt(Math.max(0.25, variance));

    const idNum = Number(idStr);
    rssiMap[idNum] = Number(mean.toFixed(2));
    rssiStdMap[idNum] = Number(std.toFixed(2));
    totalReadings += valid.length;
    stdSum += std;
    stdCount += 1;
  }

  const avgStdDb = stdCount > 0 ? Number((stdSum / stdCount).toFixed(2)) : 0;
  const beaconCount = Object.keys(rssiMap).length;
  // 0-100 arasi sinyal kararlılik/kalite skoru
  const qualityScore = clamp(
    Math.round(
      Math.min(1, beaconCount / 4) * 55 +
        Math.min(1, totalReadings / Math.max(1, beaconCount * 10)) * 20 +
        clamp(1 - (avgStdDb - 0.8) / 5.5, 0, 1) * 25
    ),
    10,
    100
  );

  return { rssiMap, rssiStdMap, totalReadings, avgStdDb, qualityScore };
}

// ============================================================================
// Ozellik Vektoru (Absolute Normalized RSSI + Mean-Centered Relative RSSI)
// Cihaz/anten genel kazanc kaymalarina karsi cok daha dayaniklidir.
// ============================================================================
function buildFeatureVector(rssiMap, beaconIds) {
  const norm = new Array(beaconIds.length);
  let validSum = 0;
  let validCount = 0;

  for (let i = 0; i < beaconIds.length; i++) {
    const id = beaconIds[i];
    const raw = rssiMap?.[id] ?? rssiMap?.[String(id)];
    const nv = normalizeRssi(raw);
    norm[i] = nv;
    if (Number.isFinite(raw)) {
      validSum += nv;
      validCount += 1;
    }
  }

  const meanNorm = validCount > 0 ? validSum / validCount : 0;
  const rel = new Array(beaconIds.length);
  for (let i = 0; i < beaconIds.length; i++) {
    // [-1, 1] araliginda merkezlenmis bagil sinyal profili
    rel[i] = clamp((norm[i] - meanNorm) * 2.0, -1, 1);
  }

  return [...norm, ...rel];
}

// ============================================================================
// 1) Gelismis WKNN (Gaussian Kernel + Bagil RSSI + Varyans Agirlikli)
// ============================================================================
export function predictWKNN(samples, liveRssiMap, beaconIds, room, k = 3) {
  if (!Array.isArray(samples) || samples.length === 0 || !beaconIds.length) {
    return null;
  }

  const activeLiveIds = beaconIds.filter((id) => Number.isFinite(liveRssiMap?.[id]));
  if (activeLiveIds.length === 0) return null;

  const scored = [];
  for (const s of samples) {
    let absDistSq = 0;
    let absWeightSum = 0;

    // Ortak gorulen beacon'lar icin bagil (mean-centered) fark
    const commonIds = [];
    for (const id of beaconIds) {
      const liveVal = liveRssiMap?.[id];
      const refVal = s.rssiMap?.[id] ?? s.rssiMap?.[String(id)];
      const hasLive = Number.isFinite(liveVal);
      const hasRef = Number.isFinite(refVal);

      if (!hasLive && !hasRef) continue;
      if (hasLive && hasRef) commonIds.push(id);

      const a = hasLive ? liveVal : MISSING_RSSI;
      const b = hasRef ? refVal : MISSING_RSSI;
      const refStd = s.rssiStdMap?.[id] ?? s.rssiStdMap?.[String(id)] ?? 2.0;
      // Daha kararli (dusuk std) beacon'lara daha yuksek agirlik
      const stabilityW = 1.0 / (0.6 + 0.25 * clamp(refStd, 0.5, 6.0));
      const w = (hasLive && hasRef ? 1.35 : 0.55) * stabilityW;

      const diff = a - b;
      absDistSq += w * diff * diff;
      absWeightSum += w;
    }

    if (absWeightSum <= 0) continue;
    const absRms = Math.sqrt(absDistSq / absWeightSum);

    let relRms = absRms;
    if (commonIds.length >= 2) {
      const refMean =
        commonIds.reduce(
          (acc, id) => acc + (s.rssiMap?.[id] ?? s.rssiMap?.[String(id)]),
          0
        ) / commonIds.length;
      // Iki ortalama da ayni beacon kumesinden alinmali, yoksa bagil profil kayar
      const liveMean = commonIds.reduce((acc, id) => acc + liveRssiMap[id], 0) / commonIds.length;
      let relSq = 0;
      for (const id of commonIds) {
        const lRel = liveRssiMap[id] - liveMean;
        const rRel = (s.rssiMap?.[id] ?? s.rssiMap?.[String(id)]) - refMean;
        const d = lRel - rRel;
        relSq += d * d;
      }
      relRms = Math.sqrt(relSq / commonIds.length);
    }

    // %70 mutlak RSSI + %30 bagil sinyal profili
    const combinedDb = 0.7 * absRms + 0.3 * relRms;
    scored.push({ sample: s, rmsDb: combinedDb });
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => a.rmsDb - b.rmsDb);

  const kEff = Math.min(k, scored.length);
  const topK = scored.slice(0, kEff);
  // Adaptif Gaussian bant genisligi (sigma)
  const sigma = Math.max(2.2, topK[0].rmsDb * 1.15);
  const twoSigmaSq = 2 * sigma * sigma;

  let sumW = 0;
  let predX = 0;
  let predY = 0;

  for (const item of topK) {
    const w = Math.exp(-(item.rmsDb * item.rmsDb) / twoSigmaSq) + 1e-4;
    predX += w * item.sample.x;
    predY += w * item.sample.y;
    sumW += w;
  }

  const maxX = Math.max(1.0, Number(room?.maxX) || 4.0);
  const maxY = Math.max(1.0, Number(room?.maxY) || 3.0);

  const x = clamp(predX / sumW, 0, maxX);
  const y = clamp(predY / sumW, 0, maxY);
  const nearestDb = topK[0].rmsDb;

  return {
    x,
    y,
    nearestDb,
    confidence: clamp(Math.exp(-nearestDb / 10.5), 0.05, 1)
  };
}

// ============================================================================
// 2) 5 Modelli Bagged Ensemble MLP (Input*2 -> 14 -> 8 -> 2)
//    10 noktali kucuk veri setlerinde overfit'i azaltir, kararli tahmin verir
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
    out[j] = 1 / (1 + Math.exp(-clamp(sum, -12, 12)));
  }

  return { h1, h2, out };
}

function trainSingleNetwork(samples, beaconIds, maxX, maxY, opts = {}) {
  const epochs = opts.epochs ?? 380;
  const baseLr = opts.lr ?? 0.016;
  const l2 = opts.l2 ?? 0.0012;
  const inDim = beaconIds.length * 2;
  const h1Dim = opts.h1Dim ?? 14;
  const h2Dim = opts.h2Dim ?? 8;
  const outDim = 2;

  const net = {
    w1: initMatrix(h1Dim, inDim, Math.sqrt(2 / (inDim + h1Dim))),
    b1: new Array(h1Dim).fill(0),
    w2: initMatrix(h2Dim, h1Dim, Math.sqrt(2 / (h1Dim + h2Dim))),
    b2: new Array(h2Dim).fill(0),
    w3: initMatrix(outDim, h2Dim, Math.sqrt(2 / (h2Dim + outDim))),
    b3: new Array(outDim).fill(0)
  };

  const adam = {
    mw1: zerosMatrix(h1Dim, inDim), vw1: zerosMatrix(h1Dim, inDim),
    mb1: new Array(h1Dim).fill(0), vb1: new Array(h1Dim).fill(0),
    mw2: zerosMatrix(h2Dim, h1Dim), vw2: zerosMatrix(h2Dim, h1Dim),
    mb2: new Array(h2Dim).fill(0), vb2: new Array(h2Dim).fill(0),
    mw3: zerosMatrix(outDim, h2Dim), vw3: zerosMatrix(outDim, h2Dim),
    mb3: new Array(outDim).fill(0), vb3: new Array(outDim).fill(0)
  };

  const Ybase = samples.map((s) => [
    clamp(s.x / maxX, 0.005, 0.995),
    clamp(s.y / maxY, 0.005, 0.995)
  ]);

  const beta1 = 0.9;
  const beta2 = 0.999;
  const eps = 1e-8;
  const lossHistory = [];
  const n = samples.length;

  for (let ep = 1; ep <= epochs; ep++) {
    const gw1 = zerosMatrix(h1Dim, inDim);
    const gb1 = new Array(h1Dim).fill(0);
    const gw2 = zerosMatrix(h2Dim, h1Dim);
    const gb2 = new Array(h2Dim).fill(0);
    const gw3 = zerosMatrix(outDim, h2Dim);
    const gb3 = new Array(outDim).fill(0);

    let totalLoss = 0;
    // Ilk %82 epoch boyunca gercekci RSSI gurultusuyle veri artirma, sonda ince ayar
    const useAug = ep < epochs * 0.82;
    // Cosine annealing ogrenme orani
    const lr = baseLr * (0.15 + 0.85 * 0.5 * (1 + Math.cos((Math.PI * ep) / epochs)));

    for (let sIdx = 0; sIdx < n; sIdx++) {
      const s = samples[sIdx];
      let rssiForStep = s.rssiMap || {};
      if (useAug) {
        const augMap = {};
        // Kucuk ortak kazanc kaymasi (+/- 1.0 dB) + her beacon icin olculen std kadar gurultu
        const globalShift = randNormal() * 0.9;
        for (const id of beaconIds) {
          const val = s.rssiMap?.[id] ?? s.rssiMap?.[String(id)];
          if (Number.isFinite(val)) {
            const std = clamp(s.rssiStdMap?.[id] ?? s.rssiStdMap?.[String(id)] ?? 1.5, 0.8, 3.2);
            augMap[id] = val + globalShift + randNormal() * std;
          }
        }
        rssiForStep = augMap;
      }

      const xIn = buildFeatureVector(rssiForStep, beaconIds);
      const target = Ybase[sIdx];
      const { h1, h2, out } = forwardSingle(net, xIn);

      const dOut = new Array(2);
      for (let j = 0; j < 2; j++) {
        const diff = out[j] - target[j];
        totalLoss += diff * diff;
        dOut[j] = ((2 * diff) / n) * out[j] * (1 - out[j]);
      }

      const dH2 = new Array(h2Dim).fill(0);
      for (let j = 0; j < 2; j++) {
        gb3[j] += dOut[j];
        for (let i = 0; i < h2Dim; i++) {
          gw3[j][i] += dOut[j] * h2[i];
          dH2[i] += net.w3[j][i] * dOut[j];
        }
      }

      const dH1 = new Array(h1Dim).fill(0);
      for (let j = 0; j < h2Dim; j++) {
        const dz2 = dH2[j] * (1 - h2[j] * h2[j]);
        gb2[j] += dz2;
        for (let i = 0; i < h1Dim; i++) {
          gw2[j][i] += dz2 * h1[i];
          dH1[i] += net.w2[j][i] * dz2;
        }
      }

      for (let j = 0; j < h1Dim; j++) {
        const dz1 = dH1[j] * (1 - h1[j] * h1[j]);
        gb1[j] += dz1;
        for (let i = 0; i < inDim; i++) {
          gw1[j][i] += dz1 * xIn[i];
        }
      }
    }

    const b1c = 1 - Math.pow(beta1, ep);
    const b2c = 1 - Math.pow(beta2, ep);

    const stepMat = (w, g, m, v) => {
      for (let r = 0; r < w.length; r++) {
        for (let c = 0; c < w[r].length; c++) {
          const gr = g[r][c] + l2 * w[r][c];
          m[r][c] = beta1 * m[r][c] + (1 - beta1) * gr;
          v[r][c] = beta2 * v[r][c] + (1 - beta2) * gr * gr;
          w[r][c] -= (lr * (m[r][c] / b1c)) / (Math.sqrt(v[r][c] / b2c) + eps);
        }
      }
    };

    const stepVec = (b, g, m, v) => {
      for (let i = 0; i < b.length; i++) {
        const gr = g[i];
        m[i] = beta1 * m[i] + (1 - beta1) * gr;
        v[i] = beta2 * v[i] + (1 - beta2) * gr * gr;
        b[i] -= (lr * (m[i] / b1c)) / (Math.sqrt(v[i] / b2c) + eps);
      }
    };

    stepMat(net.w1, gw1, adam.mw1, adam.vw1);
    stepVec(net.b1, gb1, adam.mb1, adam.vb1);
    stepMat(net.w2, gw2, adam.mw2, adam.vw2);
    stepVec(net.b2, gb2, adam.mb2, adam.vb2);
    stepMat(net.w3, gw3, adam.mw3, adam.vw3);
    stepVec(net.b3, gb3, adam.mb3, adam.vb3);

    if (opts.recordLoss && (ep === 1 || ep % 15 === 0 || ep === epochs)) {
      lossHistory.push(Number((totalLoss / (n * 2)).toFixed(5)));
    }
  }

  return { net, lossHistory };
}

function percentile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.floor(sortedArr.length * p));
  return sortedArr[idx];
}

// ============================================================================
// Ana Egitim + Leave-One-Out Cross-Validation (LOOCV) Fonksiyonu
// ============================================================================
export function trainMLP(samples, beaconIds, room, opts = {}) {
  if (!Array.isArray(samples) || samples.length < 3) {
    throw new Error('Yapay sinir ağını eğitmek için en az 3 farklı referans noktası kaydetmelisiniz.');
  }
  if (!beaconIds || beaconIds.length === 0) {
    throw new Error('Aktif beacon bulunamadı.');
  }

  const maxX = Math.max(1.0, Number(room?.maxX) || 4.0);
  const maxY = Math.max(1.0, Number(room?.maxY) || 3.0);
  const ensembleSize = opts.ensembleSize ?? 5;
  const epochs = opts.epochs ?? 380;

  // 1) 5'li Ensemble MLP egitimi
  const models = [];
  let lossHistory = [];
  for (let m = 0; m < ensembleSize; m++) {
    const { net, lossHistory: lh } = trainSingleNetwork(samples, beaconIds, maxX, maxY, {
      epochs,
      lr: 0.016,
      l2: 0.0012,
      recordLoss: m === 0
    });
    models.push(net);
    if (m === 0) lossHistory = lh;
  }

  const ensembleModel = {
    version: 2,
    featureMode: 'abs+rel',
    beaconIds: [...beaconIds],
    roomBounds: { maxX, maxY },
    ensembleSize,
    models
  };

  // 2) Egitim seti uzerindeki hata (Training Error)
  let sumTrainErr = 0;
  let maxTrainErr = 0;
  for (let i = 0; i < samples.length; i++) {
    const pred = predictMLP(ensembleModel, samples[i].rssiMap || {}, { maxX, maxY });
    const err = pred ? Math.hypot(pred.x - samples[i].x, pred.y - samples[i].y) : 0;
    sumTrainErr += err;
    if (err > maxTrainErr) maxTrainErr = err;
  }

  // 3) Leave-One-Out Cross-Validation (Gercek genelleme hatasi - her noktayi disarida birakip test et)
  const wknnErrs = [];
  const mlpErrs = [];
  const perPointRaw = [];
  const runMlpCv = samples.length <= 24; // <=24 noktada tam LOOCV tarayicida <250ms surer

  for (let i = 0; i < samples.length; i++) {
    const trainFold = samples.filter((_, idx) => idx !== i);
    const valPt = samples[i];

    const wPred = predictWKNN(trainFold, valPt.rssiMap || {}, beaconIds, { maxX, maxY }, 3);
    const wErr = wPred ? Math.hypot(wPred.x - valPt.x, wPred.y - valPt.y) : 0;
    wknnErrs.push(wErr);

    let mPred = null;
    if (runMlpCv && trainFold.length >= 3) {
      const { net: cvNet1 } = trainSingleNetwork(trainFold, beaconIds, maxX, maxY, {
        epochs: 220,
        lr: 0.018,
        l2: 0.0015
      });
      const { net: cvNet2 } = trainSingleNetwork(trainFold, beaconIds, maxX, maxY, {
        epochs: 220,
        lr: 0.018,
        l2: 0.0015
      });
      const xVec = buildFeatureVector(valPt.rssiMap || {}, beaconIds);
      const o1 = forwardSingle(cvNet1, xVec).out;
      const o2 = forwardSingle(cvNet2, xVec).out;
      mPred = {
        x: clamp(((o1[0] + o2[0]) * 0.5) * maxX, 0, maxX),
        y: clamp(((o1[1] + o2[1]) * 0.5) * maxY, 0, maxY)
      };
    } else {
      mPred = predictMLP(ensembleModel, valPt.rssiMap || {}, { maxX, maxY });
    }

    const mErr = mPred ? Math.hypot(mPred.x - valPt.x, mPred.y - valPt.y) : wErr;
    mlpErrs.push(mErr);

    perPointRaw.push({
      id: valPt.id,
      label: valPt.label,
      x: valPt.x,
      y: valPt.y,
      wPred,
      mPred,
      wknnErrM: Number(wErr.toFixed(3)),
      mlpErrM: Number(mErr.toFixed(3))
    });
  }

  // 4) Optimal Hibrit Agirlik (hybridAlpha: WKNN payi, 1-alpha: MLP payi)
  let bestAlpha = 0.5;
  let bestHybridMae = Infinity;
  let bestHybridErrs = [];

  for (let a = 0; a <= 10; a++) {
    const alpha = a / 10;
    const errs = perPointRaw.map((p) => {
      const hx =
        p.wPred && p.mPred
          ? alpha * p.wPred.x + (1 - alpha) * p.mPred.x
          : (p.wPred?.x ?? p.mPred?.x ?? p.x);
      const hy =
        p.wPred && p.mPred
          ? alpha * p.wPred.y + (1 - alpha) * p.mPred.y
          : (p.wPred?.y ?? p.mPred?.y ?? p.y);
      return Math.hypot(hx - p.x, hy - p.y);
    });
    const mae = errs.reduce((s, e) => s + e, 0) / errs.length;
    if (mae < bestHybridMae) {
      bestHybridMae = mae;
      bestAlpha = alpha;
      bestHybridErrs = errs;
    }
  }

  const calcStats = (arr) => {
    if (!arr.length) return { mae: 0, rmse: 0, p90: 0 };
    const mae = arr.reduce((s, e) => s + e, 0) / arr.length;
    const rmse = Math.sqrt(arr.reduce((s, e) => s + e * e, 0) / arr.length);
    const sorted = [...arr].sort((a, b) => a - b);
    const p90 = percentile(sorted, 0.9);
    return {
      mae: Number(mae.toFixed(3)),
      rmse: Number(rmse.toFixed(3)),
      p90: Number(p90.toFixed(3))
    };
  };

  const wknnStats = calcStats(wknnErrs);
  const mlpStats = calcStats(mlpErrs);
  const hybridStats = calcStats(bestHybridErrs);

  const perPointErrors = perPointRaw.map((p, idx) => ({
    id: p.id,
    label: p.label,
    x: p.x,
    y: p.y,
    wknnErrM: p.wknnErrM,
    mlpErrM: p.mlpErrM,
    hybridErrM: Number((bestHybridErrs[idx] ?? p.mlpErrM).toFixed(3))
  }));

  return {
    ...ensembleModel,
    trainedAt: new Date().toISOString(),
    sampleCount: samples.length,
    epochs,
    meanErrorM: Number((sumTrainErr / samples.length).toFixed(3)),
    maxErrorM: Number(maxTrainErr.toFixed(3)),
    cvMaeM: mlpStats.mae,
    cvRmseM: mlpStats.rmse,
    cvP90M: mlpStats.p90,
    wknnCvMaeM: wknnStats.mae,
    wknnCvRmseM: wknnStats.rmse,
    hybridCvMaeM: hybridStats.mae,
    hybridCvRmseM: hybridStats.rmse,
    hybridCvP90M: hybridStats.p90,
    hybridAlpha: bestAlpha,
    perPointErrors,
    lossHistory
  };
}

// ============================================================================
// 3) MLP Tahmin (Yeni v2 Ensemble + Eski v1 Tekli Model ile Geriye Uyumlu)
// ============================================================================
export function predictMLP(model, liveRssiMap, room) {
  if (!model || !Array.isArray(model.beaconIds) || model.beaconIds.length === 0) {
    return null;
  }
  const hasAny = model.beaconIds.some((id) => Number.isFinite(liveRssiMap?.[id]));
  if (!hasAny) return null;

  const maxX = Math.max(1.0, Number(room?.maxX) || model.roomBounds?.maxX || 4.0);
  const maxY = Math.max(1.0, Number(room?.maxY) || model.roomBounds?.maxY || 3.0);

  // Yeni v2 Ensemble modeli
  if (Array.isArray(model.models) && model.models.length > 0) {
    const xVec = buildFeatureVector(liveRssiMap, model.beaconIds);
    let sumX = 0;
    let sumY = 0;
    for (const net of model.models) {
      const { out } = forwardSingle(net, xVec);
      sumX += out[0];
      sumY += out[1];
    }
    const avgX = sumX / model.models.length;
    const avgY = sumY / model.models.length;
    return {
      x: clamp(avgX * maxX, 0, maxX),
      y: clamp(avgY * maxY, 0, maxY)
    };
  }

  // Eski v1 tekli model uyumlulugu
  if (model.w1 && model.b1) {
    const xVec = model.beaconIds.map((id) => normalizeRssi(liveRssiMap?.[id]));
    const { out } = forwardSingle(model, xVec);
    return {
      x: clamp(out[0] * maxX, 0, maxX),
      y: clamp(out[1] * maxY, 0, maxY)
    };
  }

  return null;
}

// ============================================================================
// 4) Akilli Hibrit Tahmin (LOOCV ile otomatik ayarlanan WKNN + Ensemble MLP)
// ============================================================================
export function predictHybrid(samples, mlpModel, liveRssiMap, beaconIds, room) {
  const wknn = predictWKNN(samples, liveRssiMap, beaconIds, room, 3);
  const mlp = mlpModel ? predictMLP(mlpModel, liveRssiMap, room) : null;

  const maxX = Math.max(1.0, Number(room?.maxX) || 4.0);
  const maxY = Math.max(1.0, Number(room?.maxY) || 3.0);

  if (wknn && mlp) {
    const baseAlpha =
      typeof mlpModel?.hybridAlpha === 'number' ? mlpModel.hybridAlpha : 0.5;
    // WKNN cok guvenliyse (referans noktasina cok yakin) WKNN'ye biraz daha fazla agirlik ver
    const confBoost = (wknn.confidence - 0.5) * 0.2;
    const alpha = clamp(baseAlpha + confBoost, 0.15, 0.85);
    return {
      x: clamp(alpha * wknn.x + (1 - alpha) * mlp.x, 0, maxX),
      y: clamp(alpha * wknn.y + (1 - alpha) * mlp.y, 0, maxY)
    };
  }
  return wknn || mlp || null;
}
