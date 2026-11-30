import React, { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { getRecordCity, getRecordCountry, type UiLanguage } from "../i18n";
import type { JourneyEvent } from "../journey";
import type { NotionRecord } from "../types";
import { getJourneyEventImage } from "../services/journey";

export default function JourneyPostcard({ event, record, userName, language, open, onAccept, onDismiss }: {
  event: JourneyEvent;
  record: NotionRecord;
  userName: string;
  language: UiLanguage;
  open: boolean;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const dialog = useRef<HTMLDialogElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const [image, setImage] = useState("");
  const [imageFailed, setImageFailed] = useState(false);
  const [imageAttempt, setImageAttempt] = useState(0);
  const zh = language === "zh";
  const title = zh ? event.title : event.titleEn || event.title;
  const story = zh ? event.story : event.storyEn || event.story;
  const city = getRecordCity(record, language);
  const country = getRecordCountry(record, language);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    element?.showModal();
    acceptButton.current?.focus();
    return () => element?.close();
  }, [open]);

  useEffect(() => {
    let active = true;
    getJourneyEventImage(userName, event.id).then(url => {
      if (active) setImage(url);
    }).catch(() => {
      if (active) setImageFailed(true);
    });
    return () => { active = false; };
  }, [userName, event.id, imageAttempt]);

  if (!open) return null;
  const imageAction = zh ? "重試照片" : "Retry photo";

  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); onDismiss(); }}
    aria-label={zh ? "旅人明信片" : "Traveler’s postcard"}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-auto border border-black bg-[#f6f5ee] p-0 text-black shadow-2xl backdrop:bg-black/60">
    <motion.div initial={reducedMotion ? false : {
      opacity: 0.65, scale: 0.25, rotate: -12,
      clipPath: "polygon(8% 47%, 100% 0%, 73% 100%, 42% 66%)",
    }} animate={{
      opacity: 1, scale: 1, rotate: 0,
      clipPath: "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)",
    }} transition={{duration: reducedMotion ? 0 : 0.55, ease: "easeOut"}}>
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
    </motion.div>
  </dialog>;
}
