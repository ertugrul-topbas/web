import React from 'react';
import {
  Sliders,
  Activity,
  Download,
  Circle,
  Square,
  Trash2,
  Terminal,
  RotateCcw
} from 'lucide-react';

export default function KalmanSettingsPage({
  rfConfig,
  onChangeRfConfig,
  onResetRfConfig,
  showRawMarker,
  onToggleRawMarker,
  showUncertainty,
  onToggleUncertainty,
  receiver,
  isRecording,
  recordCount,
  onToggleRecord,
  onExportCsv,
  onClearRecords,
  logs
}) {
  const diffM =
    receiver.valid && receiver.rawX != null
      ? Math.hypot(receiver.x - receiver.rawX, receiver.y - receiver.rawY)
      : 0;

  return (
    <div className="mx-auto flex h-full w-full max-w-[1200px] flex-col gap-3 overflow-y-auto pb-4 pr-0.5">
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

      {/* 2) RF KALIBRASYON & 1D RSSI KALMAN */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4">
        <div className="mb-3 flex items-center gap-2">
          <Sliders className="h-4 w-4 text-violet-400" />
          <h2 className="text-sm font-bold text-white">RF Mesafe Kalibrasyonu (Log-Distance Modeli)</h2>
        </div>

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

      {/* 3) VERI KAYDI & CSV DISA AKTARMA (RAPOR GRAFIKLERI ICIN) */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">Ölçüm Kaydı & CSV Dışa Aktarma</h2>
            <p className="text-[11px] text-slate-400">
              Ham (raw_x, raw_y) + 2D Kalman (kalman_x, kalman_y) + hız + pil verilerini rapor grafiği için kaydeder
            </p>
          </div>
          <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs text-cyan-300">
            {recordCount} Satır
          </span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={onToggleRecord}
            className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
              isRecording
                ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                : 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
            }`}
          >
            {isRecording ? <Square className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5 fill-current" />}
            <span>{isRecording ? 'Kaydı Durdur' : 'Kaydı Başlat'}</span>
          </button>

          <button
            onClick={onExportCsv}
            disabled={recordCount === 0}
            className="flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 transition"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV İndir</span>
          </button>

          <button
            onClick={onClearRecords}
            disabled={recordCount === 0}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-300 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-40 transition"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Temizle</span>
          </button>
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
