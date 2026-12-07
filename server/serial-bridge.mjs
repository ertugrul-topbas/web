import { SerialPort } from 'serialport';
import { ReadlineParser } from '@serialport/parser-readline';
import { WebSocketServer } from 'ws';

const WS_PORT = 8765;
const PREFERRED_PORT = process.env.SERIAL_PORT || 'COM6';
const BAUD_RATE = 115200;

const wss = new WebSocketServer({ port: WS_PORT, host: '0.0.0.0' });

let activeSerial = null;
let currentPortPath = null;
let isConnecting = false;

const state = {
  connected: false,
  port: null,
  lastUpdate: 0,
  receiver: { x: 1.33, y: 2.0, z: 1.0, activeCount: 0, valid: false },
  beacons: {},
  logs: []
};

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(msg);
    }
  }
}

function pushLog(line) {
  const clean = line.trim();
  if (!clean || clean.startsWith('---')) return;
  state.logs.push({ ts: Date.now(), text: clean });
  if (state.logs.length > 40) state.logs.shift();
}

// alici.ino / alici_esp32u.ino ciktisini ayristirir:
//   TUBITAK_B01 | RSSI:  -86.9 dBm | Mesafe: 1.82 m | Konum:(0.0, 0.0, 1.0) | Pil: %39 (3.56V)
//   KONUM -> X: 0.53 m | Y: 1.94 m | Z: 1.00 m  [Verici: 3]
function parseLine(rawLine) {
  const line = rawLine.trim();
  if (!line) return;
  pushLog(line);

  const beaconMatch = line.match(
    /TUBITAK_B(\d+)\s*\|\s*RSSI:\s*([-\d.]+)\s*dBm\s*\|\s*Mesafe:\s*([-\d.]+)\s*m\s*\|\s*Konum:\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)(?:\s*\|\s*Pil:\s*%(\d+)\s*\(([\d.]+)V\))?(?:\s*\|\s*Paket:\s*(\d+))?/i
  );
  if (beaconMatch) {
    const id = parseInt(beaconMatch[1], 10);
    const prev = state.beacons[id] || {};
    const hasBattery = beaconMatch[7] !== undefined && beaconMatch[8] !== undefined;
    const pkts = beaconMatch[9] !== undefined ? parseInt(beaconMatch[9], 10) : 1;
    state.beacons[id] = {
      id,
      name: `TUBITAK_B${String(id).padStart(2, '0')}`,
      rssi: parseFloat(beaconMatch[2]),
      distance: parseFloat(beaconMatch[3]),
      x: parseFloat(beaconMatch[4]),
      y: parseFloat(beaconMatch[5]),
      z: parseFloat(beaconMatch[6]),
      batteryPercent: hasBattery
        ? Math.max(0, Math.min(100, parseInt(beaconMatch[7], 10)))
        : (prev.batteryPercent ?? null),
      batteryVoltage: hasBattery ? parseFloat(beaconMatch[8]) : (prev.batteryVoltage ?? null),
      lastSeen: Date.now()
    };
    state.lastUpdate = Date.now();
    broadcast({ type: 'state', data: { ...state, lastPackets: pkts } });
    return;
  }

  const posMatch = line.match(
    /KONUM.*?->\s*X:\s*([-\d.]+)\s*m\s*\|\s*Y:\s*([-\d.]+)\s*m\s*\|\s*Z:\s*([-\d.]+)\s*m.*?\[Verici:\s*(\d+)/i
  );
  if (posMatch) {
    state.receiver = {
      x: parseFloat(posMatch[1]),
      y: parseFloat(posMatch[2]),
      z: parseFloat(posMatch[3]),
      activeCount: parseInt(posMatch[4], 10),
      valid: true
    };
    state.lastUpdate = Date.now();
    broadcast({ type: 'state', data: state });
    return;
  }

  if (line.includes('bulunamadi')) {
    state.receiver.activeCount = 0;
    state.lastUpdate = Date.now();
    broadcast({ type: 'state', data: state });
  }
}

async function findEspPort() {
  const ports = await SerialPort.list();
  const preferred = ports.find((p) => p.path.toUpperCase() === PREFERRED_PORT.toUpperCase());
  if (preferred) return preferred.path;

  const cp210 = ports.find(
    (p) =>
      (p.manufacturer && /silicon|cp210|ch340|espressif/i.test(p.manufacturer)) ||
      (p.friendlyName && /cp210|ch340|usb seri/i.test(p.friendlyName))
  );
  return cp210 ? cp210.path : null;
}

async function connectSerial() {
  if (isConnecting || activeSerial?.isOpen) return;
  isConnecting = true;

  try {
    const portPath = await findEspPort();
    if (!portPath) {
      state.connected = false;
      state.port = null;
      broadcast({ type: 'state', data: state });
      return;
    }

    const port = new SerialPort({
      path: portPath,
      baudRate: BAUD_RATE,
      autoOpen: false
    });

    port.open((err) => {
      if (err) {
        console.log(`[Bridge] ${portPath} acilamadi: ${err.message}`);
        state.connected = false;
        state.port = null;
        broadcast({ type: 'state', data: state });
        return;
      }

      // NodeMCU-32S reset tetiklememek icin DTR/RTS dusuk tut
      port.set({ dtr: false, rts: false }, () => {});

      activeSerial = port;
      currentPortPath = portPath;
      state.connected = true;
      state.port = portPath;
      console.log(`[Bridge] Baglandi -> ${portPath} @ ${BAUD_RATE} baud`);
      broadcast({ type: 'state', data: state });

      const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
      parser.on('data', parseLine);

      port.on('close', () => {
        console.log(`[Bridge] ${portPath} baglantisi kapandi.`);
        activeSerial = null;
        currentPortPath = null;
        state.connected = false;
        state.port = null;
        broadcast({ type: 'state', data: state });
      });

      port.on('error', (e) => {
        console.log(`[Bridge] Seri port hatasi: ${e.message}`);
      });
    });
  } finally {
    isConnecting = false;
  }
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'state', data: state }));
});

console.log(`[Bridge] WebSocket sunucusu hazir: ws://0.0.0.0:${WS_PORT}`);
connectSerial();
setInterval(connectSerial, 3000);
