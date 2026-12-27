import React, { useState, useEffect, useRef, useMemo, useLayoutEffect } from "react";
import {
  ComposableMap,
  Geographies,
  Geography,
  Marker,
  Sphere,
  Graticule
} from "react-simple-maps";
import { NotionRecord } from "../types";
import { getRecordCity, UiLanguage } from "../i18n";
import {
  getCityVisitMarkerRadius,
  getLatestRecord,
  getRecordsSortedByRecordedAt,
  getWakeupGroupUserNames,
} from "../mapSelection";
import { getMapOverlayScale, getStableSvgSize, normalizeViewportSize } from "../mapOverlayScale";
import { getGreetingBubbleHitArea, getMarkerLabelHitArea, getWakeupBubbleHitArea } from "../mapHitTargets";
import { buildArcArrow, buildVisibleLiftedArcSegments, toSvgPath } from "../mapArcs";
import { animate, motion, useReducedMotion } from "motion/react";
import { geoOrthographic } from "d3-geo";
import { soundService } from "../services/soundService";

import ReservationMapLayer from "./ReservationMapLayer";
import type { WakeMapFilter } from "../reservationMap";

const clampMapScale = (scale: number) => Math.max(160, Math.min(scale, 2560));

const geoUrl = "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json";

interface MapProps {
  records: NotionRecord[];
  language: UiLanguage;
  reservationTargets?: NotionRecord[];
  comparisonPairs?: Array<{target: NotionRecord; actual: NotionRecord; distanceKm: number}>;
  layerFilter?: WakeMapFilter;
  rotation: [number, number, number];
  onRotationChange: (rotation: [number, number, number]) => void;
  onSelectRecord: (record: NotionRecord) => void;
  onSelectCountry: (country: string) => void;
  selectedId?: string;
  highlightedIds?: string[];
  isWakeupMode?: boolean;
  todayRecords?: NotionRecord[];
  journeyDestination?: { id: string; point: [number, number]; onOpen: () => void };
  preserveJourneyView?: boolean;
  mobileJourneyFlight?: boolean;
  allowPageScroll?: boolean;
  onSelectGroup?: (records: NotionRecord[]) => void;
}

function JourneyPlaneButton({ language, onOpen, reducedMotion }: {
  language: UiLanguage;
  onOpen: () => void;
  reducedMotion: boolean | null;
}) {
  return (
    <motion.div initial={reducedMotion ? false : {opacity: 0, x: -24, y: 62, rotate: -24, scale: 0.12}}
      animate={{opacity: 1, x: 0, y: 0, rotate: 0, scale: 1}}
      transition={{duration: reducedMotion ? 0 : 0.95, ease: "easeOut"}}>
      <motion.button type="button" onClick={onOpen}
        animate={reducedMotion ? undefined : {y: [0, -9, 0], rotate: [0, 3, 0]}}
        transition={{duration: 2.25, repeat: Infinity, ease: "easeInOut"}}
        className="pointer-events-auto flex min-h-20 w-36 flex-col items-center justify-center gap-1 rounded-sm text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2">
        <svg aria-hidden="true" viewBox="0 0 104 68" className="h-14 w-24 drop-shadow-[2px_4px_0_#15151538]">
          <path d="M7 29 98 6 72 62 49 44 35 55 32 39Z" fill="#fffdf4" stroke="#151515" strokeWidth="2" strokeLinejoin="round" />
          <path d="M32 39 98 6 49 44 35 55Z" fill="#d8f3c6" stroke="#151515" strokeWidth="2" strokeLinejoin="round" />
        </svg>
        <span className="border border-black bg-[#fffdf4] px-2 py-1">
          {language === "zh" ? "打開明信片" : "Open postcard"}
        </span>
      </motion.button>
    </motion.div>
  );
}

