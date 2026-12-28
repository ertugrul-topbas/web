import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';

function getSignalColor(rssi) {
  if (rssi === null || rssi === undefined) return '#64748b';
  if (rssi >= -82) return '#10b981'; // Emerald (guclu)
  if (rssi >= -90) return '#38bdf8'; // Cyan (orta)
  if (rssi >= -95) return '#f59e0b'; // Amber (zayif)
  return '#f43f5e'; // Rose (cok zayif)
}

export default function CartesianMap({
  beacons,
  receiver,
  room = { maxX: 4.0, maxY: 3.0 },
  floorPlan = null,
  fingerprints = [],
  plannedPoints = [],
  pickTarget = null,
  onMapPick = null,
  showCircles,
  showMotionBlur,
  showRawMarker = true,
  showUncertainty = true,
  selectedBeaconId,
  onSelectBeacon
}) {
  const svgRef = useRef(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef({ active: false, startClientX: 0, startClientY: 0, startPanX: 0, startPanY: 0, moved: false });
  const bounds = useMemo(() => {
    let maxX = Math.max(1.0, Number(room?.maxX) || 4.0);
    let maxY = Math.max(1.0, Number(room?.maxY) || 3.0);
    beacons.forEach((b) => {
      if (b.x > maxX) maxX = Math.ceil(b.x);
      if (b.y > maxY) maxY = Math.ceil(b.y);
    });
    return { minX: 0, maxX, minY: 0, maxY };
  }, [beacons, room]);

  const vbWidth = 560;
  const vbHeight = 450;
  const padLeft = 58;
  const padRight = 54;
  const padTop = 58;
  const padBottom = 56;

  const plotW = vbWidth - padLeft - padRight;
  const plotH = vbHeight - padTop - padBottom;

  const spanX = bounds.maxX - bounds.minX;
  const spanY = bounds.maxY - bounds.minY;
  const aspectRatio = Math.max(spanX / spanY, spanY / spanX);
  const isCorridorView = !floorPlan && aspectRatio > 3.5;

  const uniformScale = Math.min(plotW / spanX, plotH / spanY);
  let scaleX = uniformScale;
  let scaleY = uniformScale;
  if (isCorridorView) {
    if (spanY > spanX) {
      scaleY = plotH / spanY;
      scaleX = Math.min(plotW / spanX, Math.max(scaleY, (plotW * 0.46) / spanX));
    } else {
      scaleX = plotW / spanX;
      scaleY = Math.min(plotH / spanY, Math.max(scaleX, (plotH * 0.46) / spanY));
    }
  }
  const scale = Math.min(scaleX, scaleY);
  const drawW = spanX * scaleX;
  const drawH = spanY * scaleY;
  const originX = padLeft + (plotW - drawW) / 2;
  const originY = padTop + (plotH - drawH) / 2 + drawH;

  const toSvgX = (x) => originX + (x - bounds.minX) * scaleX;
  const toSvgY = (y) => originY - (y - bounds.minY) * scaleY;

  const clampPan = (nextX, nextY, nextZoom) => {
    const viewW = vbWidth / nextZoom;
    const viewH = vbHeight / nextZoom;
    const maxPanX = Math.max(0, (vbWidth - viewW) / 2 + 40);
    const maxPanY = Math.max(0, (vbHeight - viewH) / 2 + 40);
    return {
      x: Math.max(-maxPanX, Math.min(maxPanX, nextX)),
      y: Math.max(-maxPanY, Math.min(maxPanY, nextY))
    };
  };

  const applyZoom = (factor) => {
    setZoom((prev) => {
      const next = Math.max(1, Math.min(5, Number((prev * factor).toFixed(2))));
      if (next <= 1.01) {
        setPan({ x: 0, y: 0 });
        return 1;
      }
      setPan((p) => clampPan(p.x, p.y, next));
      return next;
    });
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleWheel = (e) => {
    if (!e.ctrlKey && Math.abs(e.deltaY) < 1) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    applyZoom(factor);
  };

  const handlePointerDown = (e) => {
    if (zoom <= 1.01 || e.button !== 0) return;
    dragRef.current = {
      active: true,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
      moved: false
    };
  };

  const handlePointerMove = (e) => {
    const d = dragRef.current;
    if (!d.active || !svgRef.current) return;
    const dxPx = e.clientX - d.startClientX;
    const dyPx = e.clientY - d.startClientY;
    if (Math.hypot(dxPx, dyPx) > 4) d.moved = true;

    const rect = svgRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const viewW = vbWidth / zoom;
    const viewH = vbHeight / zoom;
    const scaleX = viewW / rect.width;
    const scaleY = viewH / rect.height;

    const nextPan = clampPan(
      d.startPanX - dxPx * scaleX,
      d.startPanY - dyPx * scaleY,
      zoom
    );
    setPan(nextPan);
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleSvgClick = (e) => {
    if (dragRef.current.moved) {
      dragRef.current.moved = false;
      return;
    }
    if (!onMapPick || !svgRef.current) return;
    const svg = svgRef.current;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const local = pt.matrixTransform(ctm.inverse());
    const xM = Math.max(0, Math.min(bounds.maxX, bounds.minX + (local.x - originX) / scaleX));
    const yM = Math.max(0, Math.min(bounds.maxY, bounds.minY + (originY - local.y) / scaleY));
    onMapPick(Number(xM.toFixed(2)), Number(yM.toFixed(2)));
  };

  const viewW = vbWidth / zoom;
  const viewH = vbHeight / zoom;
  const viewX = (vbWidth - viewW) / 2 + pan.x;
  const viewY = (vbHeight - viewH) / 2 + pan.y;

  // On-demand 60 FPS yumusak interpolasyon + Bullet-Trace (hareket durunca otomatik uyur -> 0% bosta CPU)
  const targetRef = useRef({ x: receiver.x, y: receiver.y });
  const currentRef = useRef({ x: receiver.x, y: receiver.y, heading: 0 });
  const trailRef = useRef([]);
  const rafIdRef = useRef(null);
  const lastTimeRef = useRef(0);
  const [renderState, setRenderState] = useState({
    x: receiver.x,
    y: receiver.y,
    speed: 0,
    heading: 0,
    now: 0,
    trail: []
  });

  useEffect(() => {
    targetRef.current = { x: receiver.x, y: receiver.y };

    const tick = (now) => {
      // Ust sinir kucuk olursa yavas telefonda isaret gercek konumun gerisinde kalir
      const dt = lastTimeRef.current ? Math.min((now - lastTimeRef.current) / 1000, 1) : 0.016;
      lastTimeRef.current = now;

      const cur = currentRef.current;
      const tgt = targetRef.current;

      const smoothFactor = 1 - Math.exp(-5.0 * dt);
      // Duzeltmeleri en fazla 3 m/s ile kaydir; ilk konum gibi buyuk farklarda bekletme
      const gap = Math.hypot(tgt.x - cur.x, tgt.y - cur.y);
      const step = gap > 6 ? smoothFactor : Math.min(smoothFactor, (3 * dt) / Math.max(gap, 1e-6));
      const nextX = cur.x + (tgt.x - cur.x) * step;
      const nextY = cur.y + (tgt.y - cur.y) * step;

      const vx = dt > 0.001 ? (nextX - cur.x) / dt : 0;
      const vy = dt > 0.001 ? (nextY - cur.y) / dt : 0;
      const speed = Math.hypot(vx, vy);

      if (speed > 0.04) {
        cur.heading = Math.atan2(-vy, vx) * (180 / Math.PI);
      }

      cur.x = nextX;
      cur.y = nextY;

      const maxAgeMs = 1100;
      const distToTarget = Math.hypot(tgt.x - nextX, tgt.y - nextY);
      if (distToTarget > 0.002 || speed > 0.02) {
        trailRef.current.push({ x: nextX, y: nextY, t: now });
      }
      while (
        trailRef.current.length > 36 ||
        (trailRef.current.length > 0 && now - trailRef.current[0].t > maxAgeMs)
      ) {
        trailRef.current.shift();
      }

      const settled = distToTarget <= 0.002 && trailRef.current.length === 0;
      setRenderState({
        x: settled ? tgt.x : nextX,
        y: settled ? tgt.y : nextY,
        speed: settled ? 0 : speed,
        heading: cur.heading,
        now,
        trail: [...trailRef.current]
      });

      if (settled) {
        cur.x = tgt.x;
        cur.y = tgt.y;
        rafIdRef.current = null;
        lastTimeRef.current = 0;
        return;
      }

      rafIdRef.current = requestAnimationFrame(tick);
    };

    if (!rafIdRef.current) {
      lastTimeRef.current = performance.now();
      rafIdRef.current = requestAnimationFrame(tick);
    }
  }, [receiver.x, receiver.y]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  // AutoCAD DXF cizgilerini tek bir SVG <path> icinde birlestirip memoize et (buyuk DXF'lerde cok hizli!)
  const dxfLayer = useMemo(() => {
    if (floorPlan?.type !== 'dxf') return null;
    const f = floorPlan.factor ?? 1;
    const segs = floorPlan.segments || [];
    const pathD = segs
      .map(([x1, y1, x2, y2]) => {
        const sx1 = (originX + (x1 * f - bounds.minX) * scale).toFixed(1);
        const sy1 = (originY - (y1 * f - bounds.minY) * scale).toFixed(1);
        const sx2 = (originX + (x2 * f - bounds.minX) * scale).toFixed(1);
        const sy2 = (originY - (y2 * f - bounds.minY) * scale).toFixed(1);
        return `M${sx1} ${sy1}L${sx2} ${sy2}`;
      })
      .join('');

    const circles = (floorPlan.circles || []).map(([cx, cy, r], idx) => (
      <circle
        key={`dxf-c-${idx}`}
        cx={originX + (cx * f - bounds.minX) * scale}
        cy={originY - (cy * f - bounds.minY) * scale}
        r={Math.max(0.5, r * f * scale)}
        fill="none"
        stroke="#7dd3fc"
        strokeWidth="1.6"
      />
    ));

    return (
      <g opacity={floorPlan.opacity ?? 0.8}>
        {pathD && (
          <path
            d={pathD}
            fill="none"
            stroke="#7dd3fc"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        )}
        {circles}
      </g>
    );
  }, [floorPlan, originX, originY, bounds.minX, bounds.minY, scale]);

  const xTicks = [];
  if (isCorridorView && spanY > spanX) {
    xTicks.push(0, Number((bounds.maxX / 2).toFixed(2)), Number(bounds.maxX.toFixed(2)));
  } else {
    const xStep = bounds.maxX > 24 ? 5.0 : bounds.maxX > 12 ? 2.0 : bounds.maxX > 6 ? 1.0 : 0.5;
    for (let x = 0; x <= bounds.maxX + 0.001; x += xStep) {
      xTicks.push(Number(x.toFixed(2)));
    }
  }
  const yStep = bounds.maxY > 40 ? 10.0 : bounds.maxY > 24 ? 5.0 : bounds.maxY > 12 ? 2.0 : bounds.maxY > 6 ? 1.0 : 0.5;
  const yTicks = [];
  for (let y = 0; y <= bounds.maxY + 0.001; y += yStep) {
    yTicks.push(Number(y.toFixed(2)));
  }

  const rx = toSvgX(renderState.x);
  const ry = toSvgY(renderState.y);
  const hudOffsetY = ry < padTop + 42 ? 32 : -30;

  // Bullet-tracer segmentleri: kuyrukta ince + seffaf (fade-out), ucta parlak + genis (fade-in)
  const tracerSegments = useMemo(() => {
    const pts = renderState.trail;
    if (pts.length < 2) return [];
    const maxAgeMs = 1100;
    const segs = [];

    for (let i = 1; i < pts.length; i++) {
      const p1 = pts[i - 1];
      const p2 = pts[i];
      const ageRatio = Math.max(0, 1 - (renderState.now - p2.t) / maxAgeMs);
      const posRatio = i / (pts.length - 1); // 0 (kuyruk) -> 1 (alici ucu)

      // Smooth fade-in (uc kisma dogru) ve smooth fade-out (kuyrukta)
      const life = ageRatio * posRatio;
      const fadeEnvelope = Math.pow(life, 1.55);

      if (fadeEnvelope < 0.015) continue;

      segs.push({
        x1: toSvgX(p1.x),
        y1: toSvgY(p1.y),
        x2: toSvgX(p2.x),
        y2: toSvgY(p2.y),
        outerWidth: 1.5 + fadeEnvelope * 10.5,
        coreWidth: 0.6 + fadeEnvelope * 3.6,
        outerOpacity: fadeEnvelope * 0.42,
        coreOpacity: fadeEnvelope * 0.92
      });
    }
    return segs;
  }, [renderState.trail, renderState.now, scale, originX, originY]);

  return (
    <div className="relative flex w-full h-full flex-col overflow-hidden rounded-2xl border border-slate-800/80 bg-[#080d1a] shadow-[inset_0_0_70px_rgba(6,182,212,0.06)]">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_48%,rgba(14,165,233,0.08),transparent_68%)]" />

      <div className="relative flex flex-1 items-center justify-center p-1 sm:p-2 min-h-0">
        {/* Harita Zoom Kontrolleri */}
        <div className="absolute right-2.5 top-2.5 z-10 flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950/85 p-1 backdrop-blur-md">
          <button
            type="button"
            onClick={() => applyZoom(1.25)}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-cyan-300 transition"
            title="Yakınlaştır"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[38px] text-center font-mono text-[10.5px] font-semibold text-slate-300">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => applyZoom(1 / 1.25)}
            disabled={zoom <= 1.01}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-cyan-300 disabled:opacity-35 transition"
            title="Uzaklaştır"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          {zoom > 1.01 && (
            <button
              type="button"
              onClick={resetView}
              className="rounded-lg p-1.5 text-cyan-300 hover:bg-slate-800 transition"
              title="Görünümü Sıfırla"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <svg
          ref={svgRef}
          onClick={handleSvgClick}
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          viewBox={`${viewX.toFixed(2)} ${viewY.toFixed(2)} ${viewW.toFixed(2)} ${viewH.toFixed(2)}`}
          className={`w-full h-full select-none ${
            zoom > 1.01 ? 'cursor-grab active:cursor-grabbing' : onMapPick ? 'cursor-crosshair' : ''
          }`}
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            {/* Bullet tracer dis parlama blurlamasi */}
            <filter id="tracerGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur in="SourceGraphic" stdDeviation="3.2" />
            </filter>

            <filter id="softGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>

            <radialGradient id="receiverCore" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="45%" stopColor="#22d3ee" />
              <stop offset="100%" stopColor="#0284c7" />
            </radialGradient>

            <linearGradient id="roomFill" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="rgba(15, 23, 42, 0.72)" />
              <stop offset="100%" stopColor="rgba(7, 13, 28, 0.9)" />
            </linearGradient>

            <marker id="axisArrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#38bdf8" />
            </marker>
          </defs>

          {/* Oda Alani */}
          <rect
            x={toSvgX(bounds.minX)}
            y={toSvgY(bounds.maxY)}
            width={drawW}
            height={drawH}
            fill="url(#roomFill)"
            stroke="rgba(56, 189, 248, 0.25)"
            strokeWidth="1.5"
            rx="4"
          />

          {/* Yuklenen Gorsel Kat Plani (PNG/JPG/SVG) */}
          {floorPlan?.type === 'image' && floorPlan.dataUrl && (
            <image
              href={floorPlan.dataUrl}
              x={toSvgX(0)}
              y={toSvgY(bounds.maxY)}
              width={drawW}
              height={drawH}
              preserveAspectRatio="none"
              opacity={floorPlan.opacity ?? 0.45}
            />
          )}

          {/* Dikey Grid (X) */}
          {xTicks.map((x) => {
            const sx = toSvgX(x);
            const isMajor = (isCorridorView && spanY > spanX) || Math.abs(x - Math.round(x)) < 0.01;
            return (
              <g key={`gx-${x}`}>
                <line
                  x1={sx}
                  y1={toSvgY(bounds.minY)}
                  x2={sx}
                  y2={toSvgY(bounds.maxY)}
                  stroke={isMajor ? 'rgba(148, 163, 184, 0.18)' : 'rgba(148, 163, 184, 0.07)'}
                  strokeWidth={isMajor ? 1 : 0.75}
                  strokeDasharray={isMajor ? undefined : '3 4'}
                />
                {isMajor && (
                  <text
                    x={sx}
                    y={originY + 22}
                    textAnchor="middle"
                    className="fill-slate-400 font-mono text-[13px] font-medium"
                  >
                    {Number.isInteger(x) ? `${x}m` : `${x.toFixed(2)}m`}
                  </text>
                )}
              </g>
            );
          })}

          {/* Yatay Grid (Y) */}
          {yTicks.map((y) => {
            const sy = toSvgY(y);
            const isMajor = Math.abs(y - Math.round(y)) < 0.01;
            return (
              <g key={`gy-${y}`}>
                <line
                  x1={toSvgX(bounds.minX)}
                  y1={sy}
                  x2={toSvgX(bounds.maxX)}
                  y2={sy}
                  stroke={isMajor ? 'rgba(148, 163, 184, 0.18)' : 'rgba(148, 163, 184, 0.07)'}
                  strokeWidth={isMajor ? 1 : 0.75}
                  strokeDasharray={isMajor ? undefined : '3 4'}
                />
                {isMajor && (
                  <text
                    x={originX - 12}
                    y={sy + 4.5}
                    textAnchor="end"
                    className="fill-slate-400 font-mono text-[13px] font-medium"
                  >
                    {y.toFixed(0)}m
                  </text>
                )}
              </g>
            );
          })}

          {/* Kartezyen X ve Y Ana Eksenleri */}
          <line
            x1={originX}
            y1={originY}
            x2={toSvgX(bounds.maxX) + 22}
            y2={originY}
            stroke="#38bdf8"
            strokeWidth="2"
            markerEnd="url(#axisArrow)"
          />
          <line
            x1={originX}
            y1={originY}
            x2={originX}
            y2={toSvgY(bounds.maxY) - 22}
            stroke="#38bdf8"
            strokeWidth="2"
            markerEnd="url(#axisArrow)"
          />

          <text x={toSvgX(bounds.maxX) + 26} y={originY + 5} className="fill-cyan-400 font-mono text-[13px] font-bold">
            +X
          </text>
          <text x={originX} y={toSvgY(bounds.maxY) - 30} textAnchor="middle" className="fill-cyan-400 font-mono text-[13px] font-bold">
            +Y
          </text>

          {/* AutoCAD DXF Kat Plani (Tek <path> + useMemo ile yuksek performans) */}
          {dxfLayer}

          {/* Planlanan 10 Nokta Izgarasi (Henuz kayit edilmemis rehber noktalar) */}
          {plannedPoints.length > 0 && (
            <g>
              {plannedPoints.map((pt, idx) => {
                const px = toSvgX(pt.x);
                const py = toSvgY(pt.y);
                return (
                  <g key={pt.id || `plan-${idx}`} transform={`translate(${px}, ${py})`}>
                    <circle
                      r="6"
                      fill={pt.done ? 'rgba(16, 185, 129, 0.22)' : 'rgba(56, 189, 248, 0.12)'}
                      stroke={pt.done ? '#34d399' : '#38bdf8'}
                      strokeWidth="1.2"
                      strokeDasharray={pt.done ? undefined : '2.5 2.5'}
                    />
                    <text
                      y="15"
                      textAnchor="middle"
                      className={`font-mono text-[8.5px] font-semibold ${pt.done ? 'fill-emerald-300' : 'fill-sky-300/80'}`}
                    >
                      {pt.label || `N${idx + 1}`}
                    </text>
                  </g>
                );
              })}
            </g>
          )}

          {/* Kayitli Yapay Zeka Referans Noktalari (RF Parmak Izleri) */}
          {fingerprints.length > 0 && (
            <g>
              {fingerprints.map((fp, idx) => {
                const fx = toSvgX(fp.x);
                const fy = toSvgY(fp.y);
                return (
                  <g key={fp.id || `fp-${idx}`} transform={`translate(${fx}, ${fy})`}>
                    <circle
                      r="5.5"
                      fill="rgba(168, 85, 247, 0.25)"
                      stroke="#c084fc"
                      strokeWidth="1.4"
                    />
                    <circle r="2" fill="#e9d5ff" />
                    <text
                      y="-9"
                      textAnchor="middle"
                      className="fill-purple-300 font-mono text-[9.5px] font-bold"
                    >
                      P{idx + 1}
                    </text>
                  </g>
                );
              })}
            </g>
          )}

          {/* Egitim Modu Hedef Secim Isaretcisi (Gercek Konum Pin) */}
          {pickTarget && (
            <g transform={`translate(${toSvgX(pickTarget.x)}, ${toSvgY(pickTarget.y)})`}>
              <circle r="13" fill="rgba(217, 70, 239, 0.16)" stroke="#e879f9" strokeWidth="1.8" strokeDasharray="3 3" />
              <line x1="-17" y1="0" x2="17" y2="0" stroke="#f0abfc" strokeWidth="1.5" />
              <line x1="0" y1="-17" x2="0" y2="17" stroke="#f0abfc" strokeWidth="1.5" />
              <circle r="4" fill="#e879f9" stroke="#ffffff" strokeWidth="1.4" />
            </g>
          )}

          {/* Trilaterasyon Mesafe Cemberleri */}
          {showCircles &&
            beacons.map((b) => {
              if (!b.active || !b.distance) return null;
              const bx = toSvgX(b.x);
              const by = toSvgY(b.y);
              const rPx = Math.min(b.distance, 6.5) * scale;
              const color = getSignalColor(b.rssi);
              return (
                <circle
                  key={`ring-${b.id}`}
                  cx={bx}
                  cy={by}
                  r={rPx}
                  fill="none"
                  stroke={color}
                  strokeOpacity={selectedBeaconId === b.id ? 0.6 : 0.22}
                  strokeWidth={selectedBeaconId === b.id ? 2 : 1.2}
                  strokeDasharray="5 5"
                />
              );
            })}

          {/* Beacon -> Alici Kesikli Cizgileri + Cizgi Uzerinde Ayni Renkte Mesafe Yazisi */}
          {receiver.valid &&
            beacons
              .filter((b) => b.active)
              .map((b) => {
                const bx = toSvgX(b.x);
                const by = toSvgY(b.y);
                const color = getSignalColor(b.rssi);

                // Anlik haritadaki mesafe (veya olculen mesafe)
                const distLabel =
                  b.distance !== null && b.distance !== undefined
                    ? `${b.distance.toFixed(2)} m`
                    : `${Math.hypot(renderState.x - b.x, renderState.y - b.y).toFixed(2)} m`;

                // Kesikli cizginin tam orta noktasi ve okunabilir acisi
                const mx = (bx + rx) / 2;
                const my = (by + ry) / 2;
                let angle = Math.atan2(ry - by, rx - bx) * (180 / Math.PI);
                if (angle > 90) angle -= 180;
                if (angle < -90) angle += 180;

                const segLen = Math.hypot(rx - bx, ry - by);

                return (
                  <g key={`link-${b.id}`}>
                    <line
                      x1={bx}
                      y1={by}
                      x2={rx}
                      y2={ry}
                      stroke={color}
                      strokeOpacity="0.45"
                      strokeWidth="1.4"
                      strokeDasharray="4 4"
                    />
                    {segLen > 44 && (
                      <text
                        x={mx}
                        y={my - 5}
                        textAnchor="middle"
                        transform={`rotate(${angle.toFixed(1)}, ${mx.toFixed(1)}, ${my.toFixed(1)})`}
                        fill={color}
                        fillOpacity="0.92"
                        className="font-mono text-[10.5px] font-semibold"
                        style={{
                          paintOrder: 'stroke',
                          stroke: '#080d1a',
                          strokeWidth: 3.5,
                          strokeLinejoin: 'round'
                        }}
                      >
                        {distLabel}
                      </text>
                    )}
                  </g>
                );
              })}

          {/* BEACON SEMBOLLERI (Elmas RF Anten Dugumu) */}
          {beacons.map((b) => {
            const bx = toSvgX(b.x);
            const by = toSvgY(b.y);
            const color = b.active ? getSignalColor(b.rssi) : '#64748b';
            const isSelected = selectedBeaconId === b.id;

            const labelOffsetY = isCorridorView && spanY > spanX ? 0 : b.y > bounds.maxY * 0.65 ? -26 : 26;
            const labelOffsetX =
              isCorridorView && spanY > spanX
                ? b.x < bounds.maxX / 2
                  ? -46
                  : 46
                : b.x < 0.3
                  ? 16
                  : b.x > bounds.maxX - 0.3
                    ? -16
                    : 0;

            return (
              <g
                key={`beacon-${b.id}`}
                transform={`translate(${bx}, ${by})`}
                onClick={() => onSelectBeacon(isSelected ? null : b.id)}
                className="cursor-pointer"
              >
                {b.active && (
                  <circle r="13" fill="none" stroke={color} strokeWidth="1.5" className="beacon-pulse" />
                )}

                {isSelected && (
                  <circle r="20" fill="none" stroke="#f8fafc" strokeOpacity="0.65" strokeWidth="1.5" strokeDasharray="3 3" />
                )}

                <polygon
                  points="0,-13 13,0 0,13 -13,0"
                  fill="#0b1224"
                  stroke={color}
                  strokeWidth="2.2"
                  filter="url(#softGlow)"
                />

                <circle r="3" fill={color} />
                <path d="M -5 -1.5 A 5 5 0 0 1 5 -1.5" fill="none" stroke={color} strokeWidth="1.3" strokeLinecap="round" />

                {(() => {
                  const hasBat = b.batteryPercent !== null && b.batteryPercent !== undefined;
                  const batColor = !hasBat
                    ? '#94a3b8'
                    : b.batteryPercent >= 60
                      ? '#34d399'
                      : b.batteryPercent >= 25
                        ? '#fbbf24'
                        : '#fb7185';
                  const pillW = hasBat ? 82 : 52;
                  return (
                    <g transform={`translate(${labelOffsetX}, ${labelOffsetY})`}>
                      <rect
                        x={-pillW / 2}
                        y="-10"
                        width={pillW}
                        height="20"
                        rx="6"
                        fill="rgba(8, 13, 26, 0.92)"
                        stroke={color}
                        strokeOpacity="0.65"
                        strokeWidth="1.1"
                      />
                      <text y="4" textAnchor="middle" className="font-mono text-[11.5px] font-bold">
                        <tspan className="fill-slate-100">B{String(b.id).padStart(2, '0')}</tspan>
                        {hasBat && (
                          <tspan fill={batColor}>{` %${b.batteryPercent}`}</tspan>
                        )}
                      </text>
                    </g>
                  );
                })()}
              </g>
            );
          })}

          {/* ============================================================
              BULLET TRACER EFEKTI (Smooth Tapered Fade-In / Fade-Out)
             ============================================================ */}
          {showMotionBlur && tracerSegments.length > 0 && (
            <g>
              {/* Dis yumusak parlama (blurlu tracer halesi) */}
              <g filter="url(#tracerGlow)">
                {tracerSegments.map((s, idx) => (
                  <line
                    key={`tr-out-${idx}`}
                    x1={s.x1}
                    y1={s.y1}
                    x2={s.x2}
                    y2={s.y2}
                    stroke="#22d3ee"
                    strokeWidth={s.outerWidth}
                    strokeOpacity={s.outerOpacity}
                    strokeLinecap="round"
                  />
                ))}
              </g>

              {/* Ic sicak mermi izi cekirdegi (parlak beyaz-cyan ince kuyruk) */}
              <g>
                {tracerSegments.map((s, idx) => (
                  <line
                    key={`tr-core-${idx}`}
                    x1={s.x1}
                    y1={s.y1}
                    x2={s.x2}
                    y2={s.y2}
                    stroke="#e0f2fe"
                    strokeWidth={s.coreWidth}
                    strokeOpacity={s.coreOpacity}
                    strokeLinecap="round"
                  />
                ))}
              </g>
            </g>
          )}

          {/* Ham (Filtresiz) Konum Isaretcisi (Kalman karsilastirmasi) */}
          {showRawMarker && receiver.valid && receiver.rawX != null && receiver.rawY != null && (
            <g>
              <line
                x1={toSvgX(receiver.rawX)}
                y1={toSvgY(receiver.rawY)}
                x2={rx}
                y2={ry}
                stroke="#f59e0b"
                strokeOpacity="0.45"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
              <circle
                cx={toSvgX(receiver.rawX)}
                cy={toSvgY(receiver.rawY)}
                r="4.5"
                fill="rgba(245, 158, 11, 0.25)"
                stroke="#fbbf24"
                strokeWidth="1.5"
              />
            </g>
          )}

          {/* Net Alici Sembolu (2D Kalman Konumu + 1-sigma Belirsizlik Cemberi) */}
          <g transform={`translate(${rx}, ${ry})`}>
            {showUncertainty && receiver.valid && receiver.uncertainty > 0 && (
              <circle
                r={Math.min(receiver.uncertainty * scale, 95)}
                fill="rgba(34, 211, 238, 0.07)"
                stroke="#22d3ee"
                strokeOpacity="0.35"
                strokeWidth="1.1"
                strokeDasharray="4 4"
              />
            )}
            <circle r="15" fill="rgba(6, 182, 212, 0.14)" stroke="#22d3ee" strokeWidth="1.8" />
            <line x1="-20" y1="0" x2="-11" y2="0" stroke="#67e8f9" strokeWidth="2" strokeLinecap="round" />
            <line x1="11" y1="0" x2="20" y2="0" stroke="#67e8f9" strokeWidth="2" strokeLinecap="round" />
            <line x1="0" y1="-20" x2="0" y2="-11" stroke="#67e8f9" strokeWidth="2" strokeLinecap="round" />
            <line x1="0" y1="11" x2="0" y2="20" stroke="#67e8f9" strokeWidth="2" strokeLinecap="round" />

            {renderState.speed > 0.05 && (
              <g transform={`rotate(${renderState.heading})`}>
                <polygon points="23,0 16,-4 16,4" fill="#f8fafc" />
              </g>
            )}

            <circle r="6.5" fill="url(#receiverCore)" stroke="#ffffff" strokeWidth="1.8" />

            <g transform={`translate(0, ${hudOffsetY})`}>
              <rect
                x="-58"
                y="-12"
                width="116"
                height="23"
                rx="7"
                fill="rgba(6, 182, 212, 0.22)"
                stroke="#22d3ee"
                strokeWidth="1.2"
              />
              <text y="3.5" textAnchor="middle" className="fill-white font-mono text-[12px] font-bold">
                ({renderState.x.toFixed(2)}, {renderState.y.toFixed(2)}) m
              </text>
            </g>
          </g>
        </svg>
      </div>

      {/* Alt Lejant Cubugu */}
      <div className="flex items-center justify-between border-t border-slate-800/80 bg-slate-950/75 px-3 py-2 text-[11px] text-slate-300">
        <div className="flex items-center gap-3.5">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rotate-45 border border-emerald-400 bg-slate-900" />
            <span>Beacon</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full border border-white bg-cyan-400 shadow-[0_0_6px_#22d3ee]" />
            <span>Kalman</span>
          </span>
          {showRawMarker && (
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full border border-amber-400 bg-amber-400/30" />
              <span>Ham</span>
            </span>
          )}
        </div>
        <span className="font-mono text-[10.5px] text-slate-500">
          {floorPlan ? `${floorPlan.type === 'dxf' ? 'DXF' : 'Plan'} · ` : ''}
          {bounds.maxX.toFixed(2)}m × {bounds.maxY.toFixed(2)}m
        </span>
      </div>
    </div>
  );
}
