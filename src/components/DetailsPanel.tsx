import React from "react";
import { NotionRecord } from "../types";
import { getRecordCity, getRecordCountry, getRecordRecipe, getRecordStory, uiText, UiLanguage } from "../i18n";
import { motion, AnimatePresence } from "motion/react";
import { X, Coffee, Globe2, Layers, RefreshCw, ArrowRight } from "lucide-react";
import { getJournalDateLabel } from "../journalTable";
import { getBreakfastImageFrameClassName } from "../detailsPanelStyles";
import { isRecordPreparing } from "../recordSync";
import { getCityVisitCount, getCountryVisitStats } from "../mapSelection";
import { formatWakePressTime } from "../wakeAcknowledgement";
import ReservationDetails from "./ReservationDetails";
import WakeAcknowledgementDetails from "./WakeAcknowledgementDetails";

interface DetailsPanelProps {
  record: NotionRecord | null;
  startOnAwakening?: boolean;
  mobileRecap?: boolean;
  onOpenRecap?: (record: NotionRecord) => void;
  country: string | null;
  group: NotionRecord[] | null;
  records: NotionRecord[];
  language: UiLanguage;
  onClose: () => void;
  hasBreakfastRefreshReady?: boolean;
  onRefreshBreakfast?: () => void;
  awakeningContentError?: boolean;
  onRetryAwakeningContent?: () => void;
  onSelectRecord?: (record: NotionRecord) => void;
}

