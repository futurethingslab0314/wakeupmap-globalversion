import React, {useEffect, useRef, useState} from "react";
import type {Journey, JourneyEvent} from "../journey";
import type {UiLanguage} from "../i18n";
import {getJourneyMealImage} from "../services/journey";

function Meal({event,userName,language}:{key?: string;event:JourneyEvent;userName:string;language:UiLanguage}) {
  const [url,setUrl]=useState("");
  const [failed,setFailed]=useState(false);
  const [retry,setRetry]=useState(0);
  const meal=event.meal!;
  useEffect(()=>{
    let active=true;
    getJourneyMealImage(userName,event.id).then(image=>{if(active)setUrl(image);})
      .catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[event.id,userName,retry]);
  return <div className="space-y-2">
    {url ? <img className="max-h-60 w-full object-cover" src={url} alt={meal.name} /> :
      failed ? <button type="button" className="underline text-xs" onClick={()=>{setFailed(false);setRetry(value=>value+1);}}>
        {language==="zh"?"重試餐點圖":"Retry food image"}
      </button> : <p className="text-xs text-gray-500">{language==="zh"?"正在準備餐點圖…":"Preparing food image…"}</p>}
    <details className="border-y border-black/15 py-2">
      <summary className="cursor-pointer font-semibold">{language==="zh"?"食譜":"Recipe"} · {meal.name}</summary>
      <h4 className="mt-3 font-semibold">{language==="zh"?"材料":"Ingredients"}</h4>
      <ul className="list-disc pl-5">{meal.ingredients.map((item,index)=><li key={index}>{item}</li>)}</ul>
      <h4 className="mt-3 font-semibold">{language==="zh"?"步驟":"Steps"}</h4>
      <ol className="list-decimal pl-5">{meal.steps.map((item,index)=><li key={index}>{item}</li>)}</ol>
    </details>
  </div>;
}

export default function JourneyDetails({journey,userName,language}:{journey:Journey;userName:string;language:UiLanguage}) {
  const [chosen,setChosen]=useState<string>();
  const iframe=useRef<HTMLIFrameElement>(null);
  const event=journey.events.find(item=>item.id===chosen)||journey.events.at(-1);
  const notify=()=>{
    if (!journey.record) return;
    iframe.current?.contentWindow?.postMessage({type:"journey-map",
      anchor:[journey.record.latitude,journey.record.longitude],events:journey.events,eventId:event?.id},window.location.origin);
  };
  useEffect(notify,[journey,event?.id]);
  useEffect(()=>setChosen(undefined),[journey.events.at(-1)?.id]);
  if (!journey.record) return null;
  const presses=journey.presses.filter(press=>press.eventId===event?.id);
  const date=new Intl.DateTimeFormat(language==="zh"?"zh-TW":"en-GB",{dateStyle:"short",timeStyle:"medium"});
  return <section className="space-y-4" aria-label={language==="zh"?"偷看此刻":"What’s Happening Now"}>
    <iframe ref={iframe} onLoad={notify} src="/journey-map.html" title={language==="zh"?"城市路線":"City route"} className="aspect-[5/3] w-full border border-black/15" />
    {event ? <>
      <h3 className="text-xl font-semibold">{event.title}</h3>
      <p className="font-mono text-xs">{event.localTime} · {event.place}</p>
      <p className="leading-relaxed">{event.story}</p>
      <details className="text-xs text-gray-600">
        <summary className="cursor-pointer">{language==="zh"?"實際按下時間":"Actual press time"}</summary>
        {presses.map(press=><div key={press.id}>{date.format(new Date(press.pressedAt))}</div>)}
      </details>
      {event.meal && <Meal key={event.id} event={event} userName={userName} language={language} />}
      <ol className="divide-y divide-black/10">
        {[...journey.events].reverse().map(item=><li key={item.id}>
          <button className={`w-full py-2 text-left text-sm ${item.id===event.id?"font-bold":""}`} type="button" onClick={()=>setChosen(item.id)}>
            <time className="font-mono">{item.localTime}</time> · {item.place} · {item.title}
          </button>
        </li>)}
      </ol>
    </> : <p className="text-sm text-gray-600">{language==="zh"?"今天還沒有查看事件。":"No moments have been revealed today."}</p>}
  </section>;
}
