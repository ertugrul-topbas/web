import React from 'react';
import {
  Radio,
  BatteryFull,
  BatteryMedium,
  BatteryLow,
  BatteryWarning,
  RotateCcw,
  Maximize2,
  Signal,
  Power
} from 'lucide-react';

function getBatteryVisual(pct) {
  if (pct === null || pct === undefined) {
    return {
      text: 'text-slate-500',
      bar: '#475569',
      badge: 'border-slate-800 bg-slate-900/60 text-slate-400',
      Icon: BatteryLow
    };
  }
  if (pct >= 60) {
    return {
      text: 'text-emerald-300',
      bar: 'linear-gradient(90deg, #10b981, #34d399)',
      badge: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
      Icon: BatteryFull
    };
  }
  if (pct >= 25) {
    return {
      text: 'text-amber-300',
      bar: 'linear-gradient(90deg, #f59e0b, #fbbf24)',
      badge: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
      Icon: BatteryMedium
    };
  }
  return {
    text: 'text-rose-300',
    bar: 'linear-gradient(90deg, #e11d48, #fb7185)',
    badge: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
    Icon: BatteryWarning
  };
}

export default function BeaconsBatteryPage({
  room,
  onChangeRoom,
  beacons,
  onUpdateBeacon,
  onResetDefaults
}) {
  const enabledCount = beacons.filter((b) => b.enabled).length;
  const activeCount = beacons.filter((b) => b.active).length;
  const lowBatBeacons = beacons.filter(
    (b) => b.enabled && b.batteryPercent !== null && b.batteryPercent !== undefined && b.batteryPercent <= 20
  );

  const handleRoomNum = (field, raw) => {
    const val = parseFloat(raw);
    if (!Number.isFinite(val)) return;
    onChangeRoom({ ...room, [field]: Math.max(0.5, Math.min(50, val)) });
  };

  const handleBeaconCoord = (id, field, raw) => {
    const val = parseFloat(raw);
    if (!Number.isFinite(val)) return;
    onUpdateBeacon(id, { [field]: Math.max(0, Math.min(50, val)) });
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-[1200px] flex-col gap-3 overflow-y-auto pb-4 pr-0.5">
      {/* UST OZET & ODA BOYUTU KARTI */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 shadow-lg">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
              <Maximize2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Oda Boyutları & Verici Yerleşimi</h2>
              <p className="text-[11px] text-slate-400">
                Değişiklikler telefona otomatik kaydedilir ve haritayı anında günceller
              </p>
            </div>
          </div>

          <button
            onClick={onResetDefaults}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Varsayılana Dön</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <label className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Oda Genişliği (X m)</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="50"
              value={room.maxX}
              onChange={(e) => handleRoomNum('maxX', e.target.value)}
              className="mt-1 w-full bg-transparent font-mono text-base font-bold text-cyan-300 outline-none"
            />
          </label>
          <label className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Oda Uzunluğu (Y m)</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="50"
              value={room.maxY}
              onChange={(e) => handleRoomNum('maxY', e.target.value)}
              className="mt-1 w-full bg-transparent font-mono text-base font-bold text-emerald-300 outline-none"
            />
          </label>
          <label className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Sabit Yükseklik (Z m)</span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="10"
              value={room.fixedZ}
              onChange={(e) => handleRoomNum('fixedZ', e.target.value)}
              className="mt-1 w-full bg-transparent font-mono text-base font-bold text-violet-300 outline-none"
            />
          </label>
        </div>

        {/* Durum Ozeti */}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-emerald-300">
            Canlı Sinyal: {activeCount} / {enabledCount} Etkin
          </span>
          {lowBatBeacons.length > 0 && (
            <span className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 font-mono text-rose-300">
              Düşük Pil: {lowBatBeacons.map((b) => `B${String(b.id).padStart(2, '0')}`).join(', ')}
            </span>
          )}
        </div>
      </div>

      {/* BEACON KONUM GIRISI & CANLI PIL KARTLARI (B01 - B10) */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-2">
        {beacons.map((b) => {
          const hasBat = b.batteryPercent !== null && b.batteryPercent !== undefined;
          const batVis = getBatteryVisual(hasBat ? b.batteryPercent : null);
          const BatIcon = batVis.Icon;

          return (
            <div
              key={b.id}
              className={`rounded-2xl border p-3.5 transition ${
                b.enabled
                  ? 'border-slate-700/90 bg-slate-900/75'
                  : 'border-slate-800/60 bg-slate-950/50 opacity-65'
              }`}
            >
              {/* Ust Satir: Isim, Canli Durum, Ac/Kapa */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-block h-2.5 w-2.5 rotate-45 border ${
                      b.active
                        ? 'border-emerald-400 bg-emerald-400/35 shadow-[0_0_8px_#10b981]'
                        : b.enabled
                          ? 'border-cyan-500/60 bg-slate-800'
                          : 'border-slate-700 bg-slate-900'
                    }`}
                  />
                  <span className="font-mono text-sm font-bold text-white">{b.name}</span>
                  {b.active && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10.5px] text-cyan-300">
                      <Signal className="h-3 w-3" />
                      {b.rssi?.toFixed(1)} dBm · {b.distance?.toFixed(2)} m
                    </span>
                  )}
                </div>

                <button
                  onClick={() => onUpdateBeacon(b.id, { enabled: !b.enabled })}
                  className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    b.enabled
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-700 bg-slate-900 text-slate-400'
                  }`}
                >
                  <Power className="h-3 w-3" />
                  <span>{b.enabled ? 'Aktif' : 'Kapalı'}</span>
                </button>
              </div>

              {/* Koordinat Giris Kutulari (X, Y, Z) */}
              <div className="mt-3 grid grid-cols-3 gap-2">
                {[
                  { key: 'x', label: 'X (m)', color: 'text-cyan-300' },
                  { key: 'y', label: 'Y (m)', color: 'text-emerald-300' },
                  { key: 'z', label: 'Z (m)', color: 'text-violet-300' }
                ].map((axis) => (
                  <label
                    key={axis.key}
                    className="rounded-xl border border-slate-800/90 bg-slate-950/80 px-2.5 py-1.5 focus-within:border-cyan-500/60"
                  >
                    <span className="block text-[9.5px] uppercase tracking-wider text-slate-500">
                      {axis.label}
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="50"
                      disabled={!b.enabled}
                      value={b[axis.key]}
                      onChange={(e) => handleBeaconCoord(b.id, axis.key, e.target.value)}
                      className={`mt-0.5 w-full bg-transparent font-mono text-sm font-bold outline-none ${axis.color} disabled:text-slate-600`}
                    />
                  </label>
                ))}
              </div>

              {/* Pil Yuzdesi + Voltaj + Bar */}
              <div className="mt-3 flex items-center gap-2.5 border-t border-slate-800/70 pt-2.5">
                <BatIcon className={`h-4 w-4 shrink-0 ${batVis.text}`} />
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800/90">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${hasBat ? Math.max(4, b.batteryPercent) : 0}%`,
                      background: batVis.bar
                    }}
                  />
                </div>
                <span className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${batVis.badge}`}>
                  {hasBat
                    ? `%${b.batteryPercent}${b.batteryVoltage != null ? ` · ${b.batteryVoltage.toFixed(2)}V` : ''}`
                    : 'Pil verisi bekleniyor'}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
