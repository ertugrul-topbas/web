import React, { useEffect, useRef, useState } from 'react';
import {
  Sliders,
  Activity,
  Download,
  Play,
  Square,
  Trash2,
  Terminal,
  RotateCcw,
  Timer,
  CheckCircle2,
  Wand2,
  Radio
} from 'lucide-react';

function DecimalInput({ value, min = 0, max = 100, onCommit, className = '' }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);

  const handleChange = (e) => {
    const raw = e.target.value;
    if (!/^[0-9]*[.,]?[0-9]*$/.test(raw)) return;
    setText(raw);
    if (raw === '' || raw === '.' || raw === ',' || raw.endsWith('.') || raw.endsWith(',')) return;
    const num = parseFloat(raw.replace(',', '.'));
    if (Number.isFinite(num)) onCommit(Math.max(min, Math.min(max, num)));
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

export default function KalmanSettingsPage({
  rfConfig,
  onChangeRfConfig,
  onResetRfConfig,
  showRawMarker,
  onToggleRawMarker,
  showUncertainty,
  onToggleUncertainty,
  beacons = [],
  receiver,
  benchPoints,
  selectedPointId,
  onSelectPoint,
  onUpdatePointCoord,
  benchRows,
  benchRunning,
  benchCountdownSec,
  benchWindowPackets,
  onToggleBench,
  onExportBenchCsv,
  onClearBench,
  logs
}) {
  const diffM =
    receiver.valid && receiver.rawX != null
      ? Math.hypot(receiver.x - receiver.rawX, receiver.y - receiver.rawY)
      : 0;

  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [draftX, setDraftX] = useState(1.0);
  const [draftY, setDraftY] = useState(1.0);

  // Otomatik 2 Noktali RF Kalibrasyon Sihirbazi Durumu
  const [calBeaconId, setCalBeaconId] = useState(() => beacons[0]?.id || 1);
  const [calDist1, setCalDist1] = useState(1.0);
  const [calDist2, setCalDist2] = useState(3.0);
  const [calRssi1, setCalRssi1] = useState(null);
  const [calRssi2, setCalRssi2] = useState(null);
  const [calSamplingStep, setCalSamplingStep] = useState(null); // 1 | 2 | null
  const [calProgress, setCalProgress] = useState(0);
  const [calMsg, setCalMsg] = useState(null);
  const beaconsRef = useRef(beacons);

  useEffect(() => {
    beaconsRef.current = beacons;
  }, [beacons]);

  const calBeacon = beacons.find((b) => b.id === calBeaconId) || beacons[0];

  const applyCalibration = (r1, r2, d1, d2) => {
    if (r1 == null || r2 == null || d2 <= d1 + 0.2) return;
    const rawN = (r1 - r2) / (10 * Math.log10(d2 / d1));
    const nClamped = Number(Math.max(1.5, Math.min(4.0, rawN)).toFixed(2));
    const rawTx1m = r1 + 10 * nClamped * Math.log10(d1);
    const txClamped = Number(Math.max(-95, Math.min(-50, rawTx1m)).toFixed(1));
    onChangeRfConfig({ txPower1m: txClamped, pathLossN: nClamped });
    setCalMsg(
      `Otomatik kalibrasyon uygulandı! TxPower@1m = ${txClamped.toFixed(1)} dBm, PathLoss n = ${nClamped.toFixed(2)}`
    );
  };

  const startCalMeasure = (step) => {
    setCalMsg(null);
    const targetB = beaconsRef.current.find((b) => b.id === calBeaconId);
    if (!targetB || !targetB.active || !Number.isFinite(targetB.rssi)) {
      setCalMsg(`B${String(calBeaconId).padStart(2, '0')} şu an aktif değil. Önce BLE taramayı açıp sinyali görün.`);
      return;
    }

    setCalSamplingStep(step);
    setCalProgress(0);
    const samples = [];
    const durationMs = 5000;
    const startedAt = Date.now();

    const readNow = () => {
      const b = beaconsRef.current.find((item) => item.id === calBeaconId);
      if (b && b.active && Number.isFinite(b.rssi)) samples.push(b.rssi);
    };
    readNow();

    const timer = setInterval(() => {
      readNow();
      const elapsed = Date.now() - startedAt;
      setCalProgress(Math.min(100, Math.round((elapsed / durationMs) * 100)));
      if (elapsed >= durationMs) {
        clearInterval(timer);
        setCalSamplingStep(null);
        if (samples.length === 0) {
          setCalMsg('Ölçüm sırasında sinyal yakalanamadı.');
          return;
        }
        // Uç %15 degerleri atip ortalama al (trimmed mean)
        const sorted = [...samples].sort((a, b) => a - b);
        const trim = Math.floor(sorted.length * 0.15);
        const core = sorted.slice(trim, Math.max(trim + 1, sorted.length - trim));
        const meanRssi = Number((core.reduce((s, v) => s + v, 0) / core.length).toFixed(1));

        if (step === 1) {
          setCalRssi1(meanRssi);
          if (calRssi2 != null) applyCalibration(meanRssi, calRssi2, calDist1, calDist2);
          else setCalMsg(`1. nokta (${calDist1} m) ölçüldü: ${meanRssi} dBm. Şimdi ${calDist2} m mesafeye geçip 2. noktayı ölçün.`);
        } else {
          setCalRssi2(meanRssi);
          if (calRssi1 != null) applyCalibration(calRssi1, meanRssi, calDist1, calDist2);
          else setCalMsg(`2. nokta (${calDist2} m) ölçüldü: ${meanRssi} dBm. Şimdi ${calDist1} m mesafeyi ölçün.`);
        }
      }
    }, 250);
  };

  const currentPoint = benchPoints.find((p) => p.id === selectedPointId) || benchPoints[0];
  const currentPointCount = benchRows.filter((r) => r.pointId === currentPoint.id).length;

  const handleStartButtonClick = () => {
    if (benchRunning) {
      onToggleBench();
      return;
    }
    if (currentPointCount >= 10) return;
    setDraftX(currentPoint.x);
    setDraftY(currentPoint.y);
    setConfirmModalOpen(true);
  };

  const handleConfirmStart = () => {
    onUpdatePointCoord(currentPoint.id, { x: draftX, y: draftY });
    setConfirmModalOpen(false);
    onToggleBench({ x: draftX, y: draftY });
  };

  const avgErrCm =
    benchRows.length > 0
      ? benchRows.reduce((s, r) => s + r.errorCm, 0) / benchRows.length
      : null;
  const avgRssi =
    benchRows.length > 0
      ? benchRows.reduce((s, r) => s + r.avgRssi, 0) / benchRows.length
      : null;
  const avgPackets =
    benchRows.length > 0
      ? benchRows.reduce((s, r) => s + r.packets5s, 0) / benchRows.length
      : null;

  return (
    <div className="mx-auto flex h-full w-full max-w-[1200px] flex-col gap-3 overflow-y-auto pb-4 pr-0.5">
      {/* 0) 5 SN x 10 OLCUM — NOKTA BAZLI EXCEL KAYDEDICI */}
      <div className="rounded-2xl border border-emerald-500/35 bg-slate-900/80 p-4 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <Timer className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Nokta Bazlı Ölçüm Kaydı (5 sn × 10 → Excel)</h2>
              <p className="text-[11px] text-slate-400">
                Her 5 saniyede bir Ort. RSSI, Konum Hatası (cm) ve Paket Sayısını kaydeder; 10 ölçümde otomatik durur
              </p>
            </div>
          </div>
          <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs text-emerald-300">
            Toplam: {benchRows.length} / 50
          </span>
        </div>

        {/* 5 Nokta Secici (N1..N5) */}
        <div className="mt-3 grid grid-cols-5 gap-1.5">
          {benchPoints.map((pt) => {
            const cnt = benchRows.filter((r) => r.pointId === pt.id).length;
            const isSel = pt.id === currentPoint.id;
            const isDone = cnt >= 10;
            return (
              <button
                key={pt.id}
                disabled={benchRunning}
                onClick={() => onSelectPoint(pt.id)}
                className={`flex flex-col items-center justify-center rounded-xl border py-1.5 px-1 transition ${
                  isSel
                    ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                    : isDone
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
                } disabled:opacity-60`}
              >
                <span className="flex items-center gap-1 text-xs font-bold">
                  {isDone && <CheckCircle2 className="h-3 w-3 text-emerald-400" />}
                  {pt.label}
                </span>
                <span className="font-mono text-[10px] opacity-80">{cnt}/10</span>
              </button>
            );
          })}
        </div>

        {/* Secili Noktanin Gercek X / Y Koordinati */}
        <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <label className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-1.5 focus-within:border-cyan-500/60">
            <span className="block text-[9.5px] uppercase tracking-wider text-slate-400">
              {currentPoint.label} Gerçek X (m)
            </span>
            <DecimalInput
              value={currentPoint.x}
              min={0}
              max={100}
              onCommit={(val) => onUpdatePointCoord(currentPoint.id, { x: val })}
              className="w-full bg-transparent font-mono text-sm font-bold text-cyan-300 outline-none"
            />
          </label>
          <label className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-1.5 focus-within:border-emerald-500/60">
            <span className="block text-[9.5px] uppercase tracking-wider text-slate-400">
              {currentPoint.label} Gerçek Y (m)
            </span>
            <DecimalInput
              value={currentPoint.y}
              min={0}
              max={100}
              onCommit={(val) => onUpdatePointCoord(currentPoint.id, { y: val })}
              className="w-full bg-transparent font-mono text-sm font-bold text-emerald-300 outline-none"
            />
          </label>
          <div className="rounded-xl border border-slate-800 bg-slate-950/75 px-3 py-1.5 text-center">
            <span className="block text-[9.5px] uppercase text-slate-400">Durum / Sayaç</span>
            <span className="font-mono text-xs font-bold text-amber-300">
              {benchRunning
                ? `${currentPointCount}/10 · ${benchCountdownSec} sn`
                : currentPointCount >= 10
                  ? '10/10 Tamam ✓'
                  : `Hazır (${currentPointCount}/10)`}
            </span>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/75 px-3 py-1.5 text-center">
            <span className="block text-[9.5px] uppercase text-slate-400">5 sn Paket</span>
            <span className="font-mono text-sm font-bold text-violet-300">{benchWindowPackets}</span>
          </div>
        </div>

        {/* Baslat / Durdur + Excel Indir + Temizle */}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={handleStartButtonClick}
            disabled={!benchRunning && currentPointCount >= 10}
            className={`flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-bold transition ${
              benchRunning
                ? 'border-rose-500/60 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                : 'border-emerald-500/50 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30 disabled:opacity-40'
            }`}
          >
            {benchRunning ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>
              {benchRunning
                ? 'Ölçümü Durdur'
                : currentPointCount >= 10
                  ? `${currentPoint.label} Tamamlandı`
                  : `${currentPoint.label} Ölçümü Başlat (5 sn × 10)`}
            </span>
          </button>

          <button
            onClick={onExportBenchCsv}
            disabled={benchRows.length === 0}
            className="flex items-center gap-1.5 rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 transition"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Excel (CSV) İndir</span>
          </button>

          <button
            onClick={onClearBench}
            disabled={benchRows.length === 0 && !benchRunning}
            className="ml-auto flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-300 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-40 transition"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Kayıtları Temizle</span>
          </button>
        </div>

        {/* Baslatmadan Once Gercek Konum Onay Penceresi */}
        {confirmModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl border border-cyan-500/40 bg-[#0b1224] p-4 shadow-2xl">
              <h3 className="text-sm font-bold text-white">
                {currentPoint.label} — Gerçek Konum Onayı
              </h3>
              <p className="mt-1 text-[11.5px] text-slate-400">
                Ölçüme başlamadan önce şu an durduğun gerçek (X, Y) koordinatını gir veya onayla. Bu değer Excel dosyasının en başına <strong>Gercek_Konum</strong> olarak yazılacak.
              </p>

              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <label className="rounded-xl border border-cyan-500/40 bg-slate-950/90 px-3 py-2">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                    Gerçek X (m)
                  </span>
                  <DecimalInput
                    value={draftX}
                    min={0}
                    max={100}
                    onCommit={setDraftX}
                    className="mt-0.5 w-full bg-transparent font-mono text-base font-bold text-cyan-300 outline-none"
                  />
                </label>
                <label className="rounded-xl border border-emerald-500/40 bg-slate-950/90 px-3 py-2">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                    Gerçek Y (m)
                  </span>
                  <DecimalInput
                    value={draftY}
                    min={0}
                    max={100}
                    onCommit={setDraftY}
                    className="mt-0.5 w-full bg-transparent font-mono text-base font-bold text-emerald-300 outline-none"
                  />
                </label>
              </div>

              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  onClick={() => setConfirmModalOpen(false)}
                  className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white transition"
                >
                  İptal
                </button>
                <button
                  onClick={handleConfirmStart}
                  className="flex items-center gap-1.5 rounded-xl border border-emerald-500/50 bg-emerald-500/25 px-4 py-2 text-xs font-bold text-emerald-100 hover:bg-emerald-500/35 transition"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Onayla &amp; Başlat (5 sn × 10)</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Genel Ozet + Son Olcumler Tablosu */}
        {benchRows.length > 0 && (
          <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-2.5">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 py-1.5 px-2">
                <div className="text-[9.5px] uppercase text-slate-400">Ort. Konum Hatası</div>
                <div className="font-mono text-xs font-bold text-amber-300">{avgErrCm.toFixed(1)} cm</div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 py-1.5 px-2">
                <div className="text-[9.5px] uppercase text-slate-400">Ort. RSSI</div>
                <div className="font-mono text-xs font-bold text-cyan-300">{avgRssi.toFixed(1)} dBm</div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 py-1.5 px-2">
                <div className="text-[9.5px] uppercase text-slate-400">Ort. Paket / 5sn</div>
                <div className="font-mono text-xs font-bold text-emerald-300">{avgPackets.toFixed(1)}</div>
              </div>
            </div>

            <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-800/80 bg-[#050811]">
              <table className="w-full text-left font-mono text-[10.5px]">
                <thead className="sticky top-0 bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-2 py-1">Nokta</th>
                    <th className="px-2 py-1">#</th>
                    <th className="px-2 py-1">Ölçülen (X,Y)</th>
                    <th className="px-2 py-1">Hata</th>
                    <th className="px-2 py-1">Ort. RSSI</th>
                    <th className="px-2 py-1">Paket</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-slate-300">
                  {benchRows.slice(-10).reverse().map((r, idx) => (
                    <tr key={`${r.ts}-${idx}`}>
                      <td className="px-2 py-1 text-cyan-300 font-semibold">{r.pointLabel}</td>
                      <td className="px-2 py-1">{r.sampleNo}/10</td>
                      <td className="px-2 py-1">({r.kalmanX.toFixed(2)}, {r.kalmanY.toFixed(2)})</td>
                      <td className="px-2 py-1 text-amber-300">{r.errorCm.toFixed(1)} cm</td>
                      <td className="px-2 py-1">{r.avgRssi.toFixed(1)} dBm</td>
                      <td className="px-2 py-1 text-emerald-300">{r.packets5s}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* 1) 2D KONUM-HIZ KALMAN FILTRESI KONTROLU */}
      <div className="rounded-2xl border border-cyan-500/25 bg-slate-900/75 p-4 shadow-lg">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">2D Konum-Hız Kalman Filtresi</h2>
              <p className="text-[11px] text-slate-400">
                Durum vektörü [x, y, vx, vy] — ani RSSI sıçramalarını bastırır, yürürken akıcı izler
              </p>
            </div>
          </div>

          <button
            onClick={onResetRfConfig}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Varsayılan</span>
          </button>
        </div>

        {/* Anahtarlar */}
        <div className="mb-4 flex flex-wrap gap-2">
          <button
            onClick={() => onChangeRfConfig({ posKalmanEnabled: !rfConfig.posKalmanEnabled })}
            className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              rfConfig.posKalmanEnabled
                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            2D Kalman: {rfConfig.posKalmanEnabled ? 'AÇIK' : 'KAPALI'}
          </button>

          <button
            onClick={onToggleRawMarker}
            className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              showRawMarker
                ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            Haritada Ham Konum: {showRawMarker ? 'AÇIK' : 'KAPALI'}
          </button>

          <button
            onClick={onToggleUncertainty}
            className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              showUncertainty
                ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-300'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            Belirsizlik Çemberi (1σ): {showUncertainty ? 'AÇIK' : 'KAPALI'}
          </button>
        </div>

        {/* Anlik Kalman Ozeti */}
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 text-center">
            <div className="text-[10px] uppercase text-slate-400">Kalman Konum</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-cyan-300">
              ({receiver.x.toFixed(2)}, {receiver.y.toFixed(2)}) m
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 text-center">
            <div className="text-[10px] uppercase text-slate-400">Ham (Filtresiz)</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-amber-300">
              ({(receiver.rawX ?? receiver.x).toFixed(2)}, {(receiver.rawY ?? receiver.y).toFixed(2)}) m
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 text-center">
            <div className="text-[10px] uppercase text-slate-400">Anlık Düzeltme</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-emerald-300">
              {diffM.toFixed(2)} m
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 text-center">
            <div className="text-[10px] uppercase text-slate-400">Hız / 1σ Sapma</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-violet-300">
              {(receiver.speed ?? 0).toFixed(2)} m/s · ±{(receiver.uncertainty ?? 0.5).toFixed(2)} m
            </div>
          </div>
        </div>

        {/* Slider'lar */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">2D Süreç Gürültüsü (Q_pos)</span>
              <span className="font-mono font-bold text-cyan-300">{rfConfig.posKalmanQ.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min="0.02"
              max="2.0"
              step="0.02"
              value={rfConfig.posKalmanQ}
              onChange={(e) => onChangeRfConfig({ posKalmanQ: parseFloat(e.target.value) })}
              className="mt-2 w-full accent-cyan-400"
            />
            <p className="mt-1 text-[10.5px] text-slate-500">Düşük = çok kararlı (sabit dururken), Yüksek = hızlı hareket tepkisi</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">2D Ölçüm Gürültüsü (R_pos)</span>
              <span className="font-mono font-bold text-emerald-300">{rfConfig.posKalmanR.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min="0.05"
              max="2.5"
              step="0.05"
              value={rfConfig.posKalmanR}
              onChange={(e) => onChangeRfConfig({ posKalmanR: parseFloat(e.target.value) })}
              className="mt-2 w-full accent-emerald-400"
            />
            <p className="mt-1 text-[10.5px] text-slate-500">Yüksek = ham sıçramaları daha sert bastırır</p>
          </div>
        </div>
      </div>

      {/* 2) OTOMATIK 2 NOKTALI RF KALIBRASYON + INCE AYAR SURGULERI */}
      <div className="rounded-2xl border border-violet-500/30 bg-slate-900/75 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/15 text-violet-300">
              <Wand2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Otomatik 2 Noktalı RF Kalibrasyon</h2>
              <p className="text-[11px] text-slate-400">
                Referans beacon seç → 2 farklı mesafede 5 sn ölç → TxPower@1m ve PathLoss n otomatik hesaplansın
              </p>
            </div>
          </div>
          {calBeacon && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-[11px] text-cyan-300">
              <Radio className="h-3 w-3 text-emerald-400" />
              B{String(calBeacon.id).padStart(2, '0')}:{' '}
              {calBeacon.active && calBeacon.rssi != null ? `${calBeacon.rssi.toFixed(1)} dBm` : 'Pasif'}
            </span>
          )}
        </div>

        {/* Beacon secici */}
        {beacons.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-400 mr-1">Referans Beacon:</span>
            {beacons.map((b) => (
              <button
                key={b.id}
                disabled={calSamplingStep !== null}
                onClick={() => {
                  setCalBeaconId(b.id);
                  setCalRssi1(null);
                  setCalRssi2(null);
                  setCalMsg(null);
                }}
                className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                  calBeaconId === b.id
                    ? 'border-violet-400/60 bg-violet-500/20 text-violet-100'
                    : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
                }`}
              >
                B{String(b.id).padStart(2, '0')}
                {b.active ? ' ●' : ''}
              </button>
            ))}
          </div>
        )}

        {/* 2 Mesafe Olcum Kartlari */}
        <div className="mb-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-3">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-300">
                <span>1. Mesafe (m):</span>
                <DecimalInput
                  value={calDist1}
                  min={0.5}
                  max={10}
                  onCommit={setCalDist1}
                  className="w-14 rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-center font-mono text-xs font-bold text-cyan-300 outline-none focus:border-cyan-400"
                />
              </label>
              <span className="font-mono text-xs font-bold text-cyan-300">
                {calRssi1 != null ? `${calRssi1} dBm ✓` : 'Ölçülmedi'}
              </span>
            </div>
            <button
              onClick={() => startCalMeasure(1)}
              disabled={calSamplingStep !== null}
              className="mt-2 relative w-full overflow-hidden rounded-lg border border-cyan-500/45 bg-cyan-500/15 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-60 transition"
            >
              {calSamplingStep === 1 && (
                <div
                  className="pointer-events-none absolute inset-y-0 left-0 bg-cyan-500/35 transition-all"
                  style={{ width: `${calProgress}%` }}
                />
              )}
              <span className="relative">
                {calSamplingStep === 1 ? `Ölçülüyor... %${calProgress}` : `${calDist1} m'de 5 sn Ölç`}
              </span>
            </button>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-3">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-300">
                <span>2. Mesafe (m):</span>
                <DecimalInput
                  value={calDist2}
                  min={1.0}
                  max={25}
                  onCommit={setCalDist2}
                  className="w-14 rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-center font-mono text-xs font-bold text-violet-300 outline-none focus:border-violet-400"
                />
              </label>
              <span className="font-mono text-xs font-bold text-violet-300">
                {calRssi2 != null ? `${calRssi2} dBm ✓` : 'Ölçülmedi'}
              </span>
            </div>
            <button
              onClick={() => startCalMeasure(2)}
              disabled={calSamplingStep !== null}
              className="mt-2 relative w-full overflow-hidden rounded-lg border border-violet-500/45 bg-violet-500/15 py-1.5 text-xs font-semibold text-violet-100 hover:bg-violet-500/25 disabled:opacity-60 transition"
            >
              {calSamplingStep === 2 && (
                <div
                  className="pointer-events-none absolute inset-y-0 left-0 bg-violet-500/35 transition-all"
                  style={{ width: `${calProgress}%` }}
                />
              )}
              <span className="relative">
                {calSamplingStep === 2 ? `Ölçülüyor... %${calProgress}` : `${calDist2} m'de 5 sn Ölç`}
              </span>
            </button>
          </div>
        </div>

        {calMsg && (
          <div className="mb-3 rounded-xl border border-emerald-500/35 bg-emerald-950/40 px-3 py-2 text-[11px] text-emerald-200">
            {calMsg}
          </div>
        )}

        {/* İnce Ayar Sürgüleri (Otomatik Kalibrasyon Sonucunu Canlı Gösterir) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">1 Metre Referans RSSI (TxPower@1m)</span>
              <span className="font-mono font-bold text-cyan-300">{rfConfig.txPower1m.toFixed(1)} dBm</span>
            </div>
            <input
              type="range"
              min="-95"
              max="-50"
              step="0.5"
              value={rfConfig.txPower1m}
              onChange={(e) => onChangeRfConfig({ txPower1m: parseFloat(e.target.value) })}
              className="mt-2 w-full accent-cyan-400"
            />
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">Yol Kaybı Üssü (Path Loss n)</span>
              <span className="font-mono font-bold text-violet-300">{rfConfig.pathLossN.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min="1.5"
              max="4.0"
              step="0.05"
              value={rfConfig.pathLossN}
              onChange={(e) => onChangeRfConfig({ pathLossN: parseFloat(e.target.value) })}
              className="mt-2 w-full accent-violet-400"
            />
          </div>
        </div>
      </div>

      {/* 4) CANLI KONSOL */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 text-xs font-semibold text-slate-300">
          <span className="flex items-center gap-2">
            <Terminal className="h-3.5 w-3.5 text-cyan-400" />
            Canlı Seri / BLE Konsol ({logs.length})
          </span>
        </div>
        <div className="max-h-44 overflow-y-auto border-t border-slate-800/80 bg-[#050811] p-3 font-mono text-[10.5px] leading-relaxed text-slate-400">
          {logs.length === 0 ? (
            <div className="text-slate-600">Veri bekleniyor...</div>
          ) : (
            logs.slice(-16).map((l, idx) => (
              <div
                key={`${l.ts}-${idx}`}
                className={l.text.startsWith('KONUM') ? 'text-cyan-300 font-semibold' : 'text-slate-400'}
              >
                {l.text}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
