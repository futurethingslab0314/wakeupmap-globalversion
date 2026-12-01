import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { getRecordCity, getRecordCountry, type UiLanguage } from "../i18n";
import type { JourneyEvent } from "../journey";
import type { NotionRecord } from "../types";
import { getJourneyEventImage } from "../services/journey";

export default function JourneyPostcard({ event, record, userName, language, mobile, open, onAccept, onDismiss }: {
  event: JourneyEvent;
  record: NotionRecord;
  userName: string;
  language: UiLanguage;
  mobile: boolean;
  open: boolean;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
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
    (closeButton.current ?? acceptButton.current)?.focus({ preventScroll: true });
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
    className={`fixed border border-black bg-[#f6f5ee] p-0 text-black shadow-2xl backdrop:bg-black/60 ${
      mobile
        ? "inset-x-0 bottom-0 top-auto mx-auto my-0 w-full max-w-none overflow-visible border-x-0 border-b-0"
        : "inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-auto"
    }`}>
    <motion.div
      className={mobile ? "flex max-h-[85dvh] flex-col border-t border-black bg-[#f6f5ee]" : undefined}
      initial={reducedMotion ? false : mobile ? {y: "100%"} : {
        opacity: 0.65, scale: 0.25, rotate: -12,
        clipPath: "polygon(8% 47%, 100% 0%, 73% 100%, 42% 66%)",
      }}
      animate={mobile ? {y: 0} : {
        opacity: 1, scale: 1, rotate: 0,
        clipPath: "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)",
      }}
      transition={{duration: reducedMotion ? 0 : mobile ? 0.32 : 0.55, ease: "easeOut"}}
    >
      {mobile && (
        <div className="flex shrink-0 items-center justify-between border-b border-black/15 pl-5 pr-2">
          <span className="font-mono text-xs font-bold">{zh ? "旅人明信片" : "Traveler’s postcard"}</span>
          <button ref={closeButton} type="button" onClick={onDismiss}
            aria-label={zh ? "關閉明信片" : "Close postcard"}
            className="grid size-11 place-items-center focus-visible:outline-2 focus-visible:outline-offset-[-4px]">
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
      )}
      <div className={mobile ? "min-h-0 overflow-y-auto overscroll-contain" : "grid grid-cols-2"}>
        <div className={mobile ? "p-5" : "col-start-2 row-start-1 p-7"}>
          <div className="ml-auto mb-4 w-fit max-w-full -rotate-3 border-2 border-dashed border-[#3e5b42] px-3 py-2 text-right font-mono text-xs font-bold uppercase text-[#3e5b42]">
            <span className="block">{city}</span><span>{country}</span>
          </div>
          <p className="font-mono text-xs text-gray-600">{event.localTime} · {event.place}</p>
          <h2 className="mt-2 text-xl font-bold">{title}</h2>
          <p className="mt-3 whitespace-pre-line text-sm leading-7">{story}</p>
        </div>
        <div className={mobile
          ? "mx-5 mb-5 overflow-hidden border border-black/15 bg-[#dbddd0]"
          : "col-start-1 row-start-1 grid min-h-40 place-items-center bg-[#dbddd0]"}>
          {image ? <img src={image} alt={title} onError={() => { setImage(""); setImageFailed(true); }}
            className={mobile ? "aspect-[4/3] w-full object-cover" : "h-full w-full object-cover"} /> :
            imageFailed ? <button type="button" className="m-4 min-h-11 underline underline-offset-4"
              onClick={() => { setImageFailed(false); setImageAttempt(value => value + 1); }}>{imageAction}</button> :
            <p role="status" className={mobile ? "px-4 py-3 text-sm" : "p-6 text-sm"}>
              {zh ? "照片準備中…" : "Preparing the photo…"}
            </p>}
        </div>
      </div>
      <footer className={`flex shrink-0 justify-end border-t border-black bg-[#f6f5ee] px-5 pt-3 ${
        mobile ? "pb-[calc(0.75rem+env(safe-area-inset-bottom))]" : "pb-4"
      }`}>
        <button ref={acceptButton} type="button" onClick={onAccept}
          className={`min-h-11 border border-black bg-[#00ff00] px-6 font-bold shadow-[3px_3px_0_#171717] focus-visible:outline-2 focus-visible:outline-offset-4 ${mobile ? "w-full" : ""}`}>
          {zh ? "收下明信片" : "Keep postcard"}
        </button>
      </footer>
    </motion.div>
  </dialog>;
}
