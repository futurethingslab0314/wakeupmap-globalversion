import React, {useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {ChevronLeft, ChevronRight, X} from "lucide-react";
import {motion, useReducedMotion} from "motion/react";
import {ComposableMap, Geographies, Geography, Marker, Sphere} from "react-simple-maps";
import {getRecordCity, getRecordCountry, getRecordStory, type UiLanguage} from "../i18n";
import {getJournalDateLabel} from "../journalTable";
import type {Journey} from "../journey";
import {readJourneyRecap} from "../services/journey";
import type {NotionRecord} from "../types";
import {EventImage, eventTitle} from "./JourneyDetails";

export const recapScrollTransition = {duration: 0.42, ease: "easeInOut" as const};

export default function JourneyRecap({record, language, initialEventId, startAtLatest = false, embedded = false, active = true, onClose}: {
  key?: string;
  record: NotionRecord;
  language: UiLanguage;
  initialEventId?: string;
  startAtLatest?: boolean;
  embedded?: boolean;
  active?: boolean;
  onClose: () => void;
}) {
  const zh = language === "zh";
  const reducedMotion = useReducedMotion();
  const dialog = useRef<HTMLDialogElement>(null);
  const iframe = useRef<HTMLIFrameElement>(null);
  const detail = useRef<HTMLElement>(null);
  const mobilePage = useRef<HTMLElement>(null);
  const [journey, setJourney] = useState<Journey>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null | undefined>(initialEventId ?? (startAtLatest ? undefined : null));
  const [overview, setOverview] = useState(false);
  const events = journey?.events ?? [];
  const event = selectedId === undefined ? events.at(-1) : events.find(item => item.id === selectedId);
  const step = event ? events.indexOf(event) + 1 : 0;
  const city = getRecordCity(record, language);
  const country = getRecordCountry(record, language);
  const awakeningLabel = `08:00 · ${city} · ${country}`;
  const story = event ? (zh ? event.story : event.storyEn || event.story) : getRecordStory(record, language);
  const hasLocation = Number.isFinite(record.latitude) && Number.isFinite(record.longitude);

  useEffect(() => {
    if (embedded) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [embedded]);

  useEffect(() => {
    if (!record.userName) return;
    let active = true;
    readJourneyRecap(record.userName, record.id).then(result => {
      if (active) setJourney({...result, events: [...result.events].sort((a, b) => a.pressedAt.localeCompare(b.pressedAt))});
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [record.id, record.userName, retry]);

  const notify = () => {
    iframe.current?.contentWindow?.postMessage({
      type: "journey-map",
      mode: overview ? "recap-overview" : "recap",
      anchor: [record.latitude, record.longitude],
      embedded,
      anchorLabel: zh ? "甦醒位置" : "Awakening location",
      events: events.map(item => ({...item, title: eventTitle(item, language)})),
      eventId: event?.id,
      language,
    }, window.location.origin);
  };

  useEffect(notify, [record.latitude, record.longitude, journey, selectedId, overview, language]);
  useEffect(() => {
    (embedded ? mobilePage.current : detail.current)?.scrollTo(0, 0);
  }, [embedded, event?.id]);
  function go(index: number) {
    setSelectedId(events[index - 1]?.id ?? null);
    setOverview(false);
  }

  function moveChapter(direction: -1 | 1) {
    const next = step + direction;
    if (next < 0) onClose();
    else if (next <= events.length) go(next);
  }

  function handleArrow(event: Pick<KeyboardEvent, "key" | "target" | "preventDefault">) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable]")) return;
    event.preventDefault();
    moveChapter(event.key === "ArrowLeft" ? -1 : 1);
  }

  useEffect(() => {
    if (!embedded || !active) return;
    window.addEventListener("keydown", handleArrow);
    return () => window.removeEventListener("keydown", handleArrow);
  });

  useEffect(() => {
    if (!active) return;
    function onMapMessage({origin, source, data}: MessageEvent) {
      if (origin !== window.location.origin || source !== iframe.current?.contentWindow) return;
      if (data?.type === "journey-map-direction" && (data.direction === -1 || data.direction === 1)) {
        moveChapter(data.direction);
      } else if (data?.type === "journey-map-select" &&
          (data.id === null || journey?.events.some(item => item.id === data.id))) {
        setSelectedId(data.id ?? null);
        setOverview(false);
      }
    }
    window.addEventListener("message", onMapMessage);
    return () => window.removeEventListener("message", onMapMessage);
  });

  const label = zh ? "旅程回顧" : "Journey recap";
  const mapContent = <>
      {hasLocation && <iframe ref={iframe} src="/journey-map.html" onLoad={notify}
        title={zh ? "一整天的城市路線" : "The day’s city route"} className={`absolute inset-0 h-full w-full border-0 ${embedded ? "touch-pan-y" : ""}`} />}
      <div aria-hidden="true" className="recap-map-gradient pointer-events-none absolute inset-0" />
      <button type="button" onClick={onClose} aria-label={zh ? "關閉回顧，返回地點資料" : "Close recap and return to location data"}
        className="group absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-20 grid size-11 place-items-center rounded-full bg-white/65 transition-colors hover:bg-white focus-visible:outline-2 lg:right-5 lg:top-5">
        <X aria-hidden="true" className="size-6 text-gray-600 group-hover:text-black" />
      </button>

      {hasLocation && <button type="button" onClick={() => go(0)}
        aria-label={zh ? "回到甦醒位置" : "Return to the awakening location"}
        className={`absolute ${embedded ? "bottom-4" : "bottom-[46%]"} left-3 z-10 w-20 rounded-full p-1 transition-colors hover:bg-white/30 focus-visible:outline-2 lg:bottom-5 lg:left-8 lg:w-28`}>
        <ComposableMap width={140} height={130} projection="geoOrthographic"
          projectionConfig={{rotate: [-record.longitude, -record.latitude, 0], scale: 59}} className="block w-full">
          <Sphere stroke="#242922" strokeWidth={1} fill="#e6efda" />
          <Geographies geography="https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json">
            {({geographies}) => geographies.map(geo => <Geography key={geo.rsmKey} geography={geo} fill="#afb7a9" stroke="#e6efda" strokeWidth={0.45} />)}
          </Geographies>
          <Marker coordinates={[record.longitude, record.latitude]}>
            <circle r={5} fill="#63ff0c" stroke="#222" strokeWidth={1.5} />
          </Marker>
        </ComposableMap>
        <span className="block truncate text-center font-mono text-[10px]">{city}</span>
      </button>}

  </>;
  const chapters = (
      <section aria-label={zh ? "旅程段落" : "Journey chapters"}
        className={embedded
          ? "relative px-5 pt-2 pb-[calc(var(--mobile-footer-height)+var(--safe-bottom)+1rem)]"
          : "absolute inset-x-0 bottom-0 z-10 flex h-[44%] min-h-0 flex-col px-5 lg:left-0 lg:right-auto lg:top-10 lg:bottom-36 lg:h-auto lg:w-[min(40vw,480px)] lg:px-8 xl:px-12"}>
        <p className="my-2 shrink-0 font-mono text-[10px] uppercase tracking-[0.18em] text-gray-600 lg:mb-5">
          {getJournalDateLabel(record)} · {city}
        </p>
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-black/15">
          {!embedded && <button type="button" onClick={() => go(step - 1)} disabled={step === 0}
            aria-label={zh ? "上一段" : "Previous chapter"} className="grid size-11 place-items-center disabled:opacity-25"><ChevronLeft aria-hidden="true" /></button>}
          <select aria-label={zh ? "選擇旅程段落" : "Select a chapter"} value={step} onChange={e => go(Number(e.target.value))}
            className="min-h-11 min-w-0 flex-1 truncate bg-transparent text-sm font-semibold">
            <option value={0}>{awakeningLabel}</option>
            {events.map((item, index) => <option key={item.id} value={index + 1}>{item.localTime} · {eventTitle(item, language)}</option>)}
          </select>
          {!embedded && <button type="button" onClick={() => go(step + 1)} disabled={step >= events.length}
            aria-label={zh ? "下一段" : "Next chapter"} className="grid size-11 place-items-center disabled:opacity-25"><ChevronRight aria-hidden="true" /></button>}
        </div>
        <article ref={detail} className={`space-y-3 py-4 ${embedded ? "" : "min-h-0 flex-1 overflow-y-auto overscroll-y-contain pr-3 lg:py-6"}`}>
          <p className="font-mono text-xs text-[#465043]">{event ? `${event.localTime} · ${event.place}` : awakeningLabel}</p>
          {event && <h3 className="text-2xl font-bold leading-tight">{eventTitle(event, language)}</h3>}
          {!event && record.greeting && <p className="font-semibold" dir="auto">{record.greeting}</p>}
          <p className="whitespace-pre-line text-sm leading-relaxed">{story || (zh ? "這一段還沒有故事。" : "There’s no story for this chapter yet.")}</p>
          {event && record.userName ? (active && <EventImage key={event.id} event={event} recordId={record.id} userName={record.userName} language={language} />) :
            record.imageUrl && <img className="h-auto w-full" src={record.imageUrl} alt={zh ? "甦醒早餐" : "Awakening breakfast"} />}
          {failed ? <button type="button" className="min-h-11 underline" onClick={() => { setFailed(false); setRetry(value => value + 1); }}>
            {zh ? "重試載入旅程路線" : "Retry loading the route"}
          </button> : !journey && record.userName ? <p role="status" className="text-xs">{zh ? "正在載入當天路線…" : "Loading the day’s route…"}</p> : null}
        </article>
        {events.length > 0 && <button type="button" aria-pressed={overview} onClick={() => setOverview(value => !value)}
          className="min-h-11 shrink-0 border-t border-black/15 text-left font-mono text-xs font-semibold transition-colors hover:text-[#365821]">
          {overview ? (zh ? "回到這一段路線" : "Back to this leg") : (zh ? "看整天的路線" : "View the full day’s route")}
        </button>}
      </section>
  );

  if (embedded) return (
    <section ref={mobilePage} aria-label={label} aria-hidden={!active || undefined}
      {...(!active ? {inert: ""} : {})}
      className="mobile-recap-page overflow-x-hidden overflow-y-auto overscroll-y-contain text-gray-900">
      <div className="relative h-[56svh] min-h-72">{mapContent}</div>
      {chapters}
      {active && createPortal(
        <nav aria-label={zh ? "回顧導覽" : "Recap navigation"}
          className="fixed inset-x-0 bottom-0 z-[100] border-t border-black bg-white safe-bottom-pad">
          <div className="flex h-16">
            <button type="button" onClick={() => moveChapter(-1)}
              aria-label={step === 0 ? (zh ? "返回地點資料" : "Back to location data") : (zh ? "上一段" : "Previous chapter")}
              className="flex flex-1 items-center justify-center gap-1 border-r border-black">
              <ChevronLeft aria-hidden="true" className="size-6" />
              <span className="font-mono text-xs">{step === 0 ? (zh ? "地點資料" : "Location Data") : (zh ? "上一段" : "Previous")}</span>
            </button>
            <button type="button" onClick={() => moveChapter(1)} disabled={step >= events.length}
              aria-label={zh ? "下一段" : "Next chapter"}
              className="flex flex-1 items-center justify-center gap-1 disabled:opacity-30">
              <span className="font-mono text-xs">{zh ? "下一段" : "Next"}</span>
              <ChevronRight aria-hidden="true" className="size-6" />
            </button>
          </div>
        </nav>, document.body,
      )}
    </section>
  );

  return (
    <motion.dialog ref={dialog}
      initial={reducedMotion ? false : {x: "100%"}}
      animate={{x: "0%"}}
      exit={reducedMotion ? {x: "0%"} : {x: "100%"}}
      transition={reducedMotion ? {duration: 0} : recapScrollTransition}
      aria-label={label}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={handleArrow}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-[#e6efda] p-0 text-gray-900 backdrop:bg-transparent">
      {mapContent}
      {chapters}
    </motion.dialog>
  );
}
