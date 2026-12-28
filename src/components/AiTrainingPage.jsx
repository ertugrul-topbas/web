import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Crosshair,
  Download,
  Upload,
  Trash2,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Radio,
  Play,
  Bluetooth,
  Grid3X3,
  RefreshCw,
  Award,
  Clock
} from 'lucide-react';
import CartesianMap from './CartesianMap.jsx';
import { generateTenPointPlan, summarizeRssiBucket } from '../utils/aiPositioning.js';

// Mobil klavyede rahat silme ve nokta/virgul destekleyen koordinat kutusu
function DecimalInput({ value, min = 0, max = 100, onCommit, className = '' }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(String(value));
    }
  }, [value, focused]);

  const handleChange = (e) => {
    const raw = e.target.value;
    if (!/^[0-9]*[.,]?[0-9]*$/.test(raw)) return;
    setText(raw);
    if (raw === '' || raw === '.' || raw === ',' || raw.endsWith('.') || raw.endsWith(',')) return;
    const num = parseFloat(raw.replace(',', '.'));
    if (Number.isFinite(num)) {
      onCommit(Math.max(min, Math.min(max, num)));
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const num = parseFloat(text.replace(',', '.'));
    if (Number.isFinite(num)) {
      const clamped = Math.max(min, Math.min(max, num));
      onCommit(clamped);
      setText(String(clamped));
    } else {
      setText(String(value));
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      onFocus={(e) => {
        setFocused(true);
        e.target.select();
      }}
      onChange={handleChange}
      onBlur={handleBlur}
      className={className}
    />
  );
}

function LossSparkline({ history = [] }) {
  if (!history || history.length < 2) return null;
  const maxL = Math.max(...history, 1e-4);
  const minL = Math.min(...history, 0);
  const span = Math.max(1e-5, maxL - minL);
  const w = 180;
  const h = 42;
  const pts = history
    .map((val, idx) => {
      const x = (idx / (history.length - 1)) * (w - 8) + 4;
      const y = h - 4 - ((val - minL) / span) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-10 w-full max-w-[190px] rounded-lg border border-slate-800 bg-slate-950/80">
      <polyline
        fill="none"
        stroke="#c084fc"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
}

function getQualityBadge(score) {
  if (score >= 80) return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
  if (score >= 55) return 'border-amber-500/40 bg-amber-500/10 text-amber-300';
  return 'border-rose-500/40 bg-rose-500/10 text-rose-300';
}

export default function AiTrainingPage({
  room,
  floorPlan,
  beacons,
  receiver,
  fingerprints,
  mlpModel,
  positioningMode,
  onChangePositioningMode,
  onAddFingerprint,
  onDeleteFingerprint,
  onClearFingerprints,
  onTrainMlp,
  onExportDataset,
  onImportDataset,
  phoneBleActive,
  onTogglePhoneBle,
  demoMode,
  onToggleDemo
}) {
  const [targetX, setTargetX] = useState(() => Number((room.maxX / 2).toFixed(2)));
  const [targetY, setTargetY] = useState(() => Number((room.maxY / 2).toFixed(2)));
  const [label, setLabel] = useState('');
  const [activePlanId, setActivePlanId] = useState(null);
  const [showPlanGrid, setShowPlanGrid] = useState(true);
  const [sampleSec, setSampleSec] = useState(5);
  const [isSampling, setIsSampling] = useState(false);
  const [sampleProgress, setSampleProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  const beaconsRef = useRef(beacons);
  const importInputRef = useRef(null);

  useEffect(() => {
    beaconsRef.current = beacons;
  }, [beacons]);

  // Oda degisirse hedef koordinati sinir icinde tut
  useEffect(() => {
    setTargetX((prev) => Math.min(prev, room.maxX));
    setTargetY((prev) => Math.min(prev, room.maxY));
  }, [room.maxX, room.maxY]);

  // Oda boyutuna gore otomatik 10 noktali optimal kapsama plani
  const tenPointPlan = useMemo(() => {
    const raw = generateTenPointPlan(room);
    return raw.map((pt) => {
      const matched = fingerprints.find(
        (fp) => fp.planId === pt.id || Math.hypot(fp.x - pt.x, fp.y - pt.y) < 0.08
      );
      return { ...pt, done: Boolean(matched), fpId: matched?.id || null };
    });
  }, [room.maxX, room.maxY, fingerprints]);

  const completedPlanCount = tenPointPlan.filter((p) => p.done).length;
  const activeBeacons = beacons.filter((b) => b.active && Number.isFinite(b.rssi));

  const perPointErrorMap = useMemo(() => {
    const map = {};
    for (const item of mlpModel?.perPointErrors || []) {
      map[item.id] = item;
    }
    return map;
  }, [mlpModel]);

  const selectPlanPoint = (pt) => {
    setTargetX(pt.x);
    setTargetY(pt.y);
    setLabel(pt.label);
    setActivePlanId(pt.id);
    setErrorMsg(null);
  };

  // Secilen sure (3 veya 5 sn) boyunca canli RSSI orneklerini toplayip aykiri degerleri eleyerek kaydet
  const handleStartSampling = () => {
    setErrorMsg(null);
    setStatusMsg(null);

    const curActive = beaconsRef.current.filter((b) => b.active && Number.isFinite(b.rssi));
    if (curActive.length === 0) {
      setErrorMsg(
        'Şu an aktif beacon sinyali yok. Önce "BLE Tara" (veya test için Demo) başlatıp tekrar deneyin.'
      );
      return;
    }

    setIsSampling(true);
    setSampleProgress(0);

    const bucket = {};
    const durationMs = sampleSec * 1000;
    const stepMs = 180;
    const startedAt = Date.now();
    const snapX = Number(targetX.toFixed(2));
    const snapY = Number(targetY.toFixed(2));
    const snapLabel = label.trim() || `Nokta ${fingerprints.length + 1}`;
    const snapPlanId = activePlanId;

    const collectTick = () => {
      for (const b of beaconsRef.current) {
        // Canli tahminle ayni pencere: onceki noktadan kalan RSSI kayda karismaz
        if (b.active && Number.isFinite(b.rssiAvg)) {
          if (!bucket[b.id]) bucket[b.id] = [];
          bucket[b.id].push(b.rssiAvg);
        }
      }
    };

    collectTick();

    const timer = setInterval(() => {
      collectTick();
      const elapsed = Date.now() - startedAt;
      const pct = Math.min(100, Math.round((elapsed / durationMs) * 100));
      setSampleProgress(pct);

      if (elapsed >= durationMs) {
        clearInterval(timer);
        setIsSampling(false);

        const summary = summarizeRssiBucket(bucket);
        if (Object.keys(summary.rssiMap).length === 0) {
          setErrorMsg('Kayıt sırasında beacon sinyali yakalanamadı.');
          return;
        }

        onAddFingerprint({
          id: `fp_${Date.now()}`,
          planId: snapPlanId,
          x: snapX,
          y: snapY,
          label: snapLabel,
          rssiMap: summary.rssiMap,
          rssiStdMap: summary.rssiStdMap,
          avgStdDb: summary.avgStdDb,
          qualityScore: summary.qualityScore,
          readingsCount: summary.totalReadings,
          sampleSec,
          createdAt: new Date().toISOString()
        });

        // 10 nokta planindaysak otomatik olarak siradaki kayit edilmemis noktaya gec
        if (snapPlanId) {
          const nextUnfinished = tenPointPlan.find((p) => p.id !== snapPlanId && !p.done);
          if (nextUnfinished) {
            setTargetX(nextUnfinished.x);
            setTargetY(nextUnfinished.y);
            setLabel(nextUnfinished.label);
            setActivePlanId(nextUnfinished.id);
          } else {
            setActivePlanId(null);
            setLabel('');
          }
        } else {
          setLabel('');
        }

        setStatusMsg(
          `(${snapX.toFixed(2)}, ${snapY.toFixed(2)}) m kaydedildi · ${Object.keys(summary.rssiMap).length} beacon · Kalite: %${summary.qualityScore} (Std: ±${summary.avgStdDb} dBm)`
        );
      }
    }, stepMs);
  };

  const handleTrainClick = (autoActivateHybrid = false) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const model = onTrainMlp();
      if (autoActivateHybrid) {
        onChangePositioningMode('rfmap');
      }
      const cvTxt =
        typeof model.hybridCvMaeM === 'number'
          ? ` · LOOCV Hibrit Test Hatası: ${(model.hybridCvMaeM * 100).toFixed(1)} cm`
          : '';
      setStatusMsg(
        `5'li Ensemble Yapay Sinir Ağı eğitildi! Eğitim: ${(model.meanErrorM * 100).toFixed(1)} cm${cvTxt} (${model.sampleCount} nokta).`
      );
    } catch (err) {
      setErrorMsg(err?.message || 'Model eğitilemedi.');
    }
  };

  const handleImportChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const count = onImportDataset(String(reader.result));
        setStatusMsg(`${count} referans noktası başarıyla yüklendi.`);
      } catch (err) {
        setErrorMsg(err?.message || 'JSON dosyası geçersiz.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const modes = [
    { id: 'trilateration', label: 'Klasik' },
    { id: 'wknn', label: 'AI (WKNN)', disabled: fingerprints.length < 1 },
    { id: 'mlp', label: 'AI (Ensemble MLP)', disabled: !mlpModel },
    { id: 'hybrid', label: 'Hibrit', disabled: fingerprints.length < 1 },
    { id: 'rfmap', label: 'AI Harita (Önerilen)', disabled: fingerprints.length < 3 }
  ];

  return (
    <div className="mx-auto flex h-full w-full max-w-[980px] flex-col gap-3 overflow-y-auto pb-4 pr-0.5">
      {/* UST BASLIK + AKTIF KONUM MOTORU SECICI */}
      <div className="rounded-2xl border border-purple-500/30 bg-slate-900/70 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-purple-500/40 bg-purple-500/15 text-purple-300">
              <Brain className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Yapay Zeka Konumlandırma (10 Nokta Ensemble AI)</h2>
              <p className="text-[11px] text-slate-400">
                10 noktadan temiz RSSI parmak izi topla → 5&apos;li Ensemble MLP + LOOCV doğrula → AI Harita ile konum bul
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={onTogglePhoneBle}
              className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                phoneBleActive
                  ? 'border-blue-400/60 bg-blue-500/20 text-blue-200'
                  : 'border-blue-500/35 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20'
              }`}
            >
              <Bluetooth className="h-3.5 w-3.5" />
              <span>{phoneBleActive ? 'BLE Açık' : 'BLE Tara'}</span>
            </button>
            <button
              onClick={onToggleDemo}
              className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                demoMode
                  ? 'border-violet-400/60 bg-violet-500/20 text-violet-200'
                  : 'border-slate-700 bg-slate-950/70 text-slate-300'
              }`}
            >
              <Play className="h-3 w-3" />
              <span>{demoMode ? 'Demo Açık' : 'Demo'}</span>
            </button>
          </div>
        </div>

        {/* Konum Motoru Secimi */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5">
          <span className="text-[11px] font-medium text-slate-400">Aktif Konum Motoru:</span>
          <div className="flex flex-wrap items-center gap-1">
            {modes.map((m) => (
              <button
                key={m.id}
                disabled={m.disabled}
                onClick={() => onChangePositioningMode(m.id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  positioningMode === m.id
                    ? 'border-purple-400/60 bg-purple-500/20 text-purple-200 shadow-[0_0_10px_rgba(168,85,247,0.2)]'
                    : m.disabled
                      ? 'border-slate-800/70 bg-slate-950/40 text-slate-600 cursor-not-allowed'
                      : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 10 NOKTALI REHBERLI TOPLAMA PLANI */}
      <div className="rounded-2xl border border-sky-500/25 bg-slate-900/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Grid3X3 className="h-4 w-4 text-sky-400" />
            <div>
              <h3 className="text-xs font-bold text-white">
                10 Nokta Optimal Kapsama Planı ({completedPlanCount}/10 tamamlandı)
              </h3>
              <p className="text-[10.5px] text-slate-400">
                Bir noktaya tıkla → o noktada dur → kaydet; sistem otomatik sonraki noktaya geçer.
              </p>
            </div>
          </div>

          <button
            onClick={() => setShowPlanGrid((v) => !v)}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
              showPlanGrid
                ? 'border-sky-400/50 bg-sky-500/15 text-sky-200'
                : 'border-slate-700 bg-slate-950/70 text-slate-400'
            }`}
          >
            {showPlanGrid ? 'Haritada Gösteriliyor' : 'Plani Haritada Göster'}
          </button>
        </div>

        <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-5 gap-1.5">
          {tenPointPlan.map((pt) => {
            const isSelected = activePlanId === pt.id;
            return (
              <button
                key={pt.id}
                onClick={() => selectPlanPoint(pt)}
                className={`flex flex-col items-start rounded-xl border px-2.5 py-1.5 text-left transition ${
                  isSelected
                    ? 'border-fuchsia-400/80 bg-fuchsia-500/15 text-white'
                    : pt.done
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:border-emerald-400/60'
                      : 'border-slate-800 bg-slate-950/75 text-slate-300 hover:border-sky-500/40'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="font-mono text-[11px] font-bold">{pt.shortLabel}</span>
                  {pt.done ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <span className="text-[9.5px] text-slate-500">Bekliyor</span>
                  )}
                </div>
                <span className="mt-0.5 font-mono text-[10px] text-slate-400">
                  ({pt.x.toFixed(2)}, {pt.y.toFixed(2)}) m
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ADIM 1: HARITADA DOKUNARAK VEYA ELLE GERCEK KONUM SECIMI + KAYIT */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-fuchsia-300">
            <Crosshair className="h-4 w-4" />
            <span>1. Gerçek Konumu Seç (Haritaya Dokun, Zoom Yap veya Yaz)</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/80 p-0.5 text-[10.5px]">
              <Clock className="ml-1.5 h-3 w-3 text-slate-400" />
              {[3, 5].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setSampleSec(sec)}
                  className={`rounded-md px-2 py-0.5 font-mono font-semibold transition ${
                    sampleSec === sec
                      ? 'bg-purple-500/25 text-purple-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sec} sn
                </button>
              ))}
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              Aktif: <strong className="text-emerald-300">{activeBeacons.length}</strong>
            </span>
          </div>
        </div>

        {/* Tiklanabilir ve Zoomlanabilir Harita */}
        <div className="h-[250px] sm:h-[300px] w-full">
          <CartesianMap
            beacons={beacons}
            receiver={receiver}
            room={room}
            floorPlan={floorPlan}
            fingerprints={fingerprints}
            plannedPoints={
              showPlanGrid
                ? tenPointPlan.map((p) => ({ id: p.id, x: p.x, y: p.y, label: p.shortLabel, done: p.done }))
                : []
            }
            pickTarget={{ x: targetX, y: targetY }}
            onMapPick={(x, y) => {
              setTargetX(x);
              setTargetY(y);
              setActivePlanId(null);
            }}
            showCircles={false}
            showMotionBlur={false}
            showRawMarker={false}
            showUncertainty={false}
            selectedBeaconId={null}
            onSelectBeacon={() => {}}
          />
        </div>

        {/* Elle Gercek X, Y ve Etiket Girisi */}
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-2">
          <label className="rounded-xl border border-fuchsia-500/35 bg-slate-950/80 px-3 py-2 focus-within:border-fuchsia-400">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Gerçek X (m)</span>
            <DecimalInput
              value={targetX}
              min={0}
              max={room.maxX}
              onCommit={(v) => {
                setTargetX(v);
                setActivePlanId(null);
              }}
              className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold text-cyan-300 outline-none"
            />
          </label>
          <label className="rounded-xl border border-fuchsia-500/35 bg-slate-950/80 px-3 py-2 focus-within:border-fuchsia-400">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Gerçek Y (m)</span>
            <DecimalInput
              value={targetY}
              min={0}
              max={room.maxY}
              onCommit={(v) => {
                setTargetY(v);
                setActivePlanId(null);
              }}
              className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold text-emerald-300 outline-none"
            />
          </label>
          <label className="col-span-2 sm:col-span-1 rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 focus-within:border-purple-400">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Nokta Adı</span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Örn: N01 · Sol Alt Köşe"
              className="mt-0.5 w-full bg-transparent text-xs font-medium text-slate-100 placeholder-slate-600 outline-none"
            />
          </label>
        </div>

        {/* Anlik Duyulan Beacon RSSI Onizlemesi */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {activeBeacons.length > 0 ? (
            activeBeacons.map((b) => (
              <span
                key={b.id}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/80 px-2 py-0.5 font-mono text-[10.5px] text-slate-300"
              >
                <Radio className="h-3 w-3 text-emerald-400" />
                <span>B{String(b.id).padStart(2, '0')}:</span>
                <strong className="text-cyan-300">{b.rssi.toFixed(1)}</strong>
              </span>
            ))
          ) : (
            <span className="text-[11px] text-amber-300/90">
              Henüz canlı RSSI gelmiyor — yukarıdan &quot;BLE Tara&quot; veya &quot;Demo&quot;yu açın.
            </span>
          )}
        </div>

        {/* Kayit Butonu */}
        <button
          onClick={handleStartSampling}
          disabled={isSampling}
          className={`mt-3 relative flex w-full items-center justify-center gap-2 overflow-hidden rounded-xl border px-4 py-2.5 text-xs font-bold transition ${
            isSampling
              ? 'border-fuchsia-400/60 bg-fuchsia-500/20 text-fuchsia-100'
              : 'border-fuchsia-500/50 bg-gradient-to-r from-purple-600/35 to-fuchsia-600/35 text-white hover:from-purple-600/50 hover:to-fuchsia-600/50'
          }`}
        >
          {isSampling && (
            <div
              className="pointer-events-none absolute inset-y-0 left-0 bg-fuchsia-500/30 transition-all duration-200"
              style={{ width: `${sampleProgress}%` }}
            />
          )}
          <Sparkles className="relative h-4 w-4" />
          <span className="relative">
            {isSampling
              ? `Aykırı Değer Temizlemeli RSSI Toplanıyor... %${sampleProgress}`
              : `Bu Konumu Kaydet (${targetX.toFixed(2)}, ${targetY.toFixed(2)}) m — ${sampleSec} sn`}
          </span>
        </button>

        {errorMsg && (
          <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-[11px] text-rose-200">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}
        {statusMsg && (
          <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-[11px] text-emerald-200">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>{statusMsg}</span>
          </div>
        )}
      </div>

      {/* ADIM 2: ENSEMBLE YAPAY SINIR AGI EGITIMI, LOOCV DOGRULAMA & YEDEKLEME */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-white">2. Ensemble MLP Eğitimi &amp; LOOCV Gerçek Test Doğrulaması</h3>
            <p className="text-[11px] text-slate-400">
              Kayıtlı: <strong className="text-purple-300">{fingerprints.length}</strong> nokta
              {fingerprints.length < 10 && (
                <span className="text-slate-500"> · En iyi sonuç için 10 nokta önerilir</span>
              )}
            </p>
          </div>

          {mlpModel?.lossHistory && <LossSparkline history={mlpModel.lossHistory} />}
        </div>

        {/* LOOCV Dogrulama Metrik Kartlari */}
        {mlpModel && (
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">WKNN (LOOCV MAE)</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-cyan-300">
                {typeof mlpModel.wknnCvMaeM === 'number'
                  ? `${(mlpModel.wknnCvMaeM * 100).toFixed(1)} cm`
                  : '—'}
              </div>
              {typeof mlpModel.wknnCvRmseM === 'number' && (
                <div className="font-mono text-[10px] text-slate-500">
                  RMSE: {(mlpModel.wknnCvRmseM * 100).toFixed(1)} cm
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">MLP (LOOCV MAE)</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-purple-300">
                {typeof mlpModel.cvMaeM === 'number'
                  ? `${(mlpModel.cvMaeM * 100).toFixed(1)} cm`
                  : `${(mlpModel.meanErrorM * 100).toFixed(1)} cm`}
              </div>
              {typeof mlpModel.cvRmseM === 'number' && (
                <div className="font-mono text-[10px] text-slate-500">
                  RMSE: {(mlpModel.cvRmseM * 100).toFixed(1)} cm
                </div>
              )}
            </div>

            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 p-2.5">
              <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-emerald-300">
                <Award className="h-3 w-3" />
                <span>Hibrit (LOOCV)</span>
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-emerald-300">
                {typeof mlpModel.hybridCvMaeM === 'number'
                  ? `${(mlpModel.hybridCvMaeM * 100).toFixed(1)} cm`
                  : '—'}
              </div>
              {typeof mlpModel.hybridCvP90M === 'number' && (
                <div className="font-mono text-[10px] text-emerald-400/75">
                  P90: {(mlpModel.hybridCvP90M * 100).toFixed(1)} cm
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Otomatik Karışım</div>
              <div className="mt-0.5 font-mono text-xs font-bold text-slate-200">
                {typeof mlpModel.hybridAlpha === 'number'
                  ? `%${Math.round(mlpModel.hybridAlpha * 100)} WKNN / %${Math.round((1 - mlpModel.hybridAlpha) * 100)} MLP`
                  : '%50 / %50'}
              </div>
              <div className="font-mono text-[10px] text-slate-500">
                {mlpModel.ensembleSize ? `${mlpModel.ensembleSize}'li Ensemble` : 'Tekli Ağ'}
              </div>
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={() => handleTrainClick(true)}
            disabled={fingerprints.length < 3}
            className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              fingerprints.length >= 3
                ? 'border-purple-400/60 bg-purple-500/25 text-purple-100 hover:bg-purple-500/35'
                : 'border-slate-800 bg-slate-950/50 text-slate-600 cursor-not-allowed'
            }`}
          >
            <Brain className="h-4 w-4" />
            <span>Eğit &amp; AI Harita Modunu Aç</span>
          </button>

          <button
            onClick={onExportDataset}
            disabled={fingerprints.length === 0}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/40 disabled:opacity-40 transition"
          >
            <Download className="h-3.5 w-3.5" />
            <span>JSON İndir</span>
          </button>

          <input
            ref={importInputRef}
            type="file"
            accept=".json"
            onChange={handleImportChange}
            className="hidden"
          />
          <button
            onClick={() => importInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/40 transition"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>JSON Yükle</span>
          </button>

          {fingerprints.length > 0 && (
            <button
              onClick={onClearFingerprints}
              className="ml-auto flex items-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Tümünü Sil</span>
            </button>
          )}
        </div>
      </div>

      {/* KAYITLI REFERANS NOKTALARI LISTESI (KALITE + LOOCV HATA + TEKRAR OLC) */}
      {fingerprints.length > 0 && (
        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-3.5">
          <h3 className="mb-2 text-xs font-bold text-slate-200">
            Kayıtlı Parmak İzi Noktaları ({fingerprints.length})
          </h3>
          <div className="space-y-1.5">
            {fingerprints.map((fp, idx) => {
              const cvInfo = perPointErrorMap[fp.id];
              const highErr = cvInfo && cvInfo.hybridErrM > 0.75;
              return (
                <div
                  key={fp.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                    highErr
                      ? 'border-amber-500/45 bg-amber-950/20'
                      : 'border-slate-800/80 bg-slate-950/75'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md border border-purple-500/40 bg-purple-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-purple-200">
                        P{idx + 1}
                      </span>
                      <span className="truncate text-xs font-semibold text-white">{fp.label}</span>
                      <span className="font-mono text-[11px] text-cyan-300">
                        ({fp.x.toFixed(2)}, {fp.y.toFixed(2)}) m
                      </span>
                      {typeof fp.qualityScore === 'number' && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getQualityBadge(fp.qualityScore)}`}
                        >
                          Kalite %{fp.qualityScore}
                        </span>
                      )}
                      {cvInfo && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            highErr
                              ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                              : 'border-slate-700 bg-slate-900 text-slate-300'
                          }`}
                        >
                          Test Hatası: {(cvInfo.hybridErrM * 100).toFixed(0)} cm
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1.5 font-mono text-[10px] text-slate-400">
                      {Object.entries(fp.rssiMap || {}).map(([id, val]) => {
                        const std = fp.rssiStdMap?.[id] ?? fp.rssiStdMap?.[Number(id)];
                        return (
                          <span key={id} className="rounded bg-slate-900 px-1.5 py-0.5">
                            B{String(id).padStart(2, '0')}:{Number(val).toFixed(0)}
                            {std != null ? `±${Number(std).toFixed(1)}` : ''}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        setTargetX(fp.x);
                        setTargetY(fp.y);
                        setLabel(fp.label);
                        setActivePlanId(fp.planId || null);
                        setStatusMsg(`"${fp.label}" tekrar ölçüm için seçildi.`);
                      }}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-cyan-500/15 hover:text-cyan-300 transition"
                      title="Bu noktayı tekrar ölç (üzerine yaz)"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => onDeleteFingerprint(fp.id)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300 transition"
                      title="Noktayı sil"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
