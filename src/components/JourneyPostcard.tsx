import React, { useEffect, useRef, useState } from "react";
import { animate, motion, useReducedMotion } from "motion/react";
import { ComposableMap, Geographies, Geography, Graticule, Sphere } from "react-simple-maps";
import { getRecordCity, getRecordCountry, type UiLanguage } from "../i18n";
import type { JourneyEvent } from "../journey";
import type { NotionRecord } from "../types";
import { getJourneyEventImage } from "../services/journey";

const world = "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json";

export default function JourneyPostcard({ event, record, userName, language, onAccept, onDismiss }: {
  event: JourneyEvent;
  record: NotionRecord;
  userName: string;
  language: UiLanguage;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const dialog = useRef<HTMLDialogElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState(false);
  const [progress, setProgress] = useState(0);
  const [image, setImage] = useState("");
  const [imageFailed, setImageFailed] = useState(false);
  const [imageAttempt, setImageAttempt] = useState(0);
  const zh = language === "zh";
  const title = zh ? event.title : event.titleEn || event.title;
  const story = zh ? event.story : event.storyEn || event.story;
  const city = getRecordCity(record, language);
  const country = getRecordCountry(record, language);
  const [latitude, longitude] = event.point;
  const arrived = reducedMotion || progress >= 1;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const flight = animate(0, 1, { duration: 1.8, ease: "linear", onUpdate: setProgress });
    return () => flight.stop();
  }, [reducedMotion]);

  useEffect(() => {
    if (opened) acceptButton.current?.focus();
    else if (arrived) openButton.current?.focus();
  }, [arrived, opened]);

  useEffect(() => {
    let active = true;
    getJourneyEventImage(userName, event.id).then(url => {
      if (active) setImage(url);
    }).catch(() => {
      if (active) setImageFailed(true);
    });
    return () => { active = false; };
  }, [userName, event.id, imageAttempt]);

  const turn = Math.min(progress / 0.7, 1);
  const turnEase = turn * turn * (3 - 2 * turn);
  const zoom = Math.max((progress - 0.7) / 0.3, 0);
  const rotation = [-longitude + 150 * (1 - turnEase), -latitude + 18 * (1 - turnEase), 0];
  const imageAction = zh ? "重試照片" : "Retry photo";

  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); onDismiss(); }}
    aria-label={zh ? "旅人明信片" : "Traveler’s postcard"}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-auto border border-black bg-[#f6f5ee] p-0 text-black shadow-2xl backdrop:bg-black/60">
    {!opened ? <div className="relative isolate grid aspect-[4/3] min-h-64 place-items-center overflow-hidden bg-[#e5e7dd] sm:aspect-[16/9]">
      <div className="absolute inset-0" aria-hidden="true">
        <ComposableMap width={640} height={440} projection="geoOrthographic"
          projectionConfig={{ rotate: reducedMotion ? [-longitude, -latitude, 0] : rotation, scale: 175 + 495 * (reducedMotion ? 1 : zoom) }}
          style={{ width: "100%", height: "100%" }}>
          <Sphere stroke="#40433a" strokeWidth={1} fill="#f5f4eb" />
          <Graticule stroke="#989c8c" strokeWidth={0.55} />
          <Geographies geography={world}>
            {({ geographies }) => geographies.map(geo => <Geography key={geo.rsmKey} geography={geo}
              fill="#cbd0bf" stroke="#6c7366" strokeWidth={0.55} />)}
          </Geographies>
          {arrived && <circle cx={320} cy={220} r={6} fill="#00ff00" stroke="#171717" strokeWidth={2} />}
        </ComposableMap>
      </div>
      <div className="absolute bottom-0 left-0 right-0 border-t border-black/20 bg-[#f6f5ee] px-5 py-3 font-mono text-xs">
        {city} · {country} · {event.localTime}
      </div>
      {arrived && <motion.button ref={openButton} type="button" onClick={() => setOpened(true)}
        initial={reducedMotion ? false : { opacity: 0, y: 28, rotate: -8, scale: 0.75 }}
        animate={{ opacity: 1, y: -32, rotate: -4, scale: 1 }}
        transition={{ duration: reducedMotion ? 0 : 0.42 }}
        className="relative flex min-h-28 w-44 flex-col items-center justify-end gap-3 border border-black bg-[#fffdf4] p-3 shadow-[5px_5px_0_#171717] focus-visible:outline-4 focus-visible:outline-lime-500">
        <span aria-hidden="true" className="absolute inset-x-0 top-0 h-12 bg-[#dfdfd0]"
          style={{ clipPath: "polygon(0 0, 100% 0, 50% 100%)" }} />
        <span aria-hidden="true" className="relative grid h-7 w-7 place-items-center rounded-full border border-black bg-[#00ff00]">✳</span>
        <span className="text-sm font-bold">{zh ? "打開信封" : "Open envelope"}</span>
      </motion.button>}
    </div> : <motion.div initial={reducedMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }} transition={{ duration: reducedMotion ? 0 : 0.25 }}>
      <div className="grid sm:grid-cols-[1fr_1fr]">
        <div className="grid min-h-40 place-items-center bg-[#dbddd0] sm:min-h-full">
          {image ? <img src={image} alt={title} onError={() => { setImage(""); setImageFailed(true); }} className="h-full max-h-[40dvh] w-full object-cover sm:max-h-none" /> :
            imageFailed ? <button type="button" className="m-6 underline underline-offset-4"
              onClick={() => { setImageFailed(false); setImageAttempt(value => value + 1); }}>{imageAction}</button> :
            <p role="status" className="p-6 text-sm">{zh ? "照片準備中…" : "Preparing the photo…"}</p>}
        </div>
        <div className="relative p-5 sm:p-7">
          <div className="ml-auto mb-4 w-fit max-w-full -rotate-3 border-2 border-dashed border-[#3e5b42] px-3 py-2 text-right font-mono text-xs font-bold uppercase text-[#3e5b42]">
            <span className="block">{city}</span><span>{country}</span>
          </div>
          <p className="font-mono text-xs text-gray-600">{event.localTime} · {event.place}</p>
          <h2 className="mt-2 text-xl font-bold">{title}</h2>
          <p className="mt-3 whitespace-pre-line text-sm leading-7">{story}</p>
        </div>
      </div>
      <footer className="flex justify-end border-t border-black px-5 py-4">
        <button ref={acceptButton} type="button" onClick={onAccept}
          className="min-h-11 border border-black bg-[#00ff00] px-6 font-bold shadow-[3px_3px_0_#171717] focus-visible:outline-2 focus-visible:outline-offset-4">
          {zh ? "收下明信片" : "Keep postcard"}
        </button>
      </footer>
    </motion.div>}
  </dialog>;
}
