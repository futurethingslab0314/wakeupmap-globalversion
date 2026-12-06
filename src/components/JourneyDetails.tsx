import React, {useEffect, useRef, useState} from "react";
import type {Journey, JourneyEvent, JourneyPoint} from "../journey";
import {uiText, type UiLanguage} from "../i18n";
import {getJourneyEventImage} from "../services/journey";

export const eventTitle = (event: JourneyEvent, language: UiLanguage) =>
  language === "en" ? event.titleEn || event.title : event.title;

export function EventImage({event,userName,language,recordId}:{key?:string;event:JourneyEvent;userName:string;language:UiLanguage;recordId?:string}) {
  const [url,setUrl]=useState("");
  const [failed,setFailed]=useState(false);
  const [retry,setRetry]=useState(0);
  const meal=event.meal;
  useEffect(()=>{
    let active=true;
    getJourneyEventImage(userName,event.id,recordId).then(image=>{if(active)setUrl(image);})
      .catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[event.id,userName,recordId,retry]);
  return <div className="space-y-2">
    {url ? <img className="max-h-80 w-full object-cover" src={url} alt={meal?.name || eventTitle(event, language)} /> :
      failed ? <button type="button" className="underline text-xs" onClick={()=>{setFailed(false);setRetry(value=>value+1);}}>
        {language==="zh"?"重試圖片":"Retry image"}
      </button> : <p className="text-xs text-gray-500">{language==="zh"?"正在準備圖片…":"Preparing image…"}</p>}
    {meal && <details className="border-y border-black/15 py-2">
      <summary className="cursor-pointer font-semibold">{language==="zh"?"食譜":"Recipe"} · {meal.name}</summary>
      <h4 className="mt-3 font-semibold">{language==="zh"?"材料":"Ingredients"}</h4>
      <ul className="list-disc pl-5">{meal.ingredients.map((item,index)=><li key={index}>{item}</li>)}</ul>
      <h4 className="mt-3 font-semibold">{language==="zh"?"步驟":"Steps"}</h4>
      <ol className="list-decimal pl-5">{meal.steps.map((item,index)=><li key={index}>{item}</li>)}</ol>
    </details>}
  </div>;
}

function JourneyMap({anchor, events, event, language, presses, onSelect}: {
  anchor: JourneyPoint;
  events: JourneyEvent[];
  presses?: Journey["presses"];
  event?: JourneyEvent;
  language: UiLanguage;
  onSelect?: (id: string) => void;
}) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const notify = () => iframe.current?.contentWindow?.postMessage({
    type: "journey-map",
    anchor,
    language,
    presses,
    events: events.map(item => ({...item, title: eventTitle(item, language)})),
    eventId: event?.id,
    mode: event ? "event" : "overview",
  }, window.location.origin);

  useEffect(notify, [anchor, events, event, language, presses]);
  useEffect(() => {
    if (!onSelect) return;
    function select({origin, source, data}: MessageEvent) {
      if (origin === window.location.origin && source === iframe.current?.contentWindow &&
          data?.type === "journey-map-select" && events.some(item => item.id === data.id)) {
        onSelect?.(data.id);
      }
    }
    window.addEventListener("message", select);
    return () => window.removeEventListener("message", select);
  }, [events, onSelect]);

  return <iframe ref={iframe} onLoad={notify} src="/journey-map.html"
    loading={event ? "lazy" : "eager"}
    title={event ? event.place : language === "zh" ? "今日旅程總覽" : "Today’s route"}
    className={`w-full border border-black/15 ${event ? "aspect-[2/1]" : "aspect-[5/3]"}`} />;
}

