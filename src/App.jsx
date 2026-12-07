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
  Sliders,
  AlertTriangle,
  BatteryWarning,
  X,
  Activity,
  Brain,
  PanelRight,
  Unplug
} from 'lucide-react';
import CartesianMap from './components/CartesianMap.jsx';
import TelemetryPanel from './components/TelemetryPanel.jsx';
import BeaconsBatteryPage from './components/BeaconsBatteryPage.jsx';
import KalmanSettingsPage from './components/KalmanSettingsPage.jsx';
import AiTrainingPage from './components/AiTrainingPage.jsx';
import {
  BrowserPositioningEngine,
  KalmanFilter2D,
  DEFAULT_ROOM,
  DEFAULT_RF_CONFIG,
  DEFAULT_BEACONS_CONFIG
} from './utils/blePositioning.js';
import { parseDxfRaw, scaleDxfToMeters } from './utils/dxfParser.js';
import { predictWKNN, trainMLP, predictMLP, predictHybrid } from './utils/aiPositioning.js';

const STORAGE_KEYS = {
  room: 'tubitak_ble_room_v2',
  rf: 'tubitak_ble_rf_v3',
  beacons: 'tubitak_ble_beacons_v2',
  floorPlan: 'tubitak_ble_floorplan_v1',
  fingerprints: 'tubitak_ble_fingerprints_v1',
  mlpModel: 'tubitak_ble_mlp_v1',
  positioningMode: 'tubitak_ble_pos_mode_v1',
  benchPoints: 'tubitak_ble_bench_points_v1'
};

const DEFAULT_BENCH_POINTS = [
  { id: 1, label: 'N1', x: 1.0, y: 1.0 },
  { id: 2, label: 'N2', x: 2.0, y: 1.5 },
  { id: 3, label: 'N3', x: 3.0, y: 1.0 },
  { id: 4, label: 'N4', x: 1.0, y: 2.0 },
  { id: 5, label: 'N5', x: 3.0, y: 2.0 }
];

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? { ...fallback, ...parsed } : fallback;
  } catch {
    return fallback;
  }
}

function loadBeaconsConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.beacons);
    if (!raw) return DEFAULT_BEACONS_CONFIG;
    const parsed = JSON.parse(raw);
    const merged = {};
    for (const [idStr, def] of Object.entries(DEFAULT_BEACONS_CONFIG)) {
      const saved = parsed?.[idStr];
      merged[idStr] = saved ? { ...def, ...saved, id: Number(idStr) } : { ...def };
    }
    return merged;
  } catch {
    return DEFAULT_BEACONS_CONFIG;
  }
}