const Map: React.FC<MapProps> = ({ 
  records: actualRecords,
  language,
  reservationTargets = [], comparisonPairs = [], layerFilter = "all",
  rotation,
  onRotationChange,
  onSelectRecord, 
  onSelectCountry, 
  selectedId, 
  highlightedIds = [],
  isWakeupMode = false,
  todayRecords = [],
  onSelectGroup,
  journeyDestination, preserveJourneyView, mobileJourneyFlight = false, allowPageScroll = false,
}: MapProps) => {
  const records = useMemo(() => layerFilter === "reservations" ? [] : actualRecords, [actualRecords, layerFilter]);
  const latestRecordId = useMemo(() => getLatestRecord(actualRecords)?.id, [actualRecords]);
  const visibleTargets = useMemo(() => layerFilter === "actual" ? [] : reservationTargets.filter(
    (target) => !target.linkedWakeRecordId || target.linkedWakeRecordId === latestRecordId,
  ), [reservationTargets, layerFilter, latestRecordId]);
  const focusRecords = useMemo(() => [...records, ...visibleTargets], [records, visibleTargets]);
  const [isDragging, setIsDragging] = useState(false);
  const [lastMousePos, setLastMousePos] = useState<{ x: number; y: number } | null>(null);
  const touchPosition = useRef<{x: number; y: number} | null>(null);
  const pinchDistance = useRef<number | null>(null);
  const touchCount = useRef(0);
  const [mapScale, setMapScale] = useState(320);
  const [viewportSize, setViewportSize] = useState({ width: 800, height: 600 });
  const containerRef = useRef<HTMLDivElement>(null);

  const reducedMotion = useReducedMotion();
  const [arrivedAt, setArrivedAt] = useState<string>();
  const camera = useRef({rotation, scale: mapScale});
  camera.current = {rotation, scale: mapScale};
  const flightId = journeyDestination?.id;
  const flightLatitude = journeyDestination?.point[0];
  const flightLongitude = journeyDestination?.point[1];

  useEffect(() => {
    setArrivedAt(undefined);
    if (!flightId || flightLatitude === undefined || flightLongitude === undefined) return;
    const {rotation: start, scale} = camera.current;
    const targetLongitude = -flightLongitude;
    const longitudeDelta = ((targetLongitude - start[0] + 540) % 360 + 360) % 360 - 180;
    const targetScale = Math.min(2560, Math.max(960, scale * 1.4));
    function settle() {
      onRotationChange([targetLongitude, -flightLatitude, 0]);
      setMapScale(targetScale);
      setArrivedAt(flightId);
    }
    if (reducedMotion) {
      settle();
      return;
    }
    const flight = animate(0, 1, {
      duration: mobileJourneyFlight ? 2.8 : 5.2,
      ease: "linear",
      onUpdate: progress => {
        const spin = Math.min(progress / 0.62, 1);
        const turn = Math.min(Math.max((progress - 0.62) / 0.18, 0), 1);
        const zoom = Math.max((progress - 0.80) / 0.20, 0);
        const turnEase = turn * turn * (3 - 2 * turn);
        const zoomEase = zoom * zoom * (3 - 2 * zoom);
        onRotationChange([start[0] + 360 * spin + longitudeDelta * turnEase,
          start[1] + (-flightLatitude - start[1]) * turnEase, start[2] * (1 - turnEase)]);
        setMapScale(scale + (targetScale - scale) * zoomEase);
      },
      onComplete: settle,
    });
    return () => flight.stop();
  }, [flightId, flightLatitude, flightLongitude, onRotationChange, reducedMotion, mobileJourneyFlight]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || allowPageScroll) return;
    let safariScale: number | undefined;

    function handleWheel(event: WheelEvent) {
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
      const delta = event.deltaY * units;
      if (!delta) return;
      event.preventDefault();
      if (flightId || safariScale !== undefined) return;
      const sensitivity = event.ctrlKey ? 0.01 : 0.0018;
      const step = Math.max(-0.25, Math.min(0.25, -delta * sensitivity));
      setMapScale(current => clampMapScale(current * Math.exp(step)));
    }

    function trackpadGesture(event: Event) {
      event.preventDefault();
      if (event.type === "gestureend") {
        safariScale = undefined;
        return;
      }
      if (flightId || touchCount.current > 0) return;
      const scale = (event as Event & {scale?: number}).scale;
      if (!scale || !Number.isFinite(scale)) return;
      const ratio = scale / (safariScale ?? 1);
      safariScale = scale;
      setMapScale(current => clampMapScale(current * ratio));
    }

    const gestures = ["gesturestart", "gesturechange", "gestureend"];
    element.addEventListener("wheel", handleWheel, {passive: false});
    for (const type of gestures) element.addEventListener(type, trackpadGesture, {passive: false});
    return () => {
      element.removeEventListener("wheel", handleWheel);
      for (const type of gestures) element.removeEventListener(type, trackpadGesture);
    };
  }, [flightId, allowPageScroll]);

  // Center on the selected record, or the most recent record by recordedAtDate.
  const focusedRecordId = React.useMemo(() => {
    const latestRecord = getLatestRecord(focusRecords);
    return selectedId || latestRecord?.id || (highlightedIds.length > 0 ? highlightedIds[0] : undefined);
  }, [selectedId, focusRecords, highlightedIds]);

  useEffect(() => {
    if (flightId || preserveJourneyView) return;
    const targetId = focusedRecordId ?? null;
    
    if (targetId) {
      const record = focusRecords.find(r => r.id === targetId);
      if (record) {
        onRotationChange([-record.longitude, -record.latitude, 0]);
      }
    }
  }, [focusedRecordId, focusRecords, onRotationChange, flightId, preserveJourneyView]);

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    setLastMousePos({ x: e.clientX, y: e.clientY });
    soundService.playHover();
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !lastMousePos) return;

    const dx = e.clientX - lastMousePos.x;
    const dy = e.clientY - lastMousePos.y;

    // Sensitivity factor
    const sensitivity = 0.4;

    onRotationChange([
      rotation[0] + dx * sensitivity,
      rotation[1] - dy * sensitivity,
      rotation[2]
    ]);

    setLastMousePos({ x: e.clientX, y: e.clientY });
    
    // Play a very subtle tick occasionally while dragging
    if (Math.abs(dx) + Math.abs(dy) > 10 && Math.random() > 0.9) {
      soundService.playHover();
    }
  };

  const handleMouseUp = () => {
    if (isDragging) {
      soundService.playHover();
    }
    setIsDragging(false);
    setLastMousePos(null);
  };

  function trackTouches(event: React.TouchEvent) {
    const {touches} = event;
    touchCount.current = touches.length;
    touchPosition.current = touches.length === 1
      ? {x: touches[0].clientX, y: touches[0].clientY}
      : null;
    pinchDistance.current = touches.length === 2
      ? Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
      : null;
  }

  function handleTouchMove(event: React.TouchEvent) {
    const {touches} = event;
    const previousPosition = touchPosition.current;
    const previousDistance = pinchDistance.current;
    trackTouches(event);
    const position = touchPosition.current;
    const distance = pinchDistance.current;
    if (distance && previousDistance) {
      setMapScale(current => clampMapScale(current * distance / previousDistance));
    } else if (touches.length === 1 && position && previousPosition) {
      const dx = position.x - previousPosition.x;
      const dy = position.y - previousPosition.y;
      onRotationChange([
        rotation[0] + dx * 0.4,
        rotation[1] - dy * 0.4,
        rotation[2],
      ]);
    }
  }

  const chronologicalRecords = useMemo(() => {
    return getRecordsSortedByRecordedAt(records).reverse();
  }, [records]);
  const routeLegs = useMemo(() => {
    const selectedIndex = chronologicalRecords.findIndex(record => record.id === selectedId);
    return chronologicalRecords.slice(1).map((end, index) => {
      const age = chronologicalRecords.length - index - 2;
      const adjacent = selectedIndex >= 0 && (index === selectedIndex || index + 1 === selectedIndex);
      return { start: chronologicalRecords[index], end, age, adjacent, emphasized: adjacent || age === 0 };
    }).sort((left, right) => Number(left.emphasized) - Number(right.emphasized));
  }, [chronologicalRecords, selectedId]);
  const overlayScale = useMemo(
    () => getMapOverlayScale(viewportSize.width, viewportSize.height),
    [viewportSize.height, viewportSize.width],
  );
  const bubbleTextSize = getStableSvgSize(9, overlayScale);
  const markerLabelSize = getStableSvgSize(9, overlayScale);
  const greetingTextSize = getStableSvgSize(10, overlayScale);
  const greetingBubbleWidth = getStableSvgSize(80, overlayScale);
  const greetingBubbleHeight = getStableSvgSize(20, overlayScale);
  const greetingBubbleRadius = getStableSvgSize(4, overlayScale);
  const greetingBubbleYOffset = getStableSvgSize(25, overlayScale);
  const greetingTextYOffset = getStableSvgSize(7, overlayScale);
  const bubblePadding = getStableSvgSize(20, overlayScale);

  // Group todayRecords by coordinate proximity for Wakeup Today mode
  const groupedRecords = useMemo(() => {
    if (!isWakeupMode || layerFilter === "reservations") return [];
    const groups: Record<string, { records: NotionRecord[]; lat: number; lon: number }> = {};
    todayRecords.forEach(r => {
      const key = `${r.latitude.toFixed(2)}_${r.longitude.toFixed(2)}`;
      if (!groups[key]) {
        groups[key] = { records: [], lat: r.latitude, lon: r.longitude };
      }
      groups[key].records.push(r);
    });
    return Object.values(groups);
  }, [todayRecords, isWakeupMode, layerFilter]);

  // Create a d3 projection to calculate 2D coordinates for custom paths
  const projection = useMemo(() => {
    return geoOrthographic()
      .scale(mapScale)
      .rotate(rotation)
      .translate([400, 300]);
  }, [rotation, mapScale]);

  // Visibility check for Orthographic projection
  const isVisible = (lon: number, lat: number) => {
    const r = projection.rotate();
    const lambda = (lon * Math.PI) / 180;
    const phi = (lat * Math.PI) / 180;
    const lambda0 = (r[0] * Math.PI) / 180;
    const phi0 = (r[1] * Math.PI) / 180;

    // Standard orthographic visibility formula:
    // cos(c) = sin(phi1)sin(phi) + cos(phi1)cos(phi)cos(lambda - lambda1)
    // where [lambda1, phi1] is the center of the projection [-r0, -r1]
    const cosC = Math.sin(-phi0) * Math.sin(phi) + Math.cos(-phi0) * Math.cos(phi) * Math.cos(lambda - (-lambda0));
    return cosC > 0;
  };

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }

    let rafId: number | null = null;

    const measureViewport = () => {
      const target = containerRef.current;
      if (!target) {
        return;
      }

      const rect = target.getBoundingClientRect();
      const nextSize = normalizeViewportSize(rect.width, rect.height, viewportSize);
      setViewportSize((previous) => {
        if (previous.width === nextSize.width && previous.height === nextSize.height) {
          return previous;
        }
        return nextSize;
      });
    };

    const scheduleMeasure = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        measureViewport();
      });
    };

    measureViewport();

    const resizeHandler = () => {
      scheduleMeasure();
    };

    window.addEventListener("resize", resizeHandler);
    window.addEventListener("orientationchange", resizeHandler);

    if (typeof ResizeObserver === "undefined") {
      return () => {
        window.removeEventListener("resize", resizeHandler);
        window.removeEventListener("orientationchange", resizeHandler);
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
        }
      };
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }

      const nextSize = normalizeViewportSize(entry.contentRect.width, entry.contentRect.height, viewportSize);
      setViewportSize((previous) => {
        if (previous.width === nextSize.width && previous.height === nextSize.height) {
          return previous;
        }
        return nextSize;
      });
    });

    observer.observe(element);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resizeHandler);
      window.removeEventListener("orientationchange", resizeHandler);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [viewportSize]);

  return (
    <div 
      ref={containerRef}
      className={`w-full h-full overflow-hidden relative wakeup-globe ${allowPageScroll ? "touch-auto" : "cursor-grab active:cursor-grabbing touch-none"}`}
      onMouseDown={flightId || allowPageScroll ? undefined : handleMouseDown}
      onMouseMove={flightId || allowPageScroll ? undefined : handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onTouchStart={allowPageScroll ? undefined : trackTouches}
      onTouchMove={flightId || allowPageScroll ? undefined : handleTouchMove}
      onTouchEnd={allowPageScroll ? undefined : trackTouches}
      onTouchCancel={allowPageScroll ? undefined : trackTouches}
    >
      <ComposableMap
        projection="geoOrthographic"
        width={800}
        height={600}
        projectionConfig={{
          scale: mapScale,
          rotate: rotation
        }}
        style={{ width: "100%", height: "100%" }}
      >
        <Sphere stroke="#000" strokeWidth={0.15} fill="#fff" />
        <Graticule stroke="#000" strokeWidth={0.1} opacity={0.05} />
        
        <Geographies geography={geoUrl}>
          {({ geographies }) =>
            geographies.map((geo) => (
              <Geography
                key={geo.rsmKey}
                geography={geo}
                onClick={() => {
                  const countryName = geo.properties.name || geo.properties.NAME;
                  if (countryName) {
                    onSelectCountry(countryName);
                    soundService.playClick();
                  }
                }}
                fill="#fff"
                stroke="#000"
                strokeWidth={0.15}
                style={{
                  default: { outline: "none" },
                  hover: { fill: "#00FF00", outline: "none", cursor: "pointer" },
                  pressed: { fill: "#f8f8f8", outline: "none" },
                }}
              />
            ))
          }
        </Geographies>

        {!isWakeupMode && (
          <g className="pointer-events-none">
            {routeLegs.map(({start, end, age, adjacent, emphasized}) => {
              const segments = buildVisibleLiftedArcSegments({
                start: {lon: start.longitude, lat: start.latitude},
                end: {lon: end.longitude, lat: end.latitude},
                projection,
                isVisible,
              });
              const latest = age === 0;
              const stroke = latest ? "#00cf29" : adjacent ? "#15803d" : "#161616";
              const opacity = emphasized ? 1 : age <= 4 ? 0.42 : age <= 11 ? 0.22 : 0.09;
              const arrowSize = getStableSvgSize(8, overlayScale);
              const arrow = emphasized
                ? segments.map(segment => buildArcArrow(segment, arrowSize)).reverse().find(Boolean)
                : undefined;

              return (
                <g key={end.id} fill="none" stroke={stroke} opacity={opacity}>
                  {segments.map((segment, index) => (
                    <path key={index} d={toSvgPath(segment) ?? undefined}
                      strokeWidth={emphasized ? 2 : 1} vectorEffect="non-scaling-stroke" />
                  ))}
                  {arrow && <path d={arrow} strokeWidth={2} vectorEffect="non-scaling-stroke"
                    strokeLinecap="round" strokeLinejoin="round" />}
                </g>
              );
            })}
          </g>
        )}

        <ReservationMapLayer targets={visibleTargets} pairs={comparisonPairs.filter((pair) => pair.actual.id === latestRecordId)} filter={layerFilter} projection={projection} isVisible={isVisible} onSelect={onSelectRecord} language={language} fontSize={getStableSvgSize(11, overlayScale)} selectedId={focusedRecordId} />

        {/* Wakeup Today Mode: Pulsing Group Markers */}
        {isWakeupMode && groupedRecords.map((group, idx) => {
          if (!isVisible(group.lon, group.lat)) return null;
          const groupNames = getWakeupGroupUserNames(group.records);
          const handleGroupSelect = () => onSelectGroup?.(group.records);
          const bubbleWidth = Math.max(
            getStableSvgSize(68, overlayScale),
            Math.min(
              getStableSvgSize(160, overlayScale),
              groupNames.reduce((max, name) => Math.max(max, name.length * bubbleTextSize * 0.8 + bubblePadding), 0),
            ),
          );
          const bubbleHeight = groupNames.length * getStableSvgSize(14, overlayScale) + getStableSvgSize(12, overlayScale);
          const bubbleTop = -bubbleHeight - getStableSvgSize(18, overlayScale);
          const bubbleTailBaseY = bubbleTop + bubbleHeight - getStableSvgSize(1.25, overlayScale);
          const bubbleTailTipY = bubbleTailBaseY + getStableSvgSize(8, overlayScale);
          const bubbleHitArea = getWakeupBubbleHitArea(
            bubbleWidth,
            bubbleTop,
            bubbleHeight,
            getStableSvgSize(10, overlayScale),
          );

          return (
            <Marker key={`wakeup-group-${idx}`} coordinates={[group.lon, group.lat]}>
              <motion.g
                onClick={handleGroupSelect}
                className="cursor-pointer"
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
              >
                <rect
                  x={bubbleHitArea.x}
                  y={bubbleHitArea.y}
                  width={bubbleHitArea.width}
                  height={bubbleHitArea.height}
                  fill="transparent"
                  pointerEvents="all"
                  onClick={handleGroupSelect}
                />
                <motion.g
                  initial={{ opacity: 0, scale: 0.9, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  className="pointer-events-auto"
                >
                  <rect
                    x={-bubbleWidth / 2}
                    y={bubbleTop}
                    width={bubbleWidth}
                    height={bubbleHeight}
                    rx="6"
                    fill="white"
                    stroke="black"
                    strokeWidth="0.6"
                  />
                  <path
                    d={`M ${-getStableSvgSize(6, overlayScale)} ${bubbleTailBaseY} L 0 ${bubbleTailTipY} L ${getStableSvgSize(6, overlayScale)} ${bubbleTailBaseY} Z`}
                    fill="white"
                    stroke="black"
                    strokeWidth="0.6"
                  />
                  {groupNames.map((name, nameIndex) => (
                    <text
                      key={`${name}-${nameIndex}`}
                      x="0"
                      y={bubbleTop + getStableSvgSize(16, overlayScale) + nameIndex * getStableSvgSize(14, overlayScale)}
                      className="font-sans font-bold fill-black"
                      style={{ fontSize: `${bubbleTextSize}px` }}
                      textAnchor="middle"
                    >
                      {name}
                    </text>
                  ))}
                </motion.g>
                {/* Inner Point */}
                <circle r={2} fill="#000" />
                {/* Pulsing Neon Ring */}
                <motion.circle
                  r={6}
                  fill="transparent"
                  stroke="#00FF00"
                  strokeWidth={1}
                  animate={{ scale: [1, 1.5, 1], opacity: [0.6, 0.2, 0.6] }}
                  transition={{ duration: 2, repeat: Infinity }}
                />
              </motion.g>
            </Marker>
          );
        })}

        {/* Normal Mode: Individual Markers */}
        {!isWakeupMode && records.map((record) => {
          const isLatestRecord = latestRecordId === record.id;
          const isSelected = selectedId === record.id || (!selectedId && isLatestRecord);
          const showActualLabel = isLatestRecord && !!record.wakeEventId;
          const isHighlighted = highlightedIds.includes(record.id);
          const baseMarkerRadius = getCityVisitMarkerRadius(records, record);
          const markerRadius = isSelected
            ? baseMarkerRadius + 0.5
            : isHighlighted
              ? baseMarkerRadius + 0.2
              : baseMarkerRadius;
          const long = parseFloat(record.longitude as any);
          const lat = parseFloat(record.latitude as any);
          const cityLabel = getRecordCity(record, language);
          const handleRecordSelect = () => onSelectRecord(record);
          const labelHitArea = getMarkerLabelHitArea(cityLabel, markerLabelSize);
          const greetingHitArea = getGreetingBubbleHitArea(
            greetingBubbleWidth,
            greetingBubbleHeight,
            greetingBubbleYOffset,
            getStableSvgSize(8, overlayScale),
          );

          if (isNaN(long) || isNaN(lat)) return null;
          if (!isVisible(long, lat)) return null;

          return (
            <Marker key={record.id} coordinates={[long, lat]}>
              <motion.g
                initial={{ scale: 0 }}
                animate={{ 
                  scale: isHighlighted ? 1.2 : 1,
                }}
                onClick={handleRecordSelect}
                role="button" tabIndex={0}
                aria-label={showActualLabel ? `${language === "zh" ? "實際甦醒位置" : "Actual awakening"} · ${cityLabel}` : cityLabel}
                onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); handleRecordSelect(); } }}
                className="cursor-pointer"
              >
                <circle r={getStableSvgSize(12, overlayScale)} fill="transparent" pointerEvents="all" />
                {/* Small Solid Black Dot Marker */}
                <circle
                  r={markerRadius}
                  fill="#000"
                />
                
                {showActualLabel ? <>
                  <title>{`${language === "zh" ? "實際甦醒位置" : "Actual awakening"} · ${cityLabel}`}</title>
                  <text y={getStableSvgSize(18, overlayScale)} textAnchor="middle" fontSize={getStableSvgSize(11, overlayScale)} fontFamily="monospace" fill="black" stroke="white" strokeWidth={3} paintOrder="stroke">{language === "zh" ? "實際甦醒位置" : "Actual awakening"} · {cityLabel}</text>
                </> : null}
                {/* Selection Ring - neon green glow */}
                {isSelected && (
                  <motion.circle
                    r={6}
                    fill="none"
                    stroke="#00FF00"
                    strokeWidth={0.5}
                    initial={{ scale: 0.8, opacity: 0.8 }}
                    animate={{ scale: 2, opacity: 0 }}
                    transition={{ repeat: Infinity, duration: 2 }}
                  />
                )}

                {/* City label for the selected or latest record */}
                {isSelected && !showActualLabel && (
                  <>
                    <rect
                      x={labelHitArea.x}
                      y={labelHitArea.y}
                      width={labelHitArea.width}
                      height={labelHitArea.height}
                      fill="transparent"
                      pointerEvents="all"
                      onClick={handleRecordSelect}
                    />
                    <motion.text
                      initial={{ opacity: 0, y: 5 }}
                      animate={{ opacity: 1, y: -8 }}
                      className="font-mono font-bold uppercase tracking-tighter fill-black"
                      style={{ fontSize: `${markerLabelSize}px` }}
                      textAnchor="middle"
                    >
                      {cityLabel}
                    </motion.text>
                  </>
                )}

                {/* Good Morning Speech Bubble */}
                {isSelected && (
                  <motion.g
                    initial={{ opacity: 0, scale: 0, y: 0 }}
                    animate={{ opacity: 1, scale: 1, y: -greetingBubbleYOffset }}
                    transition={{ type: "spring", damping: 12, stiffness: 200 }}
                    className="pointer-events-auto"
                  >
                    <rect
                      x={greetingHitArea.x}
                      y={greetingHitArea.y}
                      width={greetingHitArea.width}
                      height={greetingHitArea.height}
                      fill="transparent"
                      pointerEvents="all"
                      onClick={handleRecordSelect}
                    />
                    {/* Bubble Background */}
                    <rect
                      x={-greetingBubbleWidth / 2}
                      y={-greetingBubbleHeight}
                      width={greetingBubbleWidth}
                      height={greetingBubbleHeight}
                      rx={greetingBubbleRadius}
                      fill="white"
                      stroke="black"
                      strokeWidth="0.5"
                      className="shadow-sm"
                    />
                    {/* Bubble Tail */}
                    <path
                      d={`M ${-getStableSvgSize(5, overlayScale)} 0 L 0 ${getStableSvgSize(5, overlayScale)} L ${getStableSvgSize(5, overlayScale)} 0 Z`}
                      fill="white"
                      stroke="black"
                      strokeWidth="0.5"
                    />
                    {/* Greeting Text */}
                    <text
                      y={-greetingTextYOffset}
                      className="font-sans font-bold fill-black"
                      style={{ fontSize: `${greetingTextSize}px` }}
                      textAnchor="middle"
                    >
                      {record.greeting || "Good Morning!"}
                    </text>
                  </motion.g>
                )}
              </motion.g>
            </Marker>
          );
        })}
        {journeyDestination && <>
          <rect width={800} height={600} fill="transparent" pointerEvents="all" />
          {arrivedAt === flightId && <Marker coordinates={[flightLongitude, flightLatitude]}>
            <circle r={getStableSvgSize(5, overlayScale)} fill="#00ff00" stroke="#111" />
            {!mobileJourneyFlight && <foreignObject
              x={-getStableSvgSize(92, overlayScale)} y={-getStableSvgSize(168, overlayScale)}
              width={getStableSvgSize(184, overlayScale)} height={getStableSvgSize(192, overlayScale)}
            >
              <div className="pointer-events-none flex h-full items-end justify-center pb-12">
                <JourneyPlaneButton language={language} onOpen={journeyDestination.onOpen} reducedMotion={reducedMotion} />
              </div>
            </foreignObject>}
          </Marker>}
        </>}
      </ComposableMap>
      {mobileJourneyFlight && journeyDestination && arrivedAt === flightId && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
          <JourneyPlaneButton language={language} onOpen={journeyDestination.onOpen} reducedMotion={reducedMotion} />
        </div>
      )}
    </div>
  );
};

export default Map;
