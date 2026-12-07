import React, { useState } from 'react';
import {
  Radio,
  Crosshair,
  Terminal,
  ChevronDown,
  ChevronUp,
  Signal,
  BatteryFull,
  BatteryMedium,
  BatteryLow,
  BatteryWarning
} from 'lucide-react';

function getBatteryVisual(pct) {
  if (pct === null || pct === undefined) {
    return {
      text: 'text-slate-500',
      bar: '#475569',
      badge: 'border-slate-800 bg-slate-900/60 text-slate-500',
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

function rssiToPercent(rssi) {
  if (rssi === null || rssi === undefined) return 0;
  // -100 dBm -> 0%, -65 dBm -> 100%
  return Math.max(4, Math.min(100, Math.round(((rssi + 100) / 35) * 100)));
}

function getBadgeStyle(rssi, active) {
  if (!active) return 'text-slate-500 border-slate-700/60 bg-slate-900/60';
  if (rssi >= -82) return 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10';
  if (rssi >= -90) return 'text-cyan-300 border-cyan-500/40 bg-cyan-500/10';
  if (rssi >= -95) return 'text-amber-300 border-amber-500/40 bg-amber-500/10';
  return 'text-rose-300 border-rose-500/40 bg-rose-500/10';
}

export default function TelemetryPanel({
  beacons,
  receiver,
  logs,
  selectedBeaconId,
  onSelectBeacon
}) {
  const [showConsole, setShowConsole] = useState(true);
  const activeCount = beacons.filter((b) => b.active).length;

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto pr-0.5">
      {/* 1) ALICI KONUM KARTI */}
      <div className="rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-slate-900/90 to-slate-950/90 p-4 shadow-lg">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
              <Crosshair className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Konum Cihazı (Alıcı)</h2>
              <p className="text-[11px] text-slate-400">Anlık Kartezyen Koordinatlar</p>
            </div>
          </div>
          <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-cyan-300">
            {activeCount} Aktif
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {[
            { label: 'X Ekseni', value: receiver.x, color: 'text-cyan-300' },
            { label: 'Y Ekseni', value: receiver.y, color: 'text-emerald-300' },
            { label: 'Z (Sabit)', value: receiver.z, color: 'text-violet-300' }
          ].map((axis) => (
            <div
              key={axis.label}
              className="rounded-xl border border-slate-800/80 bg-slate-950/70 px-3 py-2.5 text-center"
            >
              <div className="text-[10px] uppercase tracking-wider text-slate-400">{axis.label}</div>
              <div className={`mt-0.5 font-mono text-lg font-bold ${axis.color}`}>
                {axis.value.toFixed(2)}
                <span className="ml-0.5 text-[11px] font-normal text-slate-500">m</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 2) BEACON LISTESI */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">Beacon Düğümleri</h2>
          </div>
          <span className="text-[11px] text-slate-400">Otomatik Algılama</span>
        </div>

        <div className="space-y-2">
          {beacons.map((b) => {
            const pct = b.active ? rssiToPercent(b.rssi) : 0;
            const isSelected = selectedBeaconId === b.id;
            return (
              <button
                key={b.id}
                onClick={() => onSelectBeacon(isSelected ? null : b.id)}
                className={`w-full rounded-xl border p-3 text-left transition ${
                  isSelected
                    ? 'border-cyan-400/70 bg-cyan-500/10'
                    : 'border-slate-800/80 bg-slate-950/60 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-block h-2.5 w-2.5 rotate-45 border ${
                        b.active
                          ? 'border-emerald-400 bg-emerald-400/30 shadow-[0_0_8px_#10b981]'
                          : 'border-slate-600 bg-slate-800'
                      }`}
                    />
                    <span className="font-mono text-xs font-bold text-slate-100">{b.name}</span>
                    <span className="font-mono text-[10px] text-slate-500">
                      ({b.x.toFixed(1)}, {b.y.toFixed(1)}, {b.z.toFixed(1)})
                    </span>
                  </div>
                  <span className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${getBadgeStyle(b.rssi, b.active)}`}>
                    {b.active && b.rssi != null ? `${b.rssi.toFixed(1)} dBm` : 'Pasif'}
                  </span>
                </div>

                {/* Sinyal cubugu + Mesafe */}
                <div className="mt-2.5 flex items-center gap-3">
                  <div className="flex-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${pct}%`,
                        background:
                          pct > 55
                            ? 'linear-gradient(90deg, #06b6d4, #10b981)'
                            : pct > 30
                              ? 'linear-gradient(90deg, #0284c7, #38bdf8)'
                              : 'linear-gradient(90deg, #f59e0b, #f43f5e)'
                      }}
                    />
                  </div>
                  <div className="flex items-center gap-1 font-mono text-xs text-slate-300 min-w-[60px] justify-end">
                    <Signal className="h-3 w-3 text-slate-500" />
                    {b.active && b.distance != null ? `${b.distance.toFixed(2)} m` : '—'}
                  </div>
                </div>

                {/* Pil Durumu (% + Voltaj) */}
                {(() => {
                  const hasBat = b.batteryPercent !== null && b.batteryPercent !== undefined;
                  const batVis = getBatteryVisual(hasBat ? b.batteryPercent : null);
                  const BatIcon = batVis.Icon;
                  return (
                    <div className="mt-2 flex items-center gap-2.5 pt-2 border-t border-slate-800/70">
                      <BatIcon className={`h-3.5 w-3.5 shrink-0 ${batVis.text}`} />
                      <div className="flex-1 h-1.5 overflow-hidden rounded-full bg-slate-800/90">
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
                    </div>
                  );
                })()}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3) CANLI SERI KONSOL AKISI */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 overflow-hidden">
        <button
          onClick={() => setShowConsole((s) => !s)}
          className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-slate-300 hover:bg-slate-800/40"
        >
          <span className="flex items-center gap-2">
            <Terminal className="h-3.5 w-3.5 text-cyan-400" />
            Canlı Seri Konsol ({logs.length})
          </span>
          {showConsole ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
        </button>

        {showConsole && (
          <div className="max-h-40 overflow-y-auto border-t border-slate-800/80 bg-[#050811] p-3 font-mono text-[10.5px] leading-relaxed text-slate-400">
            {logs.length === 0 ? (
              <div className="text-slate-600">Seri port verisi bekleniyor...</div>
            ) : (
              logs.slice(-12).map((l, idx) => (
                <div
                  key={`${l.ts}-${idx}`}
                  className={l.text.startsWith('KONUM') ? 'text-cyan-300 font-semibold' : 'text-slate-400'}
                >
                  {l.text}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
