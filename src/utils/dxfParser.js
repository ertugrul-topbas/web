// ============================================================================
// Hafif, bagimliliksiz AutoCAD ASCII DXF Kat Plani Ayristirici
// Desteklenen AutoCAD varliklari: LINE, LWPOLYLINE, POLYLINE/VERTEX, CIRCLE, ARC
// ============================================================================

export const UNIT_SCALES = {
  mm: 0.001,
  cm: 0.01,
  m: 1.0
};

function detectHeaderUnit(pairs) {
  for (let i = 0; i < pairs.length - 1; i++) {
    if (pairs[i].code === 9 && pairs[i].value === '$INSUNITS') {
      const next = pairs[i + 1];
      if (next && next.code === 70) {
        const u = parseInt(next.value, 10);
        if (u === 4) return 'mm';
        if (u === 5) return 'cm';
        if (u === 6) return 'm';
      }
    }
  }
  return null;
}

export function parseDxfRaw(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(code)) continue;
    pairs.push({ code, value: lines[i + 1].trim() });
  }

  const headerUnit = detectHeaderUnit(pairs);

  // ENTITIES bolumunu bul
  let idx = 0;
  while (idx < pairs.length) {
    if (pairs[idx].code === 2 && pairs[idx].value.toUpperCase() === 'ENTITIES') {
      idx++;
      break;
    }
    idx++;
  }

  const rawSegments = []; // [x1, y1, x2, y2]
  const rawCircles = [];  // [cx, cy, r]

  const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };

  while (idx < pairs.length) {
    const p = pairs[idx];
    if (p.code === 0 && p.value.toUpperCase() === 'ENDSEC') break;

    if (p.code === 0) {
      const type = p.value.toUpperCase();
      idx++;

      if (type === 'LINE') {
        let x1 = 0, y1 = 0, x2 = 0, y2 = 0;
        while (idx < pairs.length && pairs[idx].code !== 0) {
          const { code, value } = pairs[idx++];
          if (code === 10) x1 = num(value);
          else if (code === 20) y1 = num(value);
          else if (code === 11) x2 = num(value);
          else if (code === 21) y2 = num(value);
        }
        rawSegments.push([x1, y1, x2, y2]);
        continue;
      }

      if (type === 'LWPOLYLINE') {
        const pts = [];
        let closed = false;
        let curX = null;
        while (idx < pairs.length && pairs[idx].code !== 0) {
          const { code, value } = pairs[idx++];
          if (code === 70) {
            closed = (parseInt(value, 10) & 1) === 1;
          } else if (code === 10) {
            curX = num(value);
          } else if (code === 20 && curX !== null) {
            pts.push([curX, num(value)]);
            curX = null;
          }
        }
        for (let k = 0; k + 1 < pts.length; k++) {
          rawSegments.push([pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]]);
        }
        if (closed && pts.length >= 3) {
          const last = pts[pts.length - 1];
          rawSegments.push([last[0], last[1], pts[0][0], pts[0][1]]);
        }
        continue;
      }

      if (type === 'POLYLINE') {
        let closed = false;
        while (idx < pairs.length && pairs[idx].code !== 0) {
          const { code, value } = pairs[idx++];
          if (code === 70) closed = (parseInt(value, 10) & 1) === 1;
        }
        const pts = [];
        while (idx < pairs.length) {
          if (pairs[idx].code === 0) {
            const sub = pairs[idx].value.toUpperCase();
            idx++;
            if (sub === 'SEQEND') {
              while (idx < pairs.length && pairs[idx].code !== 0) idx++;
              break;
            }
            if (sub === 'VERTEX') {
              let vx = 0, vy = 0;
              while (idx < pairs.length && pairs[idx].code !== 0) {
                const { code, value } = pairs[idx++];
                if (code === 10) vx = num(value);
                else if (code === 20) vy = num(value);
              }
              pts.push([vx, vy]);
            }
          } else {
            idx++;
          }
        }
        for (let k = 0; k + 1 < pts.length; k++) {
          rawSegments.push([pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]]);
        }
        if (closed && pts.length >= 3) {
          const last = pts[pts.length - 1];
          rawSegments.push([last[0], last[1], pts[0][0], pts[0][1]]);
        }
        continue;
      }

      if (type === 'CIRCLE') {
        let cx = 0, cy = 0, r = 0;
        while (idx < pairs.length && pairs[idx].code !== 0) {
          const { code, value } = pairs[idx++];
          if (code === 10) cx = num(value);
          else if (code === 20) cy = num(value);
          else if (code === 40) r = num(value);
        }
        if (r > 0) rawCircles.push([cx, cy, r]);
        continue;
      }

      if (type === 'ARC') {
        let cx = 0, cy = 0, r = 0, a1 = 0, a2 = 360;
        while (idx < pairs.length && pairs[idx].code !== 0) {
          const { code, value } = pairs[idx++];
          if (code === 10) cx = num(value);
          else if (code === 20) cy = num(value);
          else if (code === 40) r = num(value);
          else if (code === 50) a1 = num(value);
          else if (code === 51) a2 = num(value);
        }
        if (r > 0) {
          let sweep = a2 - a1;
          if (sweep <= 0) sweep += 360;
          const steps = Math.max(8, Math.min(36, Math.ceil(sweep / 12)));
          let prevX = cx + r * Math.cos((a1 * Math.PI) / 180);
          let prevY = cy + r * Math.sin((a1 * Math.PI) / 180);
          for (let s = 1; s <= steps; s++) {
            const ang = ((a1 + (sweep * s) / steps) * Math.PI) / 180;
            const nx = cx + r * Math.cos(ang);
            const ny = cy + r * Math.sin(ang);
            rawSegments.push([prevX, prevY, nx, ny]);
            prevX = nx;
            prevY = ny;
          }
        }
        continue;
      }
    } else {
      idx++;
    }
  }

  // Sinir kutusu (bounding box) hesapla
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const expand = (x, y) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (const [x1, y1, x2, y2] of rawSegments) {
    expand(x1, y1);
    expand(x2, y2);
  }
  for (const [cx, cy, r] of rawCircles) {
    expand(cx - r, cy - r);
    expand(cx + r, cy + r);
  }

  if (!Number.isFinite(minX)) {
    throw new Error('DXF dosyasında çizilebilir duvar/çizgi (LINE, POLYLINE, ARC, CIRCLE) bulunamadı.');
  }

  const rawW = Math.max(1e-6, maxX - minX);
  const rawH = Math.max(1e-6, maxY - minY);
  const maxDim = Math.max(rawW, rawH);

  // Header birimi yoksa boyuta gore akilli tahmin yap
  let detectedUnit = headerUnit;
  if (!detectedUnit) {
    if (maxDim > 800) detectedUnit = 'mm';
    else if (maxDim > 60) detectedUnit = 'cm';
    else detectedUnit = 'm';
  }

  // (0,0) orijinine hizalanmis ham geometri (secilen birime gore aninda olceklenebilir)
  const normSegments = rawSegments.map(([x1, y1, x2, y2]) => [
    Number((x1 - minX).toFixed(4)),
    Number((y1 - minY).toFixed(4)),
    Number((x2 - minX).toFixed(4)),
    Number((y2 - minY).toFixed(4))
  ]);

  const normCircles = rawCircles.map(([cx, cy, r]) => [
    Number((cx - minX).toFixed(4)),
    Number((cy - minY).toFixed(4)),
    Number(r.toFixed(4))
  ]);

  return {
    rawWidth: rawW,
    rawHeight: rawH,
    detectedUnit,
    segments: normSegments,
    circles: normCircles,
    entityCount: normSegments.length + normCircles.length
  };
}

export function scaleDxfToMeters(dxfData, unit = 'm') {
  const factor = UNIT_SCALES[unit] ?? 1.0;
  return {
    widthM: Number(Math.max(1.0, dxfData.rawWidth * factor).toFixed(2)),
    heightM: Number(Math.max(1.0, dxfData.rawHeight * factor).toFixed(2)),
    factor
  };
}
