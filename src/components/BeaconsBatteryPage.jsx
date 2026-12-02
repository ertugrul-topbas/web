import React, { useEffect, useState } from 'react';
import {
  BatteryFull,
  BatteryMedium,
  BatteryLow,
  BatteryWarning,
  RotateCcw,
  Signal,
  Power,
  Pencil,
  Check
} from 'lucide-react';

// Mobil klavyede rahat silme ve hem nokta (2.8) hem virgul (2,8) destekleyen sayi kutusu
function DecimalInput({ value, min = 0, max = 50, onCommit, className = '' }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(String(value));
    }
  }, [value, focused]);

  const handleChange = (e) => {
    const raw = e.target.value;
    // Sadece rakam, nokta veya virgul kabul et; tamamen silmeye izin ver
    if (!/^[0-9]*[.,]?[0-9]*$/.test(raw)) return;
    setText(raw);

    if (raw === '' || raw === '.' || raw === ',' || raw.endsWith('.') || raw.endsWith(',')) {
      return;
    }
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

function getRssiBadge(rssi, active) {
  if (!active) return 'text-slate-500 border-slate-700/60 bg-slate-900/60';
  if (rssi >= -82) return 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10';
  if (rssi >= -90) return 'text-cyan-300 border-cyan-500/40 bg-cyan-500/10';
  if (rssi >= -95) return 'text-amber-300 border-amber-500/40 bg-amber-500/10';
  return 'text-rose-300 border-rose-500/40 bg-rose-500/10';
}

export default function BeaconsBatteryPage({
  room,
  onChangeRoom,
  beacons,
  onUpdateBeacon,
  onResetDefaults
}) {
  const [editMode, setEditMode] = useState(false);
  const visibleBeacons = editMode ? beacons : beacons.filter((b) => b.enabled);

  return (
    <div className="mx-auto flex h-full w-full max-w-[960px] flex-col gap-3 overflow-y-auto pb-4 pr-0.5">
      {/* SADE UST BASLIK + DUZENLE BUTONU */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800/80 bg-slate-900/60 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-white">Beacon Düğümleri & Pil Durumu</h2>
          <p className="text-[11px] text-slate-400">
            Oda: {room.maxX.toFixed(1)}m × {room.maxY.toFixed(1)}m (Z={room.fixedZ.toFixed(1)}m)
          </p>
        </div>

        <div className="flex items-center gap-2">
          {editMode && (
            <button
              onClick={onResetDefaults}
              className="flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white transition"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Sıfırla</span>
            </button>
          )}
          <button
            onClick={() => setEditMode((v) => !v)}
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              editMode
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20'
            }`}
          >
            {editMode ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
            <span>{editMode ? 'Kaydet & Kapat' : 'Konumları Düzenle'}</span>
          </button>
        </div>
      </div>

      {/* DUZENLEME MODUNDA ODA BOYUTU */}
      {editMode && (
        <div className="grid grid-cols-3 gap-2 rounded-2xl border border-cyan-500/25 bg-slate-900/70 p-3">
          <label className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 focus-within:border-cyan-500/60">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Oda X (m)</span>
            <DecimalInput
              value={room.maxX}
              min={0.5}
              max={50}
              onCommit={(val) => onChangeRoom({ ...room, maxX: val })}
              className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold text-cyan-300 outline-none"
            />
          </label>
          <label className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 focus-within:border-emerald-500/60">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Oda Y (m)</span>
            <DecimalInput
              value={room.maxY}
              min={0.5}
              max={50}
              onCommit={(val) => onChangeRoom({ ...room, maxY: val })}
              className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold text-emerald-300 outline-none"
            />
          </label>
          <label className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 focus-within:border-violet-500/60">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Sabit Z (m)</span>
            <DecimalInput
              value={room.fixedZ}
              min={0}
              max={10}
              onCommit={(val) => onChangeRoom({ ...room, fixedZ: val })}
              className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold text-violet-300 outline-none"
            />
          </label>
        </div>
      )}

      {/* SADE BEACON & PIL KARTLARI */}
      <div className="space-y-2">
        {visibleBeacons.map((b) => {
          const hasBat = b.batteryPercent !== null && b.batteryPercent !== undefined;
          const batVis = getBatteryVisual(hasBat ? b.batteryPercent : null);
          const BatIcon = batVis.Icon;

          return (
            <div
              key={b.id}
              className={`rounded-2xl border p-3.5 transition ${
                b.enabled
                  ? 'border-slate-800/90 bg-slate-950/70'
                  : 'border-slate-800/50 bg-slate-950/40 opacity-55'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-block h-2.5 w-2.5 rotate-45 border ${
                      b.active
                        ? 'border-emerald-400 bg-emerald-400/30 shadow-[0_0_8px_#10b981]'
                        : 'border-slate-600 bg-slate-800'
                    }`}
                  />
                  <span className="font-mono text-xs font-bold text-slate-100">{b.name}</span>
                  <span className="font-mono text-[10.5px] text-slate-500">
                    ({b.x.toFixed(1)}, {b.y.toFixed(1)}, {b.z.toFixed(1)})
                  </span>
                </div>

                {editMode ? (
                  <button
                    onClick={() => onUpdateBeacon(b.id, { enabled: !b.enabled })}
                    className={`flex items-center gap-1 rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                      b.enabled
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-700 bg-slate-900 text-slate-400'
                    }`}
                  >
                    <Power className="h-3 w-3" />
                    <span>{b.enabled ? 'Aktif' : 'Kapalı'}</span>
                  </button>
                ) : (
                  <span className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${getRssiBadge(b.rssi, b.active)}`}>
                    {b.active ? `${b.rssi.toFixed(1)} dBm` : 'Pasif'}
                  </span>
                )}
              </div>

              {/* Duzenleme Modunda X/Y/Z Girisleri */}
              {editMode && b.enabled && (
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  {[
                    { key: 'x', label: 'X (m)', color: 'text-cyan-300' },
                    { key: 'y', label: 'Y (m)', color: 'text-emerald-300' },
                    { key: 'z', label: 'Z (m)', color: 'text-violet-300' }
                  ].map((axis) => (
                    <label
                      key={axis.key}
                      className="rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5 focus-within:border-cyan-500/60"
                    >
                      <span className="block text-[9.5px] uppercase text-slate-500">{axis.label}</span>
                      <DecimalInput
                        value={b[axis.key]}
                        min={0}
                        max={50}
                        onCommit={(val) => onUpdateBeacon(b.id, { [axis.key]: val })}
                        className={`w-full bg-transparent font-mono text-sm font-bold outline-none ${axis.color}`}
                      />
                    </label>
                  ))}
                </div>
              )}

              {/* Sinyal + Mesafe + Pil Cubugu */}
              <div className="mt-2.5 flex items-center gap-3">
                <BatIcon className={`h-3.5 w-3.5 shrink-0 ${batVis.text}`} />
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800/90">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${hasBat ? Math.max(4, b.batteryPercent) : 0}%`,
                      background: batVis.bar
                    }}
                  />
                </div>
                <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${batVis.badge}`}>
                  {hasBat
                    ? `%${b.batteryPercent}${b.batteryVoltage != null ? ` · ${b.batteryVoltage.toFixed(2)}V` : ''}`
                    : 'Pil: —'}
                </span>
                {b.active && (
                  <span className="flex items-center gap-1 font-mono text-[11px] text-slate-300">
                    <Signal className="h-3 w-3 text-slate-500" />
                    {b.distance?.toFixed(2)}m
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