function EventEntry({event, presses, anchor, userName, language, onTop}: {
  key?: string;
  event: JourneyEvent;
  presses: Journey["presses"];
  anchor: JourneyPoint;
  userName: string;
  language: UiLanguage;
  onTop: () => void;
}) {
  const entry = useRef<HTMLElement>(null);
  const [showImage, setShowImage] = useState(false);
  useEffect(() => {
    const element = entry.current;
    if (!element) return;
    const observer = new IntersectionObserver(([item]) => {
      if (item.isIntersecting) {
        setShowImage(true);
        observer.disconnect();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const regions = new Intl.DisplayNames([language === "zh" ? "zh-TW" : "en"], {type: "region"});

  return <article ref={entry} id={`journey-event-${event.id}`} tabIndex={-1}
    className="scroll-mt-6 space-y-4 border-t border-black/20 py-7">
    <header>
      <p className="font-mono text-xs text-gray-600"><time>{event.localTime}</time> · {event.place}</p>
      <h3 className="mt-2 text-2xl font-semibold">{eventTitle(event, language)}</h3>
    </header>
    <p className="leading-relaxed">{language === "en" ? event.storyEn || event.story : event.story}</p>
    <JourneyMap anchor={anchor} events={[event]} event={event} language={language} />
    {showImage && <EventImage event={event} userName={userName} language={language} />}
    <div className="text-xs text-gray-600">
      <p>{language === "zh" ? "偷看時間" : "Peek time"}</p>
      {presses.map(press => {
        const date = new Intl.DateTimeFormat("sv-SE", {
          timeZone: press.timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit",
          hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
        });
        const location = press.countryCode ? regions.of(press.countryCode) : undefined;
        return <time key={press.id} dateTime={press.pressedAt} className="block">
          {date.format(new Date(press.pressedAt)).replaceAll("-", "/")}
          {location ? ` · ${location}` : !press.timeZone ? " · UTC" : ""}
        </time>;
      })}
    </div>
    <button type="button" onClick={onTop} className="text-sm underline underline-offset-4">
      {language === "zh" ? "↑ 回到總覽地圖" : "↑ Back to route overview"}
    </button>
  </article>;
}

export default function JourneyDetails({journey, userName, language, entryId}: {
  journey: Journey; userName: string; language: UiLanguage; entryId?: string;
}) {
  useEffect(() => {
    if (!entryId) return;
    const target = document.getElementById(`journey-event-${entryId}`);
    target?.focus({preventScroll: true});
    target?.scrollIntoView({block: "start", behavior: "instant"});
  }, [entryId]);
  if (!journey.record) return null;
  const anchor: JourneyPoint = [journey.record.latitude, journey.record.longitude];
  const newestFirst = [...journey.events].reverse();
  function jumpTo(id: string) {
    const target = document.getElementById(id);
    target?.focus({preventScroll: true});
    target?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  return <section className="space-y-4" aria-label={uiText[language].travelJournal}>
    <h3 id="journey-overview" tabIndex={-1} className="scroll-mt-6 text-xl font-semibold">
      {language === "zh" ? "今日旅程" : "Today’s journey"}
    </h3>
    <JourneyMap anchor={anchor} events={journey.events} presses={journey.presses} language={language}
      onSelect={id => jumpTo(`journey-event-${id}`)} />
    {journey.events.length > 1 && <nav className="flex flex-wrap gap-x-4 gap-y-2"
      aria-label={language === "zh" ? "跳到事件" : "Jump to a moment"}>
      {newestFirst.map(event => <button key={event.id} type="button"
        className="py-1 text-sm underline underline-offset-4"
        onClick={() => jumpTo(`journey-event-${event.id}`)}>
        {event.localTime} · {event.place}
      </button>)}
    </nav>}
    {newestFirst.map(event => <EventEntry key={event.id} event={event}
      presses={journey.presses.filter(press => press.eventId === event.id)}
      anchor={anchor} userName={userName} language={language} onTop={() => jumpTo("journey-overview")} />)}
    {!journey.events.length && <p className="text-sm text-gray-600">
      {language === "zh" ? "今天還沒有查看事件。" : "No moments have been revealed today."}
    </p>}
  </section>;
}
