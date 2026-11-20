import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Radar,
  Wifi,
  WifiOff,
  Play,
  Square,
  CircleDot,
  Sparkles,
  Usb,
  Bluetooth,
  Map as MapIcon,
  Radio,
  AlertTriangle,
  X
} from 'lucide-react';
import CartesianMap from './components/CartesianMap.jsx';
import TelemetryPanel from './components/TelemetryPanel.jsx';
import { BrowserPositioningEngine } from './utils/blePositioning.js';

const DEFAULT_BEACONS = {
  1: { id: 1, name: 'TUBITAK_B01', x: 0.0, y: 0.0, z: 1.0, rssi: null, distance: null, lastSeen: 0 },
  2: { id: 2, name: 'TUBITAK_B02', x: 4.0, y: 3.0, z: 1.0, rssi: null, distance: null, lastSeen: 0 },
  3: { id: 3, name: 'TUBITAK_B03', x: 0.0, y: 3.0, z: 1.0, rssi: null, distance: null, lastSeen: 0 }
};

export default function App() {
  const [wsConnected, setWsConnected] = useState(false);
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialPortName, setSerialPortName] = useState(null);
  const [phoneBleActive, setPhoneBleActive] = useState(false);
  const [bleHelpModal, setBleHelpModal] = useState(null);
  const [demoMode, setDemoMode] = useState(false);

  const [showCircles, setShowCircles] = useState(true);
  const [showMotionBlur, setShowMotionBlur] = useState(true);
  const [selectedBeaconId, setSelectedBeaconId] = useState(null);
  const [mobileTab, setMobileTab] = useState('map');

  const [beaconsMap, setBeaconsMap] = useState(DEFAULT_BEACONS);
  const [receiver, setReceiver] = useState({ x: 1.33, y: 2.0, z: 1.0, activeCount: 0, valid: false });
  const [logs, setLogs] = useState([]);

  const webSerialPortRef = useRef(null);
  const bleScanRef = useRef(null);
  const bleListenerRef = useRef(null);
  const bleEngineRef = useRef(new BrowserPositioningEngine(-76.0, 2.25));

  // 1) WebSocket Koprusu (Sadece yerel ag / localhost'ta calisir; Netlify'da gereksiz hata vermez)
  useEffect(() => {
    if (demoMode || phoneBleActive) return;
    const host = window.location.hostname;
    const isLocal =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('192.168.') ||
      host.startsWith('10.');
    if (!isLocal) return;

    let ws;
    let retryTimer;
    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);

      ws.onopen = () => setWsConnected(true);

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'state' && msg.data) {
            const d = msg.data;
            setSerialConnected(Boolean(d.connected));
            setSerialPortName(d.port || null);
            if (d.receiver) setReceiver(d.receiver);
            if (d.beacons && Object.keys(d.beacons).length > 0) {
              setBeaconsMap((prev) => ({ ...prev, ...d.beacons }));
            }
            if (Array.isArray(d.logs)) setLogs(d.logs);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        setSerialConnected(false);
        if (!cancelled) retryTimer = setTimeout(connect, 2500);
      };

      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      if (ws) ws.close();
    };
  }, [demoMode, phoneBleActive]);

  // 2) Telefonun / Cihazin Kendi Bluetooth'u ile Dogrudan Konumlandirma (Web Bluetooth Scanning)
  const stopPhoneBle = () => {
    try {
      if (bleScanRef.current && bleScanRef.current.active) {
        bleScanRef.current.stop();
      }
    } catch {
      // ignore
    }
    if (bleListenerRef.current && navigator.bluetooth) {
      navigator.bluetooth.removeEventListener('advertisementreceived', bleListenerRef.current);
      bleListenerRef.current = null;
    }
    bleScanRef.current = null;
    setPhoneBleActive(false);
  };

  const togglePhoneBle = async () => {
    if (phoneBleActive) {
      stopPhoneBle();
      return;
    }

    if (!window.isSecureContext) {
      setBleHelpModal(
        'Bluetooth taraması için sayfanın HTTPS üzerinden açılması gerekiyor. Lütfen https://192.168.0.6:5173 adresinden girin.'
      );
      return;
    }

    if (!navigator.bluetooth || typeof navigator.bluetooth.requestLEScan !== 'function') {
      setBleHelpModal(
        'Tarayıcınızda "Web Bluetooth Scanning" özelliği kapalı. Android Chrome\'da adres çubuğuna chrome://flags/#enable-experimental-web-platform-features yazıp Enabled yapın ve Chrome\'u yeniden başlatın.'
      );
      return;
    }

    try {
      setDemoMode(false);
      bleEngineRef.current = new BrowserPositioningEngine(-76.0, 2.25);

      const scan = await navigator.bluetooth.requestLEScan({
        acceptAllAdvertisements: true,
        keepRepeatedDevices: true
      });
      bleScanRef.current = scan;

      const onAdv = (event) => {
        let foundId = 0;

        // 1) Manufacturer Data kontrolu (0xFFFF -> 'T','B',ID,TxPwr)
        if (event.manufacturerData && event.manufacturerData.has(0xffff)) {
          const dv = event.manufacturerData.get(0xffff);
          if (dv && dv.byteLength >= 3) {
            const c0 = String.fromCharCode(dv.getUint8(0));
            const c1 = String.fromCharCode(dv.getUint8(1));
            if (c0 === 'T' && c1 === 'B') {
              foundId = dv.getUint8(2);
            }
          }
        }

        // 2) Cihaz adi kontrolu ("TUBITAK_B01" .. "TUBITAK_B10")
        const devName = event.name || event.device?.name || '';
        if (foundId === 0 && devName.startsWith('TUBITAK_B')) {
          const parsed = parseInt(devName.slice(9), 10);
          if (parsed >= 1 && parsed <= 10) foundId = parsed;
        }

        if (foundId >= 1 && foundId <= 10 && typeof event.rssi === 'number') {
          const res = bleEngineRef.current.ingestReading(foundId, event.rssi);
          if (res) {
            setBeaconsMap((prev) => ({ ...prev, ...res.beacons }));
            setReceiver(res.receiver);
            const b = res.beacons[foundId];
            if (b) {
              setLogs((prev) => [
                ...prev.slice(-30),
                {
                  ts: Date.now(),
                  text: `[TEL-BLE] ${b.name} | RSSI: ${b.rssi.toFixed(1)} dBm | Mesafe: ${b.distance.toFixed(2)} m`
                },
                {
                  ts: Date.now(),
                  text: `KONUM -> X: ${res.receiver.x.toFixed(2)} m | Y: ${res.receiver.y.toFixed(2)} m | Z: 1.00 m  [Verici: ${res.receiver.activeCount}]`
                }
              ]);
            }
          }
        }
      };

      bleListenerRef.current = onAdv;
      navigator.bluetooth.addEventListener('advertisementreceived', onAdv);
      setPhoneBleActive(true);
      setLogs((prev) => [
        ...prev.slice(-30),
        { ts: Date.now(), text: '[TEL-BLE] Cihaz Bluetooth taramasi baslatildi. TUBITAK_Bxx araniyor...' }
      ]);
    } catch (err) {
      setBleHelpModal(
        `Bluetooth taraması başlatılamadı (${err?.message || err}). Telefonun Bluetooth ve Konum servislerinin açık olduğundan emin olun.`
      );
    }
  };

  useEffect(() => {
    return () => stopPhoneBle();
  }, []);

  // 3) Demo / Simulasyon Modu
  useEffect(() => {
    if (!demoMode) return;
    let t = 0;

    const timer = setInterval(() => {
      t += 0.35;
      const rx = 2.0 + 1.45 * Math.sin(t * 0.7);
      const ry = 1.5 + 1.05 * Math.sin(t * 1.1 + 0.6);
      const now = Date.now();

      const simBeacons = {};
      const newLogs = [];
      Object.values(DEFAULT_BEACONS).forEach((b) => {
        const d = Math.max(0.25, Math.hypot(rx - b.x, ry - b.y) + (Math.random() - 0.5) * 0.12);
        const rssi = -81.0 - 10 * 2.25 * Math.log10(d);
        simBeacons[b.id] = { ...b, distance: d, rssi, lastSeen: now };
        newLogs.push({
          ts: now,
          text: `${b.name} | RSSI: ${rssi.toFixed(1)} dBm | Mesafe: ${d.toFixed(2)} m | Konum:(${b.x.toFixed(1)}, ${b.y.toFixed(1)}, 1.0)`
        });
      });

      newLogs.push({
        ts: now,
        text: `KONUM -> X: ${rx.toFixed(2)} m | Y: ${ry.toFixed(2)} m | Z: 1.00 m  [Verici: 3]`
      });

      setBeaconsMap(simBeacons);
      setReceiver({ x: rx, y: ry, z: 1.0, activeCount: 3, valid: true });
      setLogs((prev) => [...prev.slice(-24), ...newLogs]);
    }, 650);

    return () => clearInterval(timer);
  }, [demoMode]);

  // 4) Web Serial API (PC'den dogrudan USB)
  const connectWebSerial = async () => {
    if (!('serial' in navigator)) {
      setBleHelpModal('Tarayıcınız Web Serial API desteklemiyor (PC Chrome/Edge gereklidir).');
      return;
    }
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });
      webSerialPortRef.current = port;
      setDemoMode(false);
      stopPhoneBle();
      setSerialConnected(true);
      setSerialPortName('WebSerial');

      const decoder = new TextDecoderStream();
      port.readable.pipeTo(decoder.writable);
      const reader = decoder.readable.getReader();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line || line.startsWith('---')) continue;
          const now = Date.now();
          setLogs((prev) => [...prev.slice(-35), { ts: now, text: line }]);

          const bm = line.match(
            /TUBITAK_B(\d+)\s*\|\s*RSSI:\s*([-\d.]+)\s*dBm\s*\|\s*Mesafe:\s*([-\d.]+)\s*m\s*\|\s*Konum:\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/i
          );
          if (bm) {
            const id = parseInt(bm[1], 10);
            setBeaconsMap((prev) => ({
              ...prev,
              [id]: {
                id,
                name: `TUBITAK_B${String(id).padStart(2, '0')}`,
                rssi: parseFloat(bm[2]),
                distance: parseFloat(bm[3]),
                x: parseFloat(bm[4]),
                y: parseFloat(bm[5]),
                z: parseFloat(bm[6]),
                lastSeen: now
              }
            }));
          }

          const pm = line.match(
            /KONUM.*?->\s*X:\s*([-\d.]+)\s*m\s*\|\s*Y:\s*([-\d.]+)\s*m\s*\|\s*Z:\s*([-\d.]+)\s*m.*?\[Verici:\s*(\d+)/i
          );
          if (pm) {
            setReceiver({
              x: parseFloat(pm[1]),
              y: parseFloat(pm[2]),
              z: parseFloat(pm[3]),
              activeCount: parseInt(pm[4], 10),
              valid: true
            });
          }
        }
      }
    } catch (err) {
      console.error('Web Serial hatasi:', err);
    }
  };

  const beaconsList = useMemo(() => {
    const now = Date.now();
    return Object.values(beaconsMap)
      .sort((a, b) => a.id - b.id)
      .map((b) => ({
        ...b,
        active: b.lastSeen > 0 && now - b.lastSeen < 8000
      }));
  }, [beaconsMap, receiver]);

  const activeBeaconCount = beaconsList.filter((b) => b.active).length;

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#060913] text-slate-100">
      {/* UST BAR */}
      <header className="shrink-0 border-b border-slate-800/80 bg-[#060913]/95 px-3 sm:px-4 py-2.5 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
              <Radar className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-bold tracking-tight text-white whitespace-nowrap">
                TÜBİTAK BLE
              </h1>
              <p className="text-[10.5px] sm:text-[11px] text-slate-400 whitespace-nowrap">
                İç Mekan Konumlandırma
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${
                phoneBleActive
                  ? 'border-blue-400/50 bg-blue-500/15 text-blue-300'
                  : demoMode
                    ? 'border-violet-500/40 bg-violet-500/15 text-violet-300'
                    : serialConnected
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : wsConnected
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
              }`}
            >
              {phoneBleActive ? (
                <Bluetooth className="h-3 w-3" />
              ) : serialConnected || demoMode ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              {phoneBleActive
                ? 'Telefon BLE'
                : demoMode
                  ? 'Demo'
                  : serialConnected
                    ? serialPortName
                    : wsConnected
                      ? 'Bekliyor'
                      : 'BLE Hazır'}
            </span>

            <button
              onClick={() => {
                if (phoneBleActive) stopPhoneBle();
                setDemoMode((v) => !v);
              }}
              className={`flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition whitespace-nowrap ${
                demoMode
                  ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-600'
              }`}
            >
              {demoMode ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span>{demoMode ? 'Durdur' : 'Demo'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* BLUETOOTH BILGI / KURULUM UYARI KUTUSU */}
      {bleHelpModal && (
        <div className="shrink-0 border-b border-amber-500/30 bg-amber-950/50 px-3 py-2.5 text-xs text-amber-200">
          <div className="mx-auto flex max-w-[1600px] items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p className="leading-relaxed">{bleHelpModal}</p>
            </div>
            <button onClick={() => setBleHelpModal(null)} className="rounded-lg p-1 text-amber-300 hover:bg-amber-900/50">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ANA ICERIK */}
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 min-h-0 flex-col lg:grid lg:grid-cols-12 gap-3 p-2.5 sm:p-4">
        {/* HARITA SEKMESI */}
        <section
          className={`${
            mobileTab === 'map' ? 'flex' : 'hidden'
          } lg:flex lg:col-span-8 xl:col-span-9 flex-1 min-h-0 flex-col gap-2.5`}
        >
          {/* Acik Etiketli Harita Kontrol Seridi */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* TELEFONU KONUM CIHAZI YAP BUTONU */}
              <button
                onClick={togglePhoneBle}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  phoneBleActive
                    ? 'border-blue-400/60 bg-blue-500/20 text-blue-200 shadow-[0_0_12px_rgba(59,130,246,0.25)]'
                    : 'border-blue-500/35 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20'
                }`}
              >
                <Bluetooth className="h-3.5 w-3.5" />
                <span>{phoneBleActive ? 'BLE Durdur' : 'Cihaz BLE Tara'}</span>
              </button>

              <button
                onClick={() => setShowCircles((v) => !v)}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  showCircles
                    ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <CircleDot className="h-3.5 w-3.5" />
                <span>Çemberler</span>
              </button>

              <button
                onClick={() => setShowMotionBlur((v) => !v)}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  showMotionBlur
                    ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>İz Efekti</span>
              </button>
            </div>

            {!serialConnected && !demoMode && !phoneBleActive && (
              <button
                onClick={connectWebSerial}
                className="hidden sm:flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-cyan-500/40 transition"
              >
                <Usb className="h-3.5 w-3.5" />
                <span>USB Alıcı</span>
              </button>
            )}
          </div>

          {/* Harita */}
          <div className="flex-1 min-h-0">
            <CartesianMap
              beacons={beaconsList}
              receiver={receiver}
              showCircles={showCircles}
              showMotionBlur={showMotionBlur}
              selectedBeaconId={selectedBeaconId}
              onSelectBeacon={setSelectedBeaconId}
            />
          </div>

          {/* MOBIL CANLI KOORDINAT OZET SERIDI */}
          <div className="grid shrink-0 grid-cols-3 gap-2 lg:hidden">
            <div className="rounded-xl border border-slate-800/90 bg-slate-900/80 px-2.5 py-2 text-center">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">X</div>
              <div className="font-mono text-base font-bold text-cyan-300">
                {receiver.x.toFixed(2)}<span className="ml-0.5 text-[10px] text-slate-500">m</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-800/90 bg-slate-900/80 px-2.5 py-2 text-center">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Y</div>
              <div className="font-mono text-base font-bold text-emerald-300">
                {receiver.y.toFixed(2)}<span className="ml-0.5 text-[10px] text-slate-500">m</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-800/90 bg-slate-900/80 px-2.5 py-2 text-center">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Z / Aktif</div>
              <div className="font-mono text-base font-bold text-violet-300">
                {receiver.z.toFixed(1)}<span className="mx-1 text-[10px] text-slate-600">|</span>
                <span className="text-xs text-emerald-400">{activeBeaconCount}B</span>
              </div>
            </div>
          </div>
        </section>

        {/* TELEMETRI & BEACONLAR SEKMESI */}
        <aside
          className={`${
            mobileTab === 'telemetry' ? 'flex' : 'hidden'
          } lg:flex lg:col-span-4 xl:col-span-3 flex-1 min-h-0 flex-col`}
        >
          <TelemetryPanel
            beacons={beaconsList}
            receiver={receiver}
            logs={logs}
            selectedBeaconId={selectedBeaconId}
            onSelectBeacon={setSelectedBeaconId}
          />
        </aside>
      </main>

      {/* MOBIL ALT NAVIGASYON CUBUGU */}
      <nav className="shrink-0 border-t border-slate-800/90 bg-[#070b16]/95 px-3 py-2 backdrop-blur-xl lg:hidden">
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => setMobileTab('map')}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition ${
              mobileTab === 'map'
                ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-300 shadow-[0_0_16px_rgba(6,182,212,0.14)]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MapIcon className="h-4 w-4" />
            <span>Canlı Harita</span>
          </button>

          <button
            onClick={() => setMobileTab('telemetry')}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition ${
              mobileTab === 'telemetry'
                ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-300 shadow-[0_0_16px_rgba(6,182,212,0.14)]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Radio className="h-4 w-4" />
            <span>Beaconlar</span>
            <span className="rounded-full bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
              {activeBeaconCount}/{beaconsList.length}
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