const DetailsPanel: React.FC<DetailsPanelProps> = ({
  record, startOnAwakening = false, mobileRecap = false, onOpenRecap,
  country,
  group,
  records,
  language,
  onClose,
  hasBreakfastRefreshReady = false,
  onRefreshBreakfast,
  awakeningContentError = false, onRetryAwakeningContent, onSelectRecord,
}) => {
  const [locationOpen,setLocationOpen] = React.useState(!startOnAwakening);
  const swipe = React.useRef<{x:number;y:number}>();
  React.useEffect(() => setLocationOpen(!startOnAwakening), [record?.id, startOnAwakening]);
  const canOpenRecap = Boolean(record && record.mapPointKind !== "reservation" && !group && onOpenRecap);
  const view = locationOpen ? 1 : 0;
  const changeView = (next: number) => {
    if (next === 2 && canOpenRecap && record) {
      setLocationOpen(true);
      onOpenRecap?.(record);
    } else if (next === 0 || next === 1) {
      setLocationOpen(next === 1);
    }
  };
  const text = uiText[language];
  const isBreakfastPreparing = isRecordPreparing(record, language);
  const cityVisitCount = React.useMemo(() => getCityVisitCount(records, record), [records, record]);
  const visitCountLabel = React.useMemo(() => {
    if (!record || cityVisitCount <= 0) {
      return null;
    }

    return language === "zh" ? `第${cityVisitCount}次造訪` : `Visit #${cityVisitCount}`;
  }, [cityVisitCount, language, record]);

  // Calculate continent stats if needed
  const countryStats = React.useMemo(() => getCountryVisitStats(records, country), [country, records]);

  if (!record && !country && !group) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ x: 100, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 100, opacity: 0 }}
        transition={{ type: "spring", damping: 30, stiffness: 150 }}
        className="fixed top-0 right-0 bottom-0 w-full lg:max-w-xl z-50 overflow-hidden flex flex-col pointer-events-none"
      >
        <div className="flex-1 flex flex-col pointer-events-auto p-6 pb-24 lg:p-12 lg:pb-12">
          {/* Header */}
          <div className="flex justify-between items-start mb-12">
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <div className="w-10 h-[1px] bg-black/20" />
                <span className="font-mono text-[10px] text-gray-400 uppercase tracking-[0.3em]">
                  {group
                      ? `${text.synchronizationPoint} // ${group.length}`
                      : record
                        ? `${text.locationData} // ${record.id.slice(0, 8)}`
                      : `${text.countryData} // ${country}`}
                </span>
              </div>
              <h2 className="text-5xl font-mono font-bold text-gray-900 leading-[0.9] tracking-tighter uppercase">
                {group
                  ? text.activeOperatorsToday
                  : record
                    ? getRecordCity(record, language)
                    : countryStats?.country}
              </h2>
              <div className="flex items-center gap-3 font-mono text-xs text-gray-500">
                {group ? (
                  <span className="uppercase tracking-widest">
                    {group.length > 0 ? getRecordCity(group[0], language) : ''}
                  </span>
                ) : record ? (
                  <>
                    <span className="uppercase tracking-widest">{getRecordCountry(record, language)}</span>
                    <span className="opacity-30">/</span>
                    <span className="tabular-nums">
                      {record.latitude.toFixed(4)}°N, {record.longitude.toFixed(4)}°E
                    </span>
                    {visitCountLabel ? (
                      <>
                        <span className="opacity-30">/</span>
                        <span className="uppercase tracking-widest">{visitCountLabel}</span>
                      </>
                    ) : null}
                  </>
                ) : (
                  <span className="uppercase tracking-widest">{countryStats?.country ?? country}</span>
                )}
              </div>
            </div>
            {canOpenRecap && !mobileRecap ? (
              <button type="button" onClick={() => changeView(2)} aria-keyshortcuts="ArrowRight"
                className="group flex min-h-12 min-w-12 shrink-0 flex-col items-center justify-center gap-1 p-2 text-gray-600 transition-colors hover:text-black focus-visible:outline-2">
                <ArrowRight aria-hidden="true" className="size-6 transition-transform motion-safe:group-hover:translate-x-1" />
                <span className="font-mono text-[10px] font-bold tracking-wide">Recap</span>
              </button>
            ) : !mobileRecap ? (
              <button type="button" onClick={onClose} aria-label={language === "zh" ? "關閉地點資料" : "Close location data"}
                className="group rounded-full p-2 transition-colors hover:bg-black/5">
                <X aria-hidden="true" className="size-6 text-gray-400 group-hover:text-black" />
              </button>
            ) : null}
          </div>

          {canOpenRecap && <nav className="mb-5 border-b border-black/10" aria-label={text.locationData}>
            <div className="flex items-center gap-3 text-xs sm:gap-4">
              {[text.awakeningLog, text.locationData].map((label,index)=>
                <button key={label} type="button" onClick={()=>changeView(index)} aria-pressed={view===index}
                  className={`min-h-11 text-left ${view===index?"border-b-2 border-accent-neon font-bold":"text-gray-500"}`}>{label}</button>)}
            </div>
            <p className="pb-2 text-right font-mono text-[10px] text-gray-500">
              {mobileRecap
                ? (language === "zh" ? "向左拖曳，或按下方 → 開啟 Recap" : "Drag left or press → below to open Recap")
                : (language === "zh" ? "按 → 開啟 Recap" : "Press → to open Recap")}
            </p>
          </nav>}
          {/* Content */}
          <div className="flex-1 relative overflow-hidden group/scroll">
            <div className="absolute inset-0 overflow-y-auto custom-scrollbar space-y-12 pr-6 pb-12"
              onTouchStart={event=>{const touch=event.touches[0]; swipe.current={x:touch.clientX,y:touch.clientY};}}
              onTouchEnd={event=>{const start=swipe.current; const touch=event.changedTouches[0]; swipe.current=undefined;
                if(mobileRecap || !canOpenRecap || !start || !touch)return;
                const x=touch.clientX-start.x, y=touch.clientY-start.y;
                if(x>65 && x>Math.abs(y)*1.7) changeView(2);}}>
              {canOpenRecap && record && view === 1 ? <section className="space-y-4">
                <h3 className="text-xl font-semibold">{getRecordCity(record,language)} · {getRecordCountry(record,language)}</h3>
                <p className="font-mono text-xs">{getJournalDateLabel(record)} · {record.latitude.toFixed(4)}, {record.longitude.toFixed(4)}</p>
                {record.wakeEventId && <WakeAcknowledgementDetails record={record} language={language} />}
              </section> :
              group ? (
                /* Personnel List View */
                <section className="space-y-6">
                  <div className="flex items-center gap-3">
                    <div className="w-2 h-2 bg-accent-neon rounded-full shadow-[0_0_10px_rgba(0,255,0,0.6)]" />
                    <h3 className="font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-gray-400">
                      {text.activeOperatorsToday}
                    </h3>
                  </div>
                  {group.length === 0 ? (
                    <p className="font-mono text-sm text-gray-400 uppercase tracking-widest">
                      {text.noOneToday}
                    </p>
                  ) : (
                    <div className="space-y-0">
                      {group.map((r, idx) => (
                        <button
                          key={r.id} type="button" onClick={() => onSelectRecord?.(r)}
                          className="flex w-full items-center gap-6 p-6 text-left border border-black/5 hover:border-accent-neon transition-colors"
                        >
                          <div className="font-mono text-xs text-gray-300 tabular-nums">
                            {String(idx + 1).padStart(2, '0')}
                          </div>
                          <div className="flex-1">
                            <div className="font-mono text-lg font-bold text-gray-900 uppercase tracking-widest">
                              {r.userName || 'Unknown'}
                            </div>
                            <div className="font-mono text-[10px] text-gray-400 uppercase tracking-widest mt-1">
                              {text.statusAwake} // {r.wakeEventId ? formatWakePressTime(r, language) : r.recordedAtDate ? new Date(r.recordedAtDate).toLocaleTimeString() : 'N/A'}
                            </div>
                            <div className="font-mono text-[10px] text-gray-300 uppercase tracking-widest mt-0.5">
                              {getRecordCity(r, language)}, {getRecordCountry(r, language)}
                            </div>
                          </div>
                          {/* Active Status Dot */}
                          <div className="w-2 h-2 bg-accent-neon rounded-full animate-pulse" />
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              ) : record?.mapPointKind === "reservation" ? (
                <ReservationDetails record={record} language={language} actualRecord={records.find(r => r.id === record.linkedWakeRecordId)} />
              ) : record ? (
                <>
                  {record.wakeEventId && awakeningContentError ? <div role="alert" className="space-y-3 border border-black/10 p-4 font-mono text-xs leading-relaxed text-gray-600">
                    <p>{language === "zh" ? "這個地方的介紹或早餐尚未完成，請重試。" : "The local introduction or breakfast could not finish. Please retry."}</p>
                    {onRetryAwakeningContent ? <button onClick={onRetryAwakeningContent} className="border border-black px-3 py-2 text-[10px] uppercase tracking-widest text-black hover:bg-black hover:text-white">{language === "zh" ? "重新準備內容" : "Retry local content"}</button> : null}
                  </div> : null}
                  {record.wakeEventId && record.greeting && !record.greeting.startsWith("AWAKE //") ? <p dir="auto" className="font-serif text-3xl leading-relaxed text-gray-900">{record.greeting}</p> : null}
                  {/* Story Section */}
                  <section className="space-y-6">
                    <div className="flex items-center gap-3">
                      <div className="w-2 h-2 bg-accent-neon rounded-full shadow-[0_0_10px_rgba(0,255,0,0.6)]" />
                      <h3 className="font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-gray-400">
                        08:00 · {getRecordCity(record, language)} · {getRecordCountry(record, language)}
                      </h3>
                    </div>
                    <div className="font-serif text-2xl text-gray-700 leading-relaxed italic">
                      "{getRecordStory(record, language) || text.awakeningFallback}"
                    </div>
                  </section>

                  {/* Image Section */}
                  <div className={getBreakfastImageFrameClassName()}>
                    {record.imageUrl ? (
                      <img
                        src={record.imageUrl}
                        alt="Location"
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-full h-full bg-gray-50 flex flex-col items-center justify-center gap-4 text-center px-8">
                        <Coffee className="w-12 h-12 text-gray-200" />
                        {isBreakfastPreparing ? (
                          <div className="flex flex-col items-center gap-3">
                            <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-gray-400">
                              {text.preparingBreakfast}
                            </p>
                            {hasBreakfastRefreshReady && onRefreshBreakfast ? (
                              <button
                                onClick={onRefreshBreakfast}
                                className="inline-flex items-center gap-2 border border-black px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-black transition-colors hover:bg-black hover:text-white"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                                {text.breakfastReady}
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    )}
                    <div className="absolute bottom-4 right-4 font-mono text-[9px] text-white bg-black/40 px-2 py-1 backdrop-blur-sm uppercase tracking-widest">
                      {text.visualReference}
                    </div>
                  </div>

                  {/* Recipe Section */}
                  <details className="space-y-6">
                    <summary className="cursor-pointer font-mono text-xs font-bold">{language === "zh" ? "食譜" : "Recipe"}</summary>
                    <div className="font-mono text-sm text-gray-600 leading-relaxed whitespace-pre-wrap border-l border-black/5 pl-6">
                      {getRecordRecipe(record, language) || text.preparingBreakfast}
                    </div>
                    {isBreakfastPreparing && hasBreakfastRefreshReady && onRefreshBreakfast ? (
                      <button
                        onClick={onRefreshBreakfast}
                        className="inline-flex items-center gap-2 border border-black px-4 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-black transition-colors hover:bg-black hover:text-white"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        {text.refreshBreakfast}
                      </button>
                    ) : null}
                  </details>
                  {record.wakeEventId ? <details className="border-t border-black/10 pt-6">
                    <summary className="cursor-pointer font-mono text-[11px] uppercase tracking-widest text-gray-500">{language === "zh" ? "醒來確認與預約比較" : "Awakening confirmation & reservation"}</summary>
                    <div className="pt-6"><WakeAcknowledgementDetails record={record} language={language} /></div>
                  </details> : null}
                </>
              ) : (
                <div className="space-y-16">
                  <div className="grid grid-cols-2 gap-8">
                    <div className="space-y-4">
                      <div className="flex items-center gap-3">
                        <Globe2 className="w-4 h-4 text-accent-neon" />
                        <h3 className="font-mono text-[10px] font-bold uppercase tracking-widest text-gray-400">
                          {text.citiesVisited}
                        </h3>
                      </div>
                      <div className="text-6xl font-mono font-bold text-gray-900 tabular-nums">
                        {String(countryStats?.totalCities ?? 0).padStart(2, '0')}
                      </div>
                    </div>
                    <div className="space-y-4">
                      <div className="flex items-center gap-3">
                        <Layers className="w-4 h-4 text-accent-neon" />
                        <h3 className="font-mono text-[10px] font-bold uppercase tracking-widest text-gray-400">
                          {text.totalVisits}
                        </h3>
                      </div>
                      <div className="text-6xl font-mono font-bold text-gray-900 tabular-nums">
                        {String(countryStats?.totalVisits ?? 0).padStart(2, '0')}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-6">
                    <div className="flex items-center gap-3">
                      <div className="w-2 h-2 bg-accent-neon rounded-full shadow-[0_0_10px_rgba(0,255,0,0.6)]" />
                      <h3 className="font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-gray-400">
                        {text.countrySummary}
                      </h3>
                    </div>
                    <p className="font-mono text-sm text-gray-500 leading-relaxed">
                      {text.countrySummaryText(
                        countryStats?.totalCities ?? 0,
                        countryStats?.country ?? country ?? "",
                        countryStats?.totalVisits ?? 0,
                      )}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="mt-12 pt-8 border-t border-black/5 flex justify-between items-center">
            <div className="font-mono text-[9px] text-gray-400 uppercase tracking-widest">
              {group
                ? `${text.activeOperatorsToday}: ${group.length}`
                : record
                  ? `${text.timestamp}: ${record.recordedAtDate || "N/A"}`
                  : `${text.region}: ${countryStats?.country ?? country}`}
            </div>
            <div className="font-mono text-[9px] text-gray-400 uppercase tracking-widest">
              {text.status}
            </div>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
};

export default DetailsPanel;
