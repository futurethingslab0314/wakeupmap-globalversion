import React from 'react';
import type {NotionRecord} from '../types';
import {getRecordCity,getRecordCountry,type UiLanguage,uiText} from '../i18n';
import {getJournalDateLabel} from '../journalTable';
import {getLocalDate} from '../reservationMap';
export default function JournalRecordRow({record,language,highlighted,onHover,onSelect}:{record:NotionRecord;language:UiLanguage;highlighted:boolean;onHover:()=>void;onSelect:()=>void}){
 const zh=language==='zh',pending=record.mapPointKind==='reservation'&&!record.linkedWakeRecordId;
 let date=getJournalDateLabel(record);
 if(record.wakeScheduledAt&&record.wakeTargetTimeZone){try{date=getLocalDate(record.wakeScheduledAt,record.wakeTargetTimeZone);}catch{}}
 const target=zh?record.wakeTargetCityZh||record.wakeTargetCity:record.wakeTargetCity;
 const targetCountry=zh?record.wakeTargetCountryZh||record.wakeTargetCountry:record.wakeTargetCountry;
 return <tr className={`transition-colors ${highlighted?'bg-black/5':'hover:bg-black/[0.02]'}`} onMouseEnter={onHover}>
  <td className="px-4 py-4 align-top tabular-nums text-gray-600">
   {date.replaceAll('-', '/')}
  </td>
  <td className="px-4 py-4 align-top">
   {target?<><div className="flex items-center gap-2 font-bold text-[#a95018]"><span className="h-2 w-2 shrink-0 rounded-full border border-current"/>{target}</div><div className="mt-1 text-[9px] text-gray-400">{targetCountry}</div></>:<span className="text-gray-400">—</span>}
  </td>
  <td className="px-4 py-4 align-top">
   {pending?<span className="text-gray-500">{zh?'待甦醒':'Awaiting awakening'}</span>:<><div className="flex items-center gap-2 font-bold text-gray-900"><span className="h-2 w-2 shrink-0 rounded-full bg-black"/>{getRecordCity(record,language)}</div><div className="mt-1 text-[9px] text-gray-400">{getRecordCountry(record,language)}</div></>}
  </td>
  <td className="px-4 py-4 align-top text-gray-500">
   <div dir="auto" className="max-w-[240px] whitespace-normal leading-relaxed">
    {pending || !record.greeting?.trim() || record.greeting.startsWith("AWAKE //") ? '—' : record.greeting}
   </div>
  </td>
  <td className="px-4 py-4 align-top"><button onClick={onSelect} className="min-h-10 whitespace-nowrap text-[9px] uppercase tracking-widest text-gray-500 transition-colors hover:text-black focus-visible:outline focus-visible:outline-2">{pending ? uiText[language].viewDetails : uiText[language].locationData}</button></td>
 </tr>;
}
