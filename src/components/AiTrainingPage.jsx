import React, { useEffect, useRef, useState } from 'react';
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
  Bluetooth
} from 'lucide-react';
import CartesianMap from './CartesianMap.jsx';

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

  const activeBeacons = beacons.filter((b) => b.active && Number.isFinite(b.rssi));

  // 3 saniye boyunca canli RSSI orneklerini toplayip ortalamasini kaydet
  const handleStartSampling = () => {
    setErrorMsg(null);
    setStatusMsg(null);

    const curActive = beaconsRef.current.filter((b) => b.active && Number.isFinite(b.rssi));
    if (curActive.length === 0) {
      setErrorMsg(
        'Şu an aktif beacon sinyali yok. Önce "Cihaz BLE Tara" (veya test için Demo) başlatıp tekrar deneyin.'
      );
      return;
    }

    setIsSampling(true);
    setSampleProgress(0);

    const bucket = {}; // { [beaconId]: [rssi1, rssi2, ...] }
    const durationMs = 3000;
    const stepMs = 200;
    const startedAt = Date.now();

    const collectTick = () => {
      for (const b of beaconsRef.current) {
        if (b.active && Number.isFinite(b.rssi)) {
          if (!bucket[b.id]) bucket[b.id] = [];
          bucket[b.id].push(b.rssi);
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

        const rssiMap = {};
        let totalReadings = 0;
        for (const [idStr, arr] of Object.entries(bucket)) {
          if (arr.length > 0) {
            const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
            rssiMap[Number(idStr)] = Number(avg.toFixed(2));
            totalReadings += arr.length;
          }
        }

        if (Object.keys(rssiMap).length === 0) {
          setErrorMsg('Kayıt sırasında beacon sinyali yakalanamadı.');
          return;
        }

        onAddFingerprint({
          id: `fp_${Date.now()}`,
          x: Number(targetX.toFixed(2)),
          y: Number(targetY.toFixed(2)),
          label: label.trim() || `Nokta ${fingerprints.length + 1}`,
          rssiMap,
          readingsCount: totalReadings,
          createdAt: new Date().toISOString()
        });

        setLabel('');
        setStatusMsg(
          `(${targetX.toFixed(2)}, ${targetY.toFixed(2)}) m noktası ${Object.keys(rssiMap).length} beacon sinyaliyle kaydedildi.`
        );
      }
    }, stepMs);
  };

  const handleTrainClick = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const model = onTrainMlp();
      setStatusMsg(
        `Yapay Sinir Ağı eğitildi! Ortalama eğitim hatası: ${(model.meanErrorM * 100).toFixed(1)} cm (${model.sampleCount} nokta).`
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
    { id: 'mlp', label: 'AI (Sinir Ağı)', disabled: !mlpModel },
    { id: 'hybrid', label: 'Hibrit', disabled: fingerprints.length < 1 }
  ];

  return (
    <div className="mx-auto flex h-full w-full max-w-[960px] flex-col gap-3 overflow-y-auto pb-4 pr-0.5">
      {/* UST BASLIK + AKTIF KONUM MOTORU SECICI */}
      <div className="rounded-2xl border border-purple-500/30 bg-slate-900/70 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-purple-500/40 bg-purple-500/15 text-purple-300">
              <Brain className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Yapay Zeka Konumlandırma (RF Fingerprinting)</h2>
              <p className="text-[11px] text-slate-400">
                Gerçek (X, Y) konumunu ver → 3 sn RSSI kaydet → WKNN / Sinir Ağı ile tahmin et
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

      {/* ADIM 1: HARITADA DOKUNARAK VEYA ELLE GERCEK KONUM SECIMI + 3 SN KAYIT */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-fuchsia-300">
            <Crosshair className="h-4 w-4" />
            <span>1. Gerçek Konumu Seç (Haritaya Dokun veya Yaz)</span>
          </div>
          <span className="font-mono text-[11px] text-slate-400">
            Aktif Sinyal: <strong className="text-emerald-300">{activeBeacons.length}</strong> beacon
          </span>
        </div>

        {/* Tiklanabilir Harita (DXF Plani + Kayitli P1, P2 Noktalari) */}
        <div className="h-[235px] sm:h-[280px] w-full">
          <CartesianMap
            beacons={beacons}
            receiver={receiver}
            room={room}
            floorPlan={floorPlan}
            fingerprints={fingerprints}
            pickTarget={{ x: targetX, y: targetY }}
            onMapPick={(x, y) => {
              setTargetX(x);
              setTargetY(y);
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
              onCommit={setTargetX}
              className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold text-cyan-300 outline-none"
            />
          </label>
          <label className="rounded-xl border border-fuchsia-500/35 bg-slate-950/80 px-3 py-2 focus-within:border-fuchsia-400">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Gerçek Y (m)</span>
            <DecimalInput
              value={targetY}
              min={0}
              max={room.maxY}
              onCommit={setTargetY}
              className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold text-emerald-300 outline-none"
            />
          </label>
          <label className="col-span-2 sm:col-span-1 rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 focus-within:border-purple-400">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Nokta Adı (İsteğe Bağlı)</span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={`Örn: Koridor Orta`}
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
              Henüz canlı RSSI gelmiyor — yukarıdan "BLE Tara" veya "Demo"yu açın.
            </span>
          )}
        </div>

        {/* 3 Saniye Kayit Butonu */}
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
              ? `RSSI Parmak İzi Toplanıyor... %${sampleProgress}`
              : `Bu Konumu Kaydet (${targetX.toFixed(2)}, ${targetY.toFixed(2)}) m — 3 sn`}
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

      {/* ADIM 2: YAPAY SINIR AGI EGITIMI & VERI SETI YEDEKLEME */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-white">2. Yapay Sinir Ağı (MLP) Eğitimi & Yedekleme</h3>
            <p className="text-[11px] text-slate-400">
              Kayıtlı: <strong className="text-purple-300">{fingerprints.length}</strong> nokta
              {mlpModel && (
                <>
                  {' · '}Ort. Hata:{' '}
                  <strong className="text-emerald-300">{(mlpModel.meanErrorM * 100).toFixed(1)} cm</strong>
                </>
              )}
            </p>
          </div>

          {mlpModel?.lossHistory && <LossSparkline history={mlpModel.lossHistory} />}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={handleTrainClick}
            disabled={fingerprints.length < 3}
            className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              fingerprints.length >= 3
                ? 'border-purple-400/50 bg-purple-500/20 text-purple-100 hover:bg-purple-500/30'
                : 'border-slate-800 bg-slate-950/50 text-slate-600 cursor-not-allowed'
            }`}
          >
            <Brain className="h-4 w-4" />
            <span>Sinir Ağını Eğit (MLP)</span>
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

      {/* KAYITLI REFERANS NOKTALARI LISTESI */}
      {fingerprints.length > 0 && (
        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-3.5">
          <h3 className="mb-2 text-xs font-bold text-slate-200">
            Kayıtlı Parmak İzi Noktaları ({fingerprints.length})
          </h3>
          <div className="space-y-1.5">
            {fingerprints.map((fp, idx) => (
              <div
                key={fp.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/75 px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md border border-purple-500/40 bg-purple-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-purple-200">
                      P{idx + 1}
                    </span>
                    <span className="truncate text-xs font-semibold text-white">{fp.label}</span>
                    <span className="font-mono text-[11px] text-cyan-300">
                      ({fp.x.toFixed(2)}, {fp.y.toFixed(2)}) m
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5 font-mono text-[10px] text-slate-400">
                    {Object.entries(fp.rssiMap || {}).map(([id, val]) => (
                      <span key={id} className="rounded bg-slate-900 px-1.5 py-0.5">
                        B{String(id).padStart(2, '0')}:{Number(val).toFixed(0)}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  onClick={() => onDeleteFingerprint(fp.id)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300 transition"
                  title="Noktayı sil"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