export default function App() {
  // 3 Ayri Sayfa: 'map' (Canli Harita) | 'beacons' (Beacon & Pil) | 'settings' (Kalman & Ayarlar)
  const [activePage, setActivePage] = useState('map');

  // Kalici Ayarlar (localStorage)
  const [room, setRoom] = useState(() => loadJson(STORAGE_KEYS.room, DEFAULT_ROOM));
  const [rfConfig, setRfConfig] = useState(() => loadJson(STORAGE_KEYS.rf, DEFAULT_RF_CONFIG));
  const [beaconsConfig, setBeaconsConfig] = useState(() => loadBeaconsConfig());
  const [floorPlan, setFloorPlan] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.floorPlan);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [floorPlanError, setFloorPlanError] = useState(null);

  // Yapay Zeka (RF Fingerprinting + MLP) Durumlari
  const [fingerprints, setFingerprints] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.fingerprints);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [mlpModel, setMlpModel] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.mlpModel);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [positioningMode, setPositioningMode] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.positioningMode) || 'trilateration';
    } catch {
      return 'trilateration';
    }
  });

  // Baglanti ve Mod Durumlari
  const [wsConnected, setWsConnected] = useState(false);
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialPortName, setSerialPortName] = useState(null);
  const [phoneBleActive, setPhoneBleActive] = useState(false);
  const [bleHelpModal, setBleHelpModal] = useState(null);
  const [demoMode, setDemoMode] = useState(false);

  // Harita Gorunum Secenekleri
  const [showCircles, setShowCircles] = useState(true);
  const [showMotionBlur, setShowMotionBlur] = useState(true);
  const [showRawMarker, setShowRawMarker] = useState(true);
  const [showUncertainty, setShowUncertainty] = useState(true);
  const [showTelemetryPanel, setShowTelemetryPanel] = useState(true);
  const [selectedBeaconId, setSelectedBeaconId] = useState(null);

  // Canli Telemetri Verileri
  const [liveTelemetry, setLiveTelemetry] = useState({});
  const [receiver, setReceiver] = useState({
    x: 2.0,
    y: 1.5,
    rawX: 2.0,
    rawY: 1.5,
    vx: 0,
    vy: 0,
    speed: 0,
    uncertainty: 0.5,
    z: 1.0,
    activeCount: 0,
    valid: false
  });
  const [logs, setLogs] = useState([]);

  // 5 sn x 10 Olcum — Nokta Bazli Excel Kaydedici Durumu
  const [benchPoints, setBenchPoints] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.benchPoints);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) && parsed.length === 5 ? parsed : DEFAULT_BENCH_POINTS;
    } catch {
      return DEFAULT_BENCH_POINTS;
    }
  });
  const [selectedPointId, setSelectedPointId] = useState(1);
  const [benchRows, setBenchRows] = useState([]);
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchCountdownSec, setBenchCountdownSec] = useState(5);
  const [benchWindowPackets, setBenchWindowPackets] = useState(0);

  const benchRunningRef = useRef(false);
  const benchWindowPacketsRef = useRef(0);
  const benchRowsRef = useRef([]);
  const benchPointsRef = useRef(benchPoints);
  const selectedPointIdRef = useRef(selectedPointId);
  const receiverRef = useRef(receiver);
  const liveTelemetryRef = useRef(liveTelemetry);

  const webSerialPortRef = useRef(null);
  const webSerialReaderRef = useRef(null);
  const webSerialPipeDoneRef = useRef(null);
  const webSerialManualCloseRef = useRef(false);
  const bleScanRef = useRef(null);
  const bleListenerRef = useRef(null);
  const engineRef = useRef(new BrowserPositioningEngine(rfConfig, room, beaconsConfig));
  const externalKalmanRef = useRef(new KalmanFilter2D(rfConfig.posKalmanQ, rfConfig.posKalmanR));
  const aiKalmanRef = useRef(new KalmanFilter2D(rfConfig.posKalmanQ, rfConfig.posKalmanR));
  const rfConfigRef = useRef(rfConfig);
  const roomRef = useRef(room);
  const beaconsConfigRef = useRef(beaconsConfig);
  const fingerprintsRef = useRef(fingerprints);
  const mlpModelRef = useRef(mlpModel);
  const positioningModeRef = useRef(positioningMode);

  // Ayarlari localStorage ve motorlara senkronize et
  useEffect(() => {
    rfConfigRef.current = rfConfig;
    roomRef.current = room;
    beaconsConfigRef.current = beaconsConfig;
    localStorage.setItem(STORAGE_KEYS.room, JSON.stringify(room));
    localStorage.setItem(STORAGE_KEYS.rf, JSON.stringify(rfConfig));
    localStorage.setItem(STORAGE_KEYS.beacons, JSON.stringify(beaconsConfig));

    engineRef.current.updateConfig(rfConfig, room, beaconsConfig);
    externalKalmanRef.current.setParams(rfConfig.posKalmanQ, rfConfig.posKalmanR);
    aiKalmanRef.current.setParams(rfConfig.posKalmanQ, rfConfig.posKalmanR);
  }, [room, rfConfig, beaconsConfig]);

  // Yapay Zeka verilerini localStorage ve ref'lere senkronize et
  useEffect(() => {
    fingerprintsRef.current = fingerprints;
    try {
      localStorage.setItem(STORAGE_KEYS.fingerprints, JSON.stringify(fingerprints));
    } catch {
      // ignore
    }
  }, [fingerprints]);

  useEffect(() => {
    mlpModelRef.current = mlpModel;
    try {
      if (mlpModel) {
        localStorage.setItem(STORAGE_KEYS.mlpModel, JSON.stringify(mlpModel));
      } else {
        localStorage.removeItem(STORAGE_KEYS.mlpModel);
      }
    } catch {
      // ignore
    }
  }, [mlpModel]);

  useEffect(() => {
    positioningModeRef.current = positioningMode;
    aiKalmanRef.current.reset();
    try {
      localStorage.setItem(STORAGE_KEYS.positioningMode, positioningMode);
    } catch {
      // ignore
    }
  }, [positioningMode]);

  // Kat planini localStorage'a kaydet (buyuk gorsellerde kota hatasini yut)
  useEffect(() => {
    try {
      if (floorPlan) {
        localStorage.setItem(STORAGE_KEYS.floorPlan, JSON.stringify(floorPlan));
      } else {
        localStorage.removeItem(STORAGE_KEYS.floorPlan);
      }
    } catch {
      // localStorage kotasi dolsa bile aktif oturumda calismaya devam et
    }
  }, [floorPlan]);

  useEffect(() => {
    benchRunningRef.current = benchRunning;
  }, [benchRunning]);

  useEffect(() => {
    benchRowsRef.current = benchRows;
  }, [benchRows]);

  useEffect(() => {
    benchPointsRef.current = benchPoints;
    try {
      localStorage.setItem(STORAGE_KEYS.benchPoints, JSON.stringify(benchPoints));
    } catch {
      // ignore
    }
  }, [benchPoints]);

  useEffect(() => {
    selectedPointIdRef.current = selectedPointId;
  }, [selectedPointId]);

  useEffect(() => {
    receiverRef.current = receiver;
  }, [receiver]);

  useEffect(() => {
    liveTelemetryRef.current = liveTelemetry;
  }, [liveTelemetry]);

  const bumpBenchPackets = (count = 1) => {
    if (!benchRunningRef.current) return;
    benchWindowPacketsRef.current += Math.max(1, Number(count) || 1);
    setBenchWindowPackets(benchWindowPacketsRef.current);
  };

  // Her 5 saniyede bir otomatik 1 olcum al (secili nokta icin 10 olcumde otomatik dur)
  useEffect(() => {
    if (!benchRunning) {
      setBenchCountdownSec(5);
      return;
    }

    benchWindowPacketsRef.current = 0;
    setBenchWindowPackets(0);
    let secsLeft = 5;
    setBenchCountdownSec(5);

    const timer = setInterval(() => {
      secsLeft -= 1;
      if (secsLeft > 0) {
        setBenchCountdownSec(secsLeft);
        return;
      }

      // 5 saniye doldu -> olcumu kaydet
      const pt =
        benchPointsRef.current.find((p) => p.id === selectedPointIdRef.current) ||
        benchPointsRef.current[0];
      const existingForPt = benchRowsRef.current.filter((r) => r.pointId === pt.id).length;
      const nextNo = existingForPt + 1;

      const rec = receiverRef.current;
      const now = Date.now();
      const activeList = Object.values(liveTelemetryRef.current || {}).filter(
        (b) => b.enabled && Number.isFinite(b.rssi) && b.lastSeen && now - b.lastSeen <= 8500
      );
      const avgRssi =
        activeList.length > 0
          ? activeList.reduce((s, b) => s + b.rssi, 0) / activeList.length
          : -100;
      const rssiDetail = activeList
        .map((b) => `B${String(b.id).padStart(2, '0')}:${b.rssi.toFixed(1)}`)
        .join(' | ');

      const errorM = Math.hypot(rec.x - pt.x, rec.y - pt.y);
      const errorCm = errorM * 100;
      const pkts = benchWindowPacketsRef.current;
      benchWindowPacketsRef.current = 0;
      setBenchWindowPackets(0);

      const newRow = {
        ts: new Date().toLocaleTimeString('tr-TR'),
        pointId: pt.id,
        pointLabel: pt.label,
        sampleNo: nextNo,
        trueX: pt.x,
        trueY: pt.y,
        kalmanX: rec.x,
        kalmanY: rec.y,
        errorM,
        errorCm,
        avgRssi,
        packets5s: pkts,
        activeCount: activeList.length,
        rssiDetail
      };

      setBenchRows((prev) => [...prev, newRow]);

      if (nextNo >= 10) {
        setBenchRunning(false);
        setBenchCountdownSec(5);
      } else {
        secsLeft = 5;
        setBenchCountdownSec(5);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [benchRunning]);

  const handleToggleBench = (confirmedCoord = null) => {
    if (benchRunning) {
      setBenchRunning(false);
      return;
    }
    const existing = benchRows.filter((r) => r.pointId === selectedPointId).length;
    if (existing >= 10) return;

    if (confirmedCoord && typeof confirmedCoord.x === 'number' && typeof confirmedCoord.y === 'number') {
      const updated = benchPointsRef.current.map((p) =>
        p.id === selectedPointId ? { ...p, x: confirmedCoord.x, y: confirmedCoord.y } : p
      );
      benchPointsRef.current = updated;
      setBenchPoints(updated);
    }

    setBenchRunning(true);
  };

  const handleUpdatePointCoord = (ptId, patch) => {
    setBenchPoints((prev) => prev.map((p) => (p.id === ptId ? { ...p, ...patch } : p)));
  };

  const handleExportBenchCsv = () => {
    if (benchRows.length === 0) return;
    const header =
      'Gercek_Konum;Gercek_X_m;Gercek_Y_m;Nokta;Olcum_No;Kalman_X_m;Kalman_Y_m;Konum_Hatasi_m;Konum_Hatasi_cm;Ort_RSSI_dBm;Paket_Sayisi_5sn;Aktif_Beacon;Zaman;Beacon_RSSI_Detay';
    const rows = benchRows.map((r) =>
      [
        `"(${r.trueX.toFixed(2)}, ${r.trueY.toFixed(2)}) m"`,
        r.trueX.toFixed(2),
        r.trueY.toFixed(2),
        r.pointLabel,
        r.sampleNo,
        r.kalmanX.toFixed(2),
        r.kalmanY.toFixed(2),
        r.errorM.toFixed(3),
        r.errorCm.toFixed(1),
        r.avgRssi.toFixed(1),
        r.packets5s,
        r.activeCount,
        r.ts,
        `"${r.rssiDetail}"`
      ].join(';')
    );
    const bom = '\uFEFF';
    const blob = new Blob([bom + [header, ...rows].join('\r\n')], {
      type: 'text/csv;charset=utf-8;'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tubitak_anten_olcum_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearBench = () => {
    setBenchRunning(false);
    setBenchRows([]);
    benchWindowPacketsRef.current = 0;
    setBenchWindowPackets(0);
  };

  // Secili konum motoruna gore (Klasik / WKNN / MLP / Hibrit) canli alici konumunu hesapla
  const resolveReceiverPosition = (res) => {
    if (!res) return null;
    const mode = positioningModeRef.current;
    if (mode === 'trilateration') return res.receiver;

    const now = Date.now();
    const liveRssiMap = {};
    for (const b of Object.values(res.beacons || {})) {
      if (b.enabled && Number.isFinite(b.rssi) && b.lastSeen && now - b.lastSeen <= 8500) {
        liveRssiMap[b.id] = b.rssi;
      }
    }
    const enabledIds = Object.values(beaconsConfigRef.current)
      .filter((b) => b.enabled)
      .map((b) => b.id);

    let aiPred = null;
    if (mode === 'wknn') {
      aiPred = predictWKNN(fingerprintsRef.current, liveRssiMap, enabledIds, roomRef.current, 3);
    } else if (mode === 'mlp') {
      aiPred = predictMLP(mlpModelRef.current, liveRssiMap, roomRef.current);
    } else if (mode === 'hybrid') {
      aiPred = predictHybrid(
        fingerprintsRef.current,
        mlpModelRef.current,
        liveRssiMap,
        enabledIds,
        roomRef.current
      );
    }

    if (!aiPred) return res.receiver;

    const cfg = rfConfigRef.current;
    const kf = aiKalmanRef.current.update(aiPred.x, aiPred.y, now, roomRef.current);
    return {
      ...res.receiver,
      x: cfg.posKalmanEnabled ? kf.x : aiPred.x,
      y: cfg.posKalmanEnabled ? kf.y : aiPred.y,
      rawX: aiPred.x,
      rawY: aiPred.y,
      vx: kf.vx,
      vy: kf.vy,
      speed: kf.speed,
      uncertainty: kf.uncertainty,
      valid: true
    };
  };

  // Disaridan gelen ham konum (USB/WebSocket) uzerinde 2D Kalman uygula
  const applyExternalPosition = (rawX, rawY, z, activeCount, valid, beaconsSnapshot) => {
    const cfg = rfConfigRef.current;
    const kf = externalKalmanRef.current.update(rawX, rawY, Date.now(), roomRef.current);
    const nextRec = {
      x: cfg.posKalmanEnabled ? kf.x : rawX,
      y: cfg.posKalmanEnabled ? kf.y : rawY,
      rawX,
      rawY,
      vx: kf.vx,
      vy: kf.vy,
      speed: kf.speed,
      uncertainty: kf.uncertainty,
      z: z ?? roomRef.current.fixedZ,
      activeCount,
      valid
    };
    setReceiver(nextRec);
  };

  // 1) WebSocket Koprusu (Yerel ag / PC USB alici)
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
            if (d.beacons && Object.keys(d.beacons).length > 0) {
              setLiveTelemetry((prev) => ({ ...prev, ...d.beacons }));
            }
            if (typeof d.lastPackets === 'number' && d.lastPackets > 0) {
              bumpBenchPackets(d.lastPackets);
            }
            if (d.receiver && d.receiver.valid) {
              const mode = positioningModeRef.current;
              if (mode !== 'trilateration' && d.beacons) {
                const mergedBeacons = {};
                for (const [idStr, cfg] of Object.entries(beaconsConfigRef.current)) {
                  const liveB = d.beacons[idStr] || d.beacons[Number(idStr)];
                  mergedBeacons[idStr] = {
                    ...cfg,
                    ...(liveB || {}),
                    enabled: cfg.enabled
                  };
                }
                const aiRec = resolveReceiverPosition({
                  beacons: mergedBeacons,
                  receiver: {
                    ...d.receiver,
                    rawX: d.receiver.x,
                    rawY: d.receiver.y,
                    vx: 0,
                    vy: 0,
                    speed: 0,
                    uncertainty: 0.5,
                    valid: true
                  }
                });
                if (aiRec) {
                  setReceiver(aiRec);
                } else {
                  applyExternalPosition(
                    d.receiver.x,
                    d.receiver.y,
                    d.receiver.z,
                    d.receiver.activeCount,
                    true,
                    d.beacons
                  );
                }
              } else {
                applyExternalPosition(
                  d.receiver.x,
                  d.receiver.y,
                  d.receiver.z,
                  d.receiver.activeCount,
                  true,
                  d.beacons
                );
              }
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

  // 2) Telefonun / Cihazin Kendi Bluetooth'u ile Konumlandirma (Web Bluetooth Scanning)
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
        'Bluetooth taraması için sayfanın HTTPS üzerinden (Netlify veya yerel HTTPS) açılması gerekiyor.'
      );
      return;
    }

    if (!navigator.bluetooth || typeof navigator.bluetooth.requestLEScan !== 'function') {
      setBleHelpModal(
        'Tarayıcınızda "Web Bluetooth Scanning" kapalı. Android Chrome\'da chrome://flags/#enable-experimental-web-platform-features ayarını Enabled yapıp Chrome\'u yeniden başlatın.'
      );
      return;
    }

    try {
      setDemoMode(false);
      engineRef.current = new BrowserPositioningEngine(rfConfig, room, beaconsConfig);

      const scan = await navigator.bluetooth.requestLEScan({
        acceptAllAdvertisements: true,
        keepRepeatedDevices: true
      });
      bleScanRef.current = scan;

      const onAdv = (event) => {
        let foundId = 0;
        let battery = null;

        if (event.manufacturerData && event.manufacturerData.has(0xffff)) {
          const dv = event.manufacturerData.get(0xffff);
          if (dv && dv.byteLength >= 3) {
            const c0 = String.fromCharCode(dv.getUint8(0));
            const c1 = String.fromCharCode(dv.getUint8(1));
            if (c0 === 'T' && c1 === 'B') {
              foundId = dv.getUint8(2);
              if (dv.byteLength >= 6) {
                battery = {
                  percent: dv.getUint8(4),
                  voltage: dv.getUint8(5) / 50.0
                };
              }
            }
          }
        }

        const devName = event.name || event.device?.name || '';
        if (foundId === 0 && devName.startsWith('TUBITAK_B')) {
          const parsed = parseInt(devName.slice(9), 10);
          if (parsed >= 1 && parsed <= 10) foundId = parsed;
        }

        if (foundId >= 1 && foundId <= 10 && typeof event.rssi === 'number') {
          bumpBenchPackets(1);
          const res = engineRef.current.ingestReading(foundId, event.rssi, battery);
          if (res) {
            const finalRec = resolveReceiverPosition(res);
            setLiveTelemetry(res.beacons);
            setReceiver(finalRec);

            const b = res.beacons[foundId];
            if (b) {
              const batTxt =
                b.batteryPercent != null
                  ? ` | Pil: %${b.batteryPercent} (${b.batteryVoltage?.toFixed(2) ?? '?'}V)`
                  : '';
              setLogs((prev) => [
                ...prev.slice(-30),
                {
                  ts: Date.now(),
                  text: `[TEL-BLE] ${b.name} | RSSI: ${b.rssi?.toFixed(1)} dBm | Mesafe: ${b.distance?.toFixed(2)} m${batTxt}`
                },
                {
                  ts: Date.now(),
                  text: `KONUM -> X: ${finalRec.x.toFixed(2)} m | Y: ${finalRec.y.toFixed(2)} m | Ham:(${finalRec.rawX.toFixed(2)}, ${finalRec.rawY.toFixed(2)}) [Verici: ${finalRec.activeCount}]`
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
        { ts: Date.now(), text: '[TEL-BLE] Cihaz Bluetooth taraması başlatıldı. TUBITAK_Bxx aranıyor...' }
      ]);
    } catch (err) {
      setBleHelpModal(
        `Bluetooth taraması başlatılamadı (${err?.message || err}). Telefonun Bluetooth ve Konum servislerinin açık olduğundan emin olun.`
      );
    }
  };

  useEffect(() => () => stopPhoneBle(), []);

  // Telefon BLE taramasi acikken ekranin kapanmasini engelle (Screen Wake Lock)
  useEffect(() => {
    if (!phoneBleActive || !('wakeLock' in navigator)) return;
    let wakeLock = null;
    let cancelled = false;

    const acquire = async () => {
      try {
        if (!cancelled && document.visibilityState === 'visible') {
          wakeLock = await navigator.wakeLock.request('screen');
        }
      } catch {
        // Desteklenmiyorsa veya pil tasarrufundaysa sessizce gec
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire();
    };

    acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (wakeLock) wakeLock.release().catch(() => {});
    };
  }, [phoneBleActive]);

  // 3) Demo / Simulasyon Modu (Gercek 2D Kalman filtresi + gurultulu ham olcum gosterimi!)
  useEffect(() => {
    if (!demoMode) return;
    let t = 0;
    const demoEngine = new BrowserPositioningEngine(rfConfigRef.current, roomRef.current, beaconsConfig);

    const timer = setInterval(() => {
      t += 0.28;
      const curRoom = roomRef.current;
      demoEngine.updateConfig(rfConfigRef.current, curRoom, beaconsConfig);

      const trueX = curRoom.maxX * (0.5 + 0.34 * Math.sin(t * 0.65));
      const trueY = curRoom.maxY * (0.5 + 0.34 * Math.sin(t * 1.05 + 0.5));
      const now = Date.now();

      const simBat = {
        1: { percent: 86, voltage: 4.02 },
        2: { percent: 64, voltage: 3.79 },
        3: { percent: 39, voltage: 3.56 },
        4: { percent: 16, voltage: 3.38 },
        5: { percent: 36, voltage: 3.54 },
        6: { percent: 34, voltage: 3.54 }
      };

      let lastRes = null;
      const enabledBeacons = Object.values(beaconsConfig).filter((b) => b.enabled);
      enabledBeacons.forEach((b) => {
        const dTrue = Math.max(0.25, Math.hypot(trueX - b.x, trueY - b.y));
        // Gercekci multipath RSSI gurultusu (+/- 3.5 dBm) -> Kalman etkisini net gosterir
        const noisyRssi =
          rfConfigRef.current.txPower1m -
          10 * rfConfigRef.current.pathLossN * Math.log10(dTrue) +
          (Math.random() - 0.5) * 7.0;
        lastRes = demoEngine.ingestReading(b.id, noisyRssi, simBat[b.id] || { percent: 72, voltage: 3.88 });
      });

      if (lastRes) {
        bumpBenchPackets(enabledBeacons.length);
        const finalRec = resolveReceiverPosition(lastRes);
        setLiveTelemetry(lastRes.beacons);
        setReceiver(finalRec);
        setLogs((prev) => [
          ...prev.slice(-26),
          {
            ts: now,
            text: `KONUM -> Kalman:(${finalRec.x.toFixed(2)}, ${finalRec.y.toFixed(2)}) | Ham:(${finalRec.rawX.toFixed(2)}, ${finalRec.rawY.toFixed(2)}) [Verici: ${finalRec.activeCount}]`
          }
        ]);
      }
    }, 450);

    return () => clearInterval(timer);
  }, [demoMode, beaconsConfig]);

  // 4) Web Serial API (PC'den dogrudan USB — Baglan & Guvenli Baglanti Kesme)
  const disconnectWebSerial = async (silent = false) => {
    webSerialManualCloseRef.current = true;
    try {
      if (webSerialReaderRef.current) {
        await webSerialReaderRef.current.cancel();
      }
    } catch {
      // ignore
    }
    try {
      if (webSerialPipeDoneRef.current) {
        await webSerialPipeDoneRef.current.catch(() => {});
      }
    } catch {
      // ignore
    }
    try {
      if (webSerialPortRef.current) {
        await webSerialPortRef.current.close();
      }
    } catch {
      // ignore
    }
    webSerialReaderRef.current = null;
    webSerialPipeDoneRef.current = null;
    webSerialPortRef.current = null;
    setSerialConnected(false);
    setSerialPortName(null);
    if (!silent) {
      setLogs((prev) => [...prev.slice(-35), { ts: Date.now(), text: '[USB] Seri port bağlantısı kapatıldı.' }]);
    }
  };

  useEffect(() => {
    if (!('serial' in navigator)) return;
    const onDisconnect = (e) => {
      if (webSerialPortRef.current && e.target === webSerialPortRef.current) {
        webSerialReaderRef.current = null;
        webSerialPipeDoneRef.current = null;
        webSerialPortRef.current = null;
        setSerialConnected(false);
        setSerialPortName(null);
        setBenchRunning(false);
        setBleHelpModal('USB alıcı bağlantısı kesildi! Kabloyu kontrol edip tekrar "USB Alıcı" butonuna basın.');
      }
    };
    navigator.serial.addEventListener('disconnect', onDisconnect);
    return () => {
      navigator.serial.removeEventListener('disconnect', onDisconnect);
      disconnectWebSerial(true);
    };
  }, []);

  const connectWebSerial = async () => {
    if (!('serial' in navigator)) {
      setBleHelpModal('Tarayıcınız Web Serial API desteklemiyor (PC Chrome/Edge gereklidir).');
      return;
    }
    try {
      webSerialManualCloseRef.current = false;
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });
      webSerialPortRef.current = port;
      setBleHelpModal(null);
      setDemoMode(false);
      stopPhoneBle();
      setSerialConnected(true);
      setSerialPortName('WebSerial');

      const decoder = new TextDecoderStream();
      webSerialPipeDoneRef.current = port.readable.pipeTo(decoder.writable);
      const reader = decoder.readable.getReader();
      webSerialReaderRef.current = reader;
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
            /TUBITAK_B(\d+)\s*\|\s*RSSI:\s*([-\d.]+)\s*dBm\s*\|\s*Mesafe:\s*([-\d.]+)\s*m\s*\|\s*Konum:\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)(?:\s*\|\s*Pil:\s*%(\d+)\s*\(([\d.]+)V\))?(?:\s*\|\s*Paket:\s*(\d+))?/i
          );
          if (bm) {
            const id = parseInt(bm[1], 10);
            const hasBattery = bm[7] !== undefined && bm[8] !== undefined;
            const pkts = bm[9] !== undefined ? parseInt(bm[9], 10) : 1;
            const rssi = parseFloat(bm[2]);
            const bat = hasBattery
              ? { percent: parseInt(bm[7], 10), voltage: parseFloat(bm[8]) }
              : null;
            bumpBenchPackets(pkts);
            const res = engineRef.current.ingestReading(id, rssi, bat);
            if (res) {
              const finalRec = resolveReceiverPosition(res);
              setLiveTelemetry(res.beacons);
              setReceiver(finalRec);
            }
          }
        }
      }
    } catch (err) {
      if (!webSerialManualCloseRef.current && err?.name !== 'NotFoundError') {
        console.error('Web Serial hatasi:', err);
        setBleHelpModal(`USB alıcı bağlantısı kesildi veya açılamadı (${err?.message || err}).`);
      }
    } finally {
      if (webSerialPortRef.current) {
        await disconnectWebSerial(true);
      } else {
        setSerialConnected(false);
        setSerialPortName(null);
      }
    }
  };

  // Tum B01..B10 listesi (kullanici koordinatlari + canli RSSI/pil verisi birlesik)
  const allBeaconsList = useMemo(() => {
    const now = Date.now();
    return Object.values(beaconsConfig)
      .sort((a, b) => a.id - b.id)
      .map((cfg) => {
        const live = liveTelemetry[cfg.id] || {};
        const lastSeen = live.lastSeen || 0;
        const clampedBat =
          live.batteryPercent !== null && live.batteryPercent !== undefined && Number.isFinite(live.batteryPercent)
            ? Math.max(0, Math.min(100, Math.round(live.batteryPercent)))
            : null;
        return {
          ...cfg,
          rssi: live.rssi ?? null,
          distance: live.distance ?? null,
          batteryPercent: clampedBat,
          batteryVoltage: live.batteryVoltage ?? null,
          lastSeen,
          active: cfg.enabled && lastSeen > 0 && now - lastSeen < 8500
        };
      });
  }, [beaconsConfig, liveTelemetry, receiver]);

  const mapBeaconsList = useMemo(
    () => allBeaconsList.filter((b) => b.enabled),
    [allBeaconsList]
  );

  const activeBeaconCount = mapBeaconsList.filter((b) => b.active).length;

  const lowBatteryList = useMemo(
    () =>
      mapBeaconsList.filter(
        (b) => b.batteryPercent !== null && b.batteryPercent !== undefined && b.batteryPercent <= 20
      ),
    [mapBeaconsList]
  );

  const handleUpdateBeacon = (id, patch) => {
    setBeaconsConfig((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch }
    }));
  };

  const handleResetDefaults = () => {
    setRoom(DEFAULT_ROOM);
    setBeaconsConfig(DEFAULT_BEACONS_CONFIG);
  };

  // AutoCAD DXF veya Gorsel Kat Plani Yukleme
  const handleUploadFloorPlan = async (file) => {
    setFloorPlanError(null);
    const lower = file.name.toLowerCase();

    if (lower.endsWith('.dxf')) {
      try {
        const text = await file.text();
        if (text.startsWith('AutoCAD Binary DXF')) {
          throw new Error(
            'Binary DXF algılandı. AutoCAD\'de "Farklı Kaydet -> AutoCAD DXF (ASCII)" olarak kaydedip tekrar yükleyin.'
          );
        }
        const parsed = parseDxfRaw(text);
        const scaled = scaleDxfToMeters(parsed, parsed.detectedUnit);
        setFloorPlan({
          type: 'dxf',
          name: file.name,
          unit: parsed.detectedUnit,
          factor: scaled.factor,
          rawWidth: parsed.rawWidth,
          rawHeight: parsed.rawHeight,
          segments: parsed.segments,
          circles: parsed.circles,
          entityCount: parsed.entityCount,
          opacity: 0.8
        });
        setRoom((prev) => ({
          ...prev,
          maxX: scaled.widthM,
          maxY: scaled.heightM
        }));
      } catch (err) {
        setFloorPlanError(err?.message || 'DXF dosyası okunamadı.');
      }
      return;
    }

    if (/\.(png|jpe?g|webp|svg)$/i.test(lower)) {
      const reader = new FileReader();
      reader.onload = () => {
        setFloorPlan({
          type: 'image',
          name: file.name,
          dataUrl: reader.result,
          opacity: 0.45
        });
      };
      reader.onerror = () => setFloorPlanError('Görsel dosyası okunamadı.');
      reader.readAsDataURL(file);
      return;
    }

    setFloorPlanError('Desteklenmeyen dosya türü. Lütfen .dxf, .png, .jpg veya .svg yükleyin.');
  };

  const handleChangeFloorPlanUnit = (newUnit) => {
    if (!floorPlan || floorPlan.type !== 'dxf') return;
    const scaled = scaleDxfToMeters(floorPlan, newUnit);
    setFloorPlan((prev) => ({
      ...prev,
      unit: newUnit,
      factor: scaled.factor
    }));
    setRoom((prev) => ({
      ...prev,
      maxX: scaled.widthM,
      maxY: scaled.heightM
    }));
  };

  const handleChangeFloorPlanOpacity = (opacity) => {
    setFloorPlan((prev) => (prev ? { ...prev, opacity } : prev));
  };

  const handleClearFloorPlan = () => {
    setFloorPlan(null);
    setFloorPlanError(null);
  };

  // Yapay Zeka (Fingerprinting & MLP) Yonetim Fonksiyonlari
  const handleAddFingerprint = (fp) => {
    setFingerprints((prev) => {
      // Ayni planId veya ayni koordinata (<5 cm) tekrar olcum yapildiysa eskisini guncelle
      const existingIdx = prev.findIndex(
        (item) =>
          (fp.planId && item.planId === fp.planId) ||
          (Math.hypot(item.x - fp.x, item.y - fp.y) < 0.05)
      );
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = { ...fp, id: prev[existingIdx].id };
        return next;
      }
      return [...prev, fp];
    });
  };

  const handleDeleteFingerprint = (id) => {
    setFingerprints((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearFingerprints = () => {
    setFingerprints([]);
    setMlpModel(null);
    setPositioningMode('trilateration');
  };

  const handleTrainMlp = () => {
    const enabledIds = Object.values(beaconsConfig)
      .filter((b) => b.enabled)
      .map((b) => b.id);
    const trained = trainMLP(fingerprints, enabledIds, room);
    setMlpModel(trained);
    return trained;
  };

  const handleExportDataset = () => {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      room,
      fingerprints,
      mlpModel
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tubitak_ai_dataset_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportDataset = (jsonText) => {
    const data = JSON.parse(jsonText);
    const list = Array.isArray(data) ? data : data?.fingerprints;
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error('JSON içinde geçerli referans noktası bulunamadı.');
    }
    setFingerprints(list);
    if (data?.mlpModel && Array.isArray(data.mlpModel.beaconIds)) {
      setMlpModel(data.mlpModel);
    }
    return list.length;
  };

  const navItems = [
    { id: 'map', label: 'Canlı Harita', icon: MapIcon },
    { id: 'ai', label: 'Yapay Zeka', icon: Brain, badge: fingerprints.length > 0 ? String(fingerprints.length) : undefined },
    { id: 'beacons', label: 'Beacon & Pil', icon: Radio, badge: `${activeBeaconCount}/${mapBeaconsList.length}` },
    { id: 'settings', label: 'Kalman & Ayar', icon: Sliders }
  ];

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
                2D Kalman Konumlandırma
              </p>
            </div>
          </div>

          {/* MASAUSTU 3 SAYFA SEKMELERI */}
          <nav className="hidden md:flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/70 p-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActivePage(item.id)}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    isActive
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                  {item.badge && (
                    <span className="rounded-full bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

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
                        : 'border-slate-700 bg-slate-900 text-slate-300'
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
                      : 'Hazır'}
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

      {/* MOBIL 4 SAYFA SEKMELERI (USTTE - NETLIFY ROZETINDEN UZAK) */}
      <nav className="shrink-0 border-b border-slate-800/80 bg-[#070b16]/95 px-2 py-1.5 md:hidden">
        <div className="grid grid-cols-4 gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActivePage(item.id)}
                className={`flex items-center justify-center gap-1 rounded-xl px-1 py-2 text-[10.5px] font-semibold transition ${
                  isActive
                    ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 shadow-[0_0_12px_rgba(6,182,212,0.14)]'
                    : 'border border-slate-800/80 bg-slate-900/50 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* DUSUK PIL UYARI BANDI */}
      {lowBatteryList.length > 0 && (
        <div className="shrink-0 border-b border-rose-500/35 bg-rose-950/60 px-3 py-1.5 text-xs text-rose-200">
          <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BatteryWarning className="h-4 w-4 shrink-0 text-rose-400" />
              <span>
                <strong>Düşük Pil Uyarısı:</strong>{' '}
                {lowBatteryList.map((b) => `${b.name} (%${b.batteryPercent})`).join(', ')}
              </span>
            </div>
            {activePage !== 'beacons' && (
              <button
                onClick={() => setActivePage('beacons')}
                className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/30"
              >
                Pilleri Gör
              </button>
            )}
          </div>
        </div>
      )}

      {/* BLUETOOTH BILGI / UYARI KUTUSU */}
      {bleHelpModal && (
        <div className="shrink-0 border-b border-amber-500/30 bg-amber-950/50 px-3 py-2 text-xs text-amber-200">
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

      {/* ANA ICERIK — 3 AYRI SAYFA */}
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 min-h-0 flex-col p-2.5 pb-14 sm:p-4 md:pb-4">
        {/* SAYFA 1: CANLI HARITA (SADECE KONUM TAKIBI) */}
        {activePage === 'map' && (
          <section className="flex flex-1 min-h-0 flex-col gap-2">
            {/* Harita Kontrol Seridi */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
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
                  onClick={() => setRfConfig((prev) => ({ ...prev, posKalmanEnabled: !prev.posKalmanEnabled }))}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    rfConfig.posKalmanEnabled
                      ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5" />
                  <span>2D Kalman {rfConfig.posKalmanEnabled ? 'Açık' : 'Kapalı'}</span>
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
                  <span>İz</span>
                </button>

                {/* Hizli Klasik / Yapay Zeka Konum Motoru Gecisi */}
                {fingerprints.length > 0 && (
                  <button
                    onClick={() => {
                      const order = mlpModel
                        ? ['trilateration', 'wknn', 'mlp', 'hybrid']
                        : ['trilateration', 'wknn'];
                      const next = order[(order.indexOf(positioningMode) + 1) % order.length];
                      setPositioningMode(next);
                    }}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                      positioningMode !== 'trilateration'
                        ? 'border-purple-400/60 bg-purple-500/20 text-purple-200'
                        : 'border-slate-700 bg-slate-950/70 text-slate-300 hover:border-purple-500/40'
                    }`}
                  >
                    <Brain className="h-3.5 w-3.5" />
                    <span>
                      {positioningMode === 'trilateration'
                        ? 'Mod: Klasik'
                        : positioningMode === 'wknn'
                          ? 'Mod: AI (WKNN)'
                          : positioningMode === 'mlp'
                            ? 'Mod: AI (MLP)'
                            : 'Mod: Hibrit'}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {serialConnected && serialPortName === 'WebSerial' ? (
                  <button
                    onClick={() => disconnectWebSerial(false)}
                    className="hidden sm:flex items-center gap-1.5 rounded-lg border border-rose-500/45 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 transition"
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    <span>USB Kes</span>
                  </button>
                ) : (
                  !serialConnected &&
                  !demoMode &&
                  !phoneBleActive && (
                    <button
                      onClick={connectWebSerial}
                      className="hidden sm:flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-cyan-500/40 transition"
                    >
                      <Usb className="h-3.5 w-3.5" />
                      <span>USB Alıcı</span>
                    </button>
                  )
                )}

                <button
                  onClick={() => setShowTelemetryPanel((v) => !v)}
                  className={`hidden lg:flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    showTelemetryPanel
                      ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                  }`}
                  title="Masaüstü yan telemetri panelini aç/kapat"
                >
                  <PanelRight className="h-3.5 w-3.5" />
                  <span>Telemetri</span>
                </button>
              </div>
            </div>

            {/* CANLI KONUM & HIZ OZET SERIDI (HARITANIN USTUNDE - ROZETTEN TAMAMEN UZAK) */}
            <div className="grid shrink-0 grid-cols-4 gap-1.5">
              <div className="rounded-xl border border-slate-800/90 bg-slate-900/80 px-2 py-1.5 text-center">
                <div className="text-[9.5px] uppercase tracking-wider text-slate-400">X</div>
                <div className="font-mono text-sm font-bold text-cyan-300">
                  {receiver.x.toFixed(2)}<span className="ml-0.5 text-[10px] text-slate-500">m</span>
                </div>
              </div>
              <div className="rounded-xl border border-slate-800/90 bg-slate-900/80 px-2 py-1.5 text-center">
                <div className="text-[9.5px] uppercase tracking-wider text-slate-400">Y</div>
                <div className="font-mono text-sm font-bold text-emerald-300">
                  {receiver.y.toFixed(2)}<span className="ml-0.5 text-[10px] text-slate-500">m</span>
                </div>
              </div>
              <div className="rounded-xl border border-slate-800/90 bg-slate-900/80 px-2 py-1.5 text-center">
                <div className="text-[9.5px] uppercase tracking-wider text-slate-400">Hız</div>
                <div className="font-mono text-sm font-bold text-amber-300">
                  {(receiver.speed ?? 0).toFixed(2)}<span className="ml-0.5 text-[10px] text-slate-500">m/s</span>
                </div>
              </div>
              <div className="rounded-xl border border-slate-800/90 bg-slate-900/80 px-2 py-1.5 text-center">
                <div className="text-[9.5px] uppercase tracking-wider text-slate-400">Aktif</div>
                <div className="font-mono text-sm font-bold text-violet-300">
                  {activeBeaconCount}<span className="text-xs text-slate-500">/{mapBeaconsList.length}</span>
                </div>
              </div>
            </div>

            {/* Tam Ekran Kartezyen Harita + Masaustunde Acilip Kapanabilir Yan Telemetri Paneli */}
            <div className="flex flex-1 min-h-0 gap-3">
              <div className="flex-1 min-w-0 min-h-0">
                <CartesianMap
                  beacons={mapBeaconsList}
                  receiver={receiver}
                  room={room}
                  floorPlan={floorPlan}
                  fingerprints={positioningMode !== 'trilateration' ? fingerprints : []}
                  showCircles={showCircles}
                  showMotionBlur={showMotionBlur}
                  showRawMarker={showRawMarker}
                  showUncertainty={showUncertainty}
                  selectedBeaconId={selectedBeaconId}
                  onSelectBeacon={setSelectedBeaconId}
                />
              </div>

              {showTelemetryPanel && (
                <aside className="hidden lg:block w-[340px] shrink-0 min-h-0">
                  <TelemetryPanel
                    beacons={mapBeaconsList}
                    receiver={receiver}
                    logs={logs}
                    selectedBeaconId={selectedBeaconId}
                    onSelectBeacon={setSelectedBeaconId}
                  />
                </aside>
              )}
            </div>
          </section>
        )}

        {/* SAYFA 2: YAPAY ZEKA (RF FINGERPRINTING & MLP SINIR AGI) */}
        {activePage === 'ai' && (
          <AiTrainingPage
            room={room}
            floorPlan={floorPlan}
            beacons={mapBeaconsList}
            receiver={receiver}
            fingerprints={fingerprints}
            mlpModel={mlpModel}
            positioningMode={positioningMode}
            onChangePositioningMode={setPositioningMode}
            onAddFingerprint={handleAddFingerprint}
            onDeleteFingerprint={handleDeleteFingerprint}
            onClearFingerprints={handleClearFingerprints}
            onTrainMlp={handleTrainMlp}
            onExportDataset={handleExportDataset}
            onImportDataset={handleImportDataset}
            phoneBleActive={phoneBleActive}
            onTogglePhoneBle={togglePhoneBle}
            demoMode={demoMode}
            onToggleDemo={() => {
              if (phoneBleActive) stopPhoneBle();
              setDemoMode((v) => !v);
            }}
          />
        )}

        {/* SAYFA 2: BEACON KONUM GIRISI & PIL YUZDELERI */}
        {activePage === 'beacons' && (
          <BeaconsBatteryPage
            room={room}
            onChangeRoom={setRoom}
            beacons={allBeaconsList}
            onUpdateBeacon={handleUpdateBeacon}
            onResetDefaults={handleResetDefaults}
            floorPlan={floorPlan}
            floorPlanError={floorPlanError}
            onUploadFloorPlan={handleUploadFloorPlan}
            onChangeFloorPlanUnit={handleChangeFloorPlanUnit}
            onChangeFloorPlanOpacity={handleChangeFloorPlanOpacity}
            onClearFloorPlan={handleClearFloorPlan}
          />
        )}

        {/* SAYFA 4: 2D KALMAN, RF KALIBRASYON & 5 SN x 10 OLCUM */}
        {activePage === 'settings' && (
          <KalmanSettingsPage
            rfConfig={rfConfig}
            onChangeRfConfig={(patch) => setRfConfig((prev) => ({ ...prev, ...patch }))}
            onResetRfConfig={() => setRfConfig(DEFAULT_RF_CONFIG)}
            showRawMarker={showRawMarker}
            onToggleRawMarker={() => setShowRawMarker((v) => !v)}
            showUncertainty={showUncertainty}
            onToggleUncertainty={() => setShowUncertainty((v) => !v)}
            beacons={mapBeaconsList}
            receiver={receiver}
            benchPoints={benchPoints}
            selectedPointId={selectedPointId}
            onSelectPoint={setSelectedPointId}
            onUpdatePointCoord={handleUpdatePointCoord}
            benchRows={benchRows}
            benchRunning={benchRunning}
            benchCountdownSec={benchCountdownSec}
            benchWindowPackets={benchWindowPackets}
            onToggleBench={handleToggleBench}
            onExportBenchCsv={handleExportBenchCsv}
            onClearBench={handleClearBench}
            logs={logs}
          />
        )}
      </main>
    </div>
  );
}
