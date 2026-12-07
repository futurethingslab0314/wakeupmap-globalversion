import { readJourney, peekJourney } from "./services/journey";
import type { Journey, JourneyEvent } from "./journey";
import React, { useState, useEffect, useCallback, useRef } from "react";
import MapToolbar from "./components/MapToolbar";
import { ensureAwakeningContent } from "./services/awakeningContent";
import JourneyRecap, {recapScrollTransition} from "./components/JourneyRecap";
import JournalRecordRow from "./components/JournalRecordRow";
import { buildReservationMapState, getReservationJournalRows, filterReservationsForUser, getLocalDate, type WakeReservation, type WakeMapFilter as MapLayerFilter } from "./reservationMap";
import Map from "./components/Map";
import JourneyPostcard from "./components/JourneyPostcard";
import DetailsPanel from "./components/DetailsPanel";
import ParticleStorm from "./components/ParticleStorm";
import { NotionRecord } from "./types";
import { getIdentityPresenceState, getInitialIdentityState, normalizeIdentityName } from "./entryState";
import { getRecordCity, getRecordCountry, uiText, UiLanguage } from "./i18n";
import { getHeaderAnimationState, getLanguageToggleState, getMobileNavVisibility, getMobileView } from "./layoutState";
import {
  getMobileMainHeaderControlsClassName,
  getMobileMainHeaderIdentityRowClassName,
  getMobileMainHeaderTitleClassName,
} from "./mobileHeaderLayout";
import { getCompletedRecordFromSnapshot, isRecordPreparing } from "./recordSync";
import {
  filterRecordsForUser,
  getLatestRecord,
  getLocationDetailsRecord,
  getLatestRecordForUser,
  getLatestRecordsForDateByUser,
  getRecordsSortedByRecordedAt,
  isMainView,
  shouldRecenterOnMainView,
} from "./mapSelection";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { Coffee, Loader2, AlertCircle, RefreshCw, Sun, Clock, Database, X, Volume2, VolumeX, Users, Globe2, ChevronLeft, ChevronRight } from "lucide-react";
import { soundService } from "./services/soundService";

interface CurrentBaseState {
  latitude: number;
  longitude: number;
  label: string;
  updatedAt: string;
}

const CURRENT_BASE_STORAGE_KEY = "wakeupmap.current-base";

export default function App() {
  const bootIdentityState =
    typeof window !== "undefined"
      ? getInitialIdentityState(window.location.search)
      : { userName: "", isNameConfirmed: false, shouldShowEntryScreen: true };
  const [reservations, setReservations] = useState<WakeReservation[]>([]);
  const [reservationError, setReservationError] = useState(false);
  const latestReservationRequest = useRef(0);
  const [awakeningContentError, setAwakeningContentError] = useState(false);
  const [awakeningRetry, setAwakeningRetry] = useState(0);
  const lastAwakeningRetry = useRef(0);
  const [layerFilter, setLayerFilter] = useState<MapLayerFilter>("all");
  const [records, setRecords] = useState<NotionRecord[]>([]);
  const [selectedRecord, setSelectedRecord] = useState<NotionRecord | null>(null);
  const [awakeningDetailsId, setAwakeningDetailsId] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [journey, setJourney] = useState<Journey | null>(null);
  const [recapRecord, setRecapRecord] = useState<NotionRecord | null>(null);
  const reduceRecapMotion = useReducedMotion();
  const recapTrack = useRef<HTMLDivElement>(null);
  const [mobileOnRecap, setMobileOnRecap] = useState(false);
  const [postcardOpen, setPostcardOpen] = useState(false);
  const [journeyEntryId, setJourneyEntryId] = useState<string>();
  const [postcard, setPostcard] = useState<{ journey: Journey; event: JourneyEvent; record: NotionRecord; userName: string } | null>(null);
  const [journeyError, setJourneyError] = useState("");
  const [roundAction, setRoundAction] = useState<"wake" | "peek" | null>(null);
  const wakeUpLoading = roundAction !== null;
  const [error, setError] = useState<string | null>(null);
  const [showDatabase, setShowDatabase] = useState(false);
  const [showWakeupToday, setShowWakeupToday] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState<NotionRecord[] | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<string[]>([]);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [currentBase, setCurrentBase] = useState<CurrentBaseState | null>(null);
  const [currentBaseLoading, setCurrentBaseLoading] = useState(false);
  const [pendingBreakfastRecords, setPendingBreakfastRecords] = useState<NotionRecord[] | null>(null);
  const [readyBreakfastRecordId, setReadyBreakfastRecordId] = useState<string | null>(null);
  const [userName, setUserName] = useState(bootIdentityState.userName);
  const [isNameConfirmed, setIsNameConfirmed] = useState(bootIdentityState.isNameConfirmed);
  const [showEntryScreen, setShowEntryScreen] = useState(bootIdentityState.shouldShowEntryScreen);
  const [highlightedJournalIndex, setHighlightedJournalIndex] = useState(0);
  const [rotation, setRotation] = useState<[number, number, number]>([0, -20, 0]);
  const [language, setLanguage] = useState<UiLanguage>("en");
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false,
  );
  const text = uiText[language];
  const existingIdentityNames = React.useMemo(
    () => records.map((record) => record.userName ?? ""),
    [records],
  );
  const entryIdentityStatus = getIdentityPresenceState(userName, existingIdentityNames);
  const hasDetailPanelOpen = !!(selectedRecord || selectedCountry || selectedGroup);
  const mobileView = getMobileView({
    showDatabase,
    hasSelectedRecord: !!selectedRecord,
    hasSelectedContinent: !!selectedCountry,
    hasSelectedGroup: !!selectedGroup,
  });
  const mobileRecapRecord = isMobileViewport && mobileView === "detail" &&
    selectedRecord?.mapPointKind !== "reservation" && !selectedGroup ? selectedRecord : null;
  const mobileNavVisibility = getMobileNavVisibility(mobileView);
  const headerAnimationState = getHeaderAnimationState(isMobileViewport, mobileView);
  const languageToggleState = getLanguageToggleState(isMobileViewport, mobileView);
  const isMobileDetailView = isMobileViewport && mobileView === "detail";
  const isMobileMainView = isMobileViewport && mobileView === "main";
  const currentViewState = {
    showDatabase,
    selectedRecordId: selectedRecord?.id ?? null,
    selectedContinent: selectedCountry,
  };
  const previousViewStateRef = useRef(currentViewState);
  const visibleRecords = React.useMemo(() => {
    if (!isNameConfirmed) {
      return records;
    }

    return filterRecordsForUser(records, userName);
  }, [records, isNameConfirmed, userName]);
  const visibleReservations = React.useMemo(() => isNameConfirmed ? filterReservationsForUser(reservations, userName) : reservations, [reservations, isNameConfirmed, userName]);
  const personalReservationState = React.useMemo(() => buildReservationMapState(visibleRecords, visibleReservations, currentTime), [visibleRecords, visibleReservations, currentTime]);
  const reservationState = React.useMemo(() => showWakeupToday ? buildReservationMapState(records, reservations, currentTime) : personalReservationState, [showWakeupToday, records, reservations, currentTime, personalReservationState]);
  const selectableRecords = React.useMemo(() => [...(showWakeupToday ? records : visibleRecords), ...reservationState.targets], [showWakeupToday, records, visibleRecords, reservationState.targets]);
  const showIdentityEmptyState = isNameConfirmed && !loading && visibleRecords.length === 0 && personalReservationState.targets.length === 0 && !showWakeupToday;
  const hasReadyBreakfastRefresh = !!selectedRecord && readyBreakfastRecordId === selectedRecord.id;

  const locationRecords = React.useMemo(() => getRecordsSortedByRecordedAt(visibleRecords), [visibleRecords]);
  const sortedRecords = React.useMemo(() => {
    return getRecordsSortedByRecordedAt(getReservationJournalRows(visibleRecords, personalReservationState.targets));
  }, [visibleRecords, personalReservationState.targets]);

  useEffect(() => {
    setHighlightedJournalIndex(index => Number.isFinite(index) ? Math.min(index, Math.max(0, sortedRecords.length - 1)) : 0);
  }, [sortedRecords.length]);

  const todayRecords = React.useMemo(() => {
    const todayStr = currentTime.toISOString().slice(0, 10);
    const legacy = getLatestRecordsForDateByUser(records.filter(r => !r.wakeEventId), todayStr);
    const acknowledged = records.filter(record => {
      try { return Boolean(record.wakeEventId && record.wakeScheduledAt && record.wakeTargetTimeZone && getLocalDate(record.wakeScheduledAt, record.wakeTargetTimeZone) === getLocalDate(currentTime, record.wakeTargetTimeZone)); }
      catch { return false; }
    });
    return [...legacy, ...acknowledged];
  }, [records, currentTime]);

  const toggleWakeupToday = () => {
    soundService.playClick();
    const next = !showWakeupToday;
    setShowWakeupToday(next);
    setSelectedRecord(null);
    setSelectedGroup(null);
    setSelectedCountry(null);
    if (next) {
      setShowDatabase(false);
    }
  };

  const handleEnterIdentity = useCallback(
    (value: string) => {
      const normalizedName = normalizeIdentityName(value);
      if (!normalizedName) {
        return;
      }

      const latestRecordForUser = getLatestRecordForUser(records, normalizedName);
      setUserName(normalizedName);
      setIsNameConfirmed(true);
      setShowEntryScreen(false);
      setSelectedRecord(null);
      setSelectedCountry(null);
      setSelectedGroup(null);
      setShowDatabase(false);
      setShowWakeupToday(false);
      setError(null);

      if (latestRecordForUser) {
        setRotation([-latestRecordForUser.longitude, -latestRecordForUser.latitude, 0]);
        setHighlightedIds([latestRecordForUser.id]);
      } else {
        setHighlightedIds([]);
        setRotation([0, -20, 0]);
      }

      soundService.playSuccess();
    },
    [records],
  );

  useEffect(() => {
    if (!selectedRecord) return;
    const latest = selectableRecords.find((record) => record.id === selectedRecord.id);
    if (latest && latest !== selectedRecord) {
      setSelectedRecord(latest);
    }
    if (!latest && selectedRecord.id !== journey?.record?.id) {
      setSelectedRecord(null);
    }
  }, [selectableRecords, selectedRecord, journey?.record?.id]);

  useEffect(() => {
    const previousViewState = previousViewStateRef.current;
    previousViewStateRef.current = currentViewState;

    if (postcard || !shouldRecenterOnMainView(previousViewState, currentViewState)) {
      return;
    }

    const latestRecord = getLatestRecord(visibleRecords);
    if (!latestRecord) {
      return;
    }

    setRotation([-latestRecord.longitude, -latestRecord.latitude, 0]);
  }, [currentViewState, visibleRecords, postcard]);

  const fetchReservations = useCallback(async () => {
    const requestId = ++latestReservationRequest.current;
    try {
      const response = await fetch("/api/wakeuphere?view=map", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload?.reservations)) throw new Error("Reservation fetch failed");
      if (requestId !== latestReservationRequest.current) return;
      setReservations(payload.reservations);
      setReservationError(false);
    } catch {
      // Preserve the last successful snapshot; never turn a failed read into cancellations.
      if (requestId === latestReservationRequest.current) setReservationError(true);
    }
  }, []);

  const loadRecordsSnapshot = useCallback(async (): Promise<NotionRecord[]> => {
    const response = await fetch("/api/notion-data", {
      cache: "no-store",
      headers: {
        "Cache-Control": "no-store",
      },
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.error ?? "Failed to fetch data");
    }

    return response.json();
  }, []);

  const fetchData = useCallback(async (options?: { showLoading?: boolean }) => {
    const showLoading = options?.showLoading ?? true;

    if (showLoading) {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await loadRecordsSnapshot();
      setRecords(data);
      return data;
    } catch (err: any) {
      setError(err.message);
      throw err;
    } finally {
      if (showLoading) {
        setLoading(false);
      }
    }
  }, [loadRecordsSnapshot]);

  useEffect(() => {
    if (!selectedRecord?.wakeEventId || selectedRecord.mapPointKind === "reservation" || !isRecordPreparing(selectedRecord, language)) {
      setAwakeningContentError(false);
      return;
    }
    let active = true;
    setAwakeningContentError(false);
    // WakeUpHere starts the immediate job. Allow both bounded API stages to
    // finish before map-side recovery; an explicit retry still starts now.
    const manualRetry = awakeningRetry !== lastAwakeningRetry.current;
    lastAwakeningRetry.current = awakeningRetry;
    const timer = window.setTimeout(() => {
      void ensureAwakeningContent(selectedRecord.id, {
        onTextReady: () => fetchData({ showLoading: false }),
      }).then(() => fetchData({ showLoading: false })).catch(error => {
        console.error("Awakening content generation failed:", error);
        if (active) setAwakeningContentError(true);
      });
    }, manualRetry ? 0 : 180000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [selectedRecord?.id, selectedRecord?.wakeEventId, selectedRecord?.mapPointKind, selectedRecord?.imageUrl, selectedRecord?.recipe, selectedRecord?.recipe_zh, language, awakeningRetry, fetchData]);

  const checkBreakfastReadiness = useCallback(async (targetRecord?: NotionRecord | null) => {
    const recordToCheck = targetRecord ?? selectedRecord;
    if (!recordToCheck || !isRecordPreparing(recordToCheck, language)) {
      return null;
    }

    try {
      const nextRecords = await loadRecordsSnapshot();
      const completedRecord = getCompletedRecordFromSnapshot(recordToCheck, nextRecords, language);
      if (!completedRecord) {
        return null;
      }

      if (recordToCheck.wakeEventId) {
        // The Pi can finish this job while the map is already open.
        setRecords(nextRecords);
      } else {
        setPendingBreakfastRecords(nextRecords);
        setReadyBreakfastRecordId(completedRecord.id);
      }
      return completedRecord;
    } catch (err) {
      console.error("Breakfast readiness check failed:", err);
      return null;
    }
  }, [language, loadRecordsSnapshot, selectedRecord]);

  const refreshReadyBreakfast = useCallback(async () => {
    if (!selectedRecord) {
      return;
    }

    if (pendingBreakfastRecords && readyBreakfastRecordId === selectedRecord.id) {
      setRecords(pendingBreakfastRecords);
      const nextSelectedRecord = pendingBreakfastRecords.find((record) => record.id === selectedRecord.id) ?? null;
      if (nextSelectedRecord) {
        setSelectedRecord(nextSelectedRecord);
      }
      setPendingBreakfastRecords(null);
      setReadyBreakfastRecordId(null);
      return;
    }

    try {
      const nextRecords = await fetchData({ showLoading: false });
      const nextSelectedRecord = nextRecords?.find((record) => record.id === selectedRecord.id) ?? null;
      if (nextSelectedRecord) {
        setSelectedRecord(nextSelectedRecord);
      }
    } catch {
      // fetchData already reports the error state
    }
  }, [fetchData, pendingBreakfastRecords, readyBreakfastRecordId, selectedRecord]);

  const locateCurrentBase = useCallback(() => {
    if (typeof window === "undefined" || typeof navigator === "undefined") {
      return;
    }

    if (!navigator.geolocation) {
      setError(text.currentBaseUnsupported);
      return;
    }

    setCurrentBaseLoading(true);
    setError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const nextBase = {
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
          label: `${position.coords.latitude.toFixed(4)}, ${position.coords.longitude.toFixed(4)}`,
          updatedAt: new Date().toISOString(),
        };

        setCurrentBase(nextBase);
        window.localStorage.setItem(CURRENT_BASE_STORAGE_KEY, JSON.stringify(nextBase));
        setCurrentBaseLoading(false);
      },
      (geoError) => {
        setCurrentBaseLoading(false);
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setError(text.currentBaseDenied);
          return;
        }

        setError(geoError.message || text.connectionError);
      },
      {
        enableHighAccuracy: false,
        maximumAge: 1000 * 60 * 30,
        timeout: 10000,
      },
    );
  }, [text.connectionError, text.currentBaseDenied, text.currentBaseUnsupported]);

  useEffect(() => {
    let active = true;
    setJourney(null);
    const refresh = () => {
      if (!isNameConfirmed || !userName.trim() || document.hidden) return;
      void readJourney(userName.trim(), true).then(data => {
        if (active) setJourney(current => current && current.record?.id === data.record?.id
          && current.events.length > data.events.length ? current : data);
      }).catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [userName, isNameConfirmed]);

  const handleRoundAction = async (action: "wake" | "peek") => {
    if (postcard || wakeUpLoading) return;
    const pressedAt = new Date().toISOString();
    const trimmedUserName = userName.trim();
    if (!trimmedUserName) {
      setError("Please enter your name before using Wake Up Now.");
      return;
    }

    setRoundAction(action);
    setError(null);
    setJourneyError("");

    try {
      const known = await readJourney(trimmedUserName, action === "peek");
      if (action === "peek") {
        if (!known.record) {
          setJourneyError(language === "zh" ? "先按「甦醒」開啟旅程。" : "Wake up first to start a journey.");
          return;
        }
        try {
          const next = await peekJourney(trimmedUserName, pressedAt, known.record.id);
          if (!next.record || !next.event?.story?.trim()) throw Error("Missing journey story");
          setJourney(next);
          setSelectedRecord(null);
          setSelectedCountry(null);
          setSelectedGroup(null);
          setShowDatabase(false);
          setJourneyEntryId(undefined);
          setPostcardOpen(false);
          setPostcard({journey: next, event: next.event, record: next.record, userName: trimmedUserName});
        } catch {
          setJourneyError(language === "zh"
            ? "暫時無法載入新故事，請再試一次。"
            : "Couldn’t load the new story. Please try again.");
        }
        return;
      }
      if (known.record) {
        setJourney(known);
        setSelectedCountry(null);
        setSelectedGroup(null);
        setShowDatabase(false);
        setAwakeningDetailsId(known.record.id);
        setSelectedRecord(known.record);
        return;
      }
      const wakeInput = {
        language,
        userName: trimmedUserName,
        clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        clientIsoTime: new Date().toISOString(),
        ...(currentBase ? {
          currentBaseLatitude: currentBase.latitude,
          currentBaseLongitude: currentBase.longitude,
        } : {}),
      };
      const postWake = (url: string, body: object) => fetch(url, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const confirmRound = () => postWake("/api/wakeuphere", { ...wakeInput, action: "wake-map-daily" });
      let sharedResponse = await confirmRound();
      for (let attempt = 0; sharedResponse.status === 202 && attempt < 20; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 700));
        sharedResponse = await confirmRound();
      }
      const shared = await sharedResponse.json() as {
        ok?: boolean; error?: string; hasReservation?: boolean; wakeRecordId?: string; record?: NotionRecord;
      };
      if (!sharedResponse.ok || !shared.ok) throw Error(shared.error || text.connectionError);
      const { record, wakeRecordId } = shared;
      if (!record || !wakeRecordId) throw Error("Awakening is still synchronizing. Please try again.");
      setAwakeningDetailsId(record.id);
      setSelectedRecord(record);
      setJourney({record, events: [], presses: []});
      setRecords(current => [record, ...current.filter(item => item.id !== record.id)]);
      setPendingBreakfastRecords(null);
      setReadyBreakfastRecordId(null);
      void ensureAwakeningContent(wakeRecordId, { onTextReady: () => fetchData({ showLoading: false }) })
        .then(() => fetchData({ showLoading: false }))
        .catch(error => console.error("Awakening content generation failed:", error));
      soundService.playSuccess();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRoundAction(null);
    }
  };

  const renderRoundButtons = (mobile: boolean) => (["wake", "peek"] as const).map(action => (
    <motion.button
      key={action}
      type="button"
      whileTap={{ scale: 0.97 }}
      onMouseEnter={mobile ? undefined : () => soundService.playHover()}
      onClick={() => void handleRoundAction(action)}
      disabled={wakeUpLoading || !!postcard}
      aria-busy={roundAction === action}
      className={`flex min-w-0 items-center justify-center gap-1.5 font-mono font-bold text-black transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] disabled:cursor-wait disabled:opacity-65 ${mobile ? "px-1.5 text-[11px]" : "px-4 py-4 text-[12px]"} ${action === "peek" ? "border-l border-black bg-white hover:bg-neutral-100" : "bg-accent-neon hover:bg-[#00e600]"}`}
    >
      {roundAction === action ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> :
        action === "wake" ? <Sun className="h-4 w-4 shrink-0" /> : null}
      <span>{language === "zh" ? (action === "wake" ? "甦醒" : "偷看") : (action === "wake" ? "Wake Up" : "Peek")}</span>
    </motion.button>
  ));

  const findMorningLocations = useCallback(() => {
    soundService.playClick();
    const now = new Date();
    const utcHour = now.getUTCHours() + now.getUTCMinutes() / 60;
    
    // Target: Local time = 8:00 AM
    // LocalTime = UTCTime + Offset
    // 8 = utcHour + Offset => Offset = 8 - utcHour
    let targetOffset = 8 - utcHour;
    
    // Normalize offset to [-12, 14]
    if (targetOffset > 14) targetOffset -= 24;
    if (targetOffset < -12) targetOffset += 24;

    // Find records with offset within 0.5 hours of target
    const matches = visibleRecords.filter(r => Math.abs(r.utcOffset - targetOffset) <= 0.5);
    setHighlightedIds(matches.map(m => m.id));
    
    // We no longer auto-select the record to keep the details panel closed initially
    // if (matches.length > 0) {
    //   setSelectedRecord(matches[0]);
    // }
  }, [visibleRecords]);

  useEffect(() => {
    const refresh = () => { setCurrentTime(new Date()); void fetchData({ showLoading: false }).catch(() => {}); void fetchReservations(); };
    void fetchData().catch(() => {});
    void fetchReservations();
    const timer = setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [fetchData, fetchReservations]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const cachedValue = window.localStorage.getItem(CURRENT_BASE_STORAGE_KEY);
    if (!cachedValue) {
      return;
    }

    try {
      const parsed = JSON.parse(cachedValue) as Partial<CurrentBaseState>;
      if (
        typeof parsed.latitude === "number" &&
        typeof parsed.longitude === "number" &&
        typeof parsed.label === "string" &&
        typeof parsed.updatedAt === "string"
      ) {
        setCurrentBase({
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          label: parsed.label,
          updatedAt: parsed.updatedAt,
        });
      }
    } catch {
      window.localStorage.removeItem(CURRENT_BASE_STORAGE_KEY);
    }
  }, []);

  useEffect(() => {
    if (!selectedRecord || !isRecordPreparing(selectedRecord, language)) {
      setPendingBreakfastRecords(null);
      setReadyBreakfastRecordId(null);
      return;
    }

    const timeoutIds = [10000, 25000].map((delay) =>
      window.setTimeout(() => {
        void checkBreakfastReadiness(selectedRecord);
      }, delay),
    );

    return () => {
      timeoutIds.forEach((timeoutId) => window.clearTimeout(timeoutId));
    };
  }, [checkBreakfastReadiness, language, selectedRecord]);

  useEffect(() => {
    const handleVisibilityRefresh = () => {
      if (document.visibilityState === "visible" && selectedRecord && isRecordPreparing(selectedRecord, language)) {
        void checkBreakfastReadiness(selectedRecord);
      }
    };

    const handlePageShow = () => {
      if (selectedRecord && isRecordPreparing(selectedRecord, language)) {
        void checkBreakfastReadiness(selectedRecord);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityRefresh);
    window.addEventListener("pageshow", handlePageShow);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityRefresh);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [checkBreakfastReadiness, language, selectedRecord]);

  // Automatically find morning locations once records are loaded
  useEffect(() => {
    if (visibleRecords.length > 0) {
      findMorningLocations();
    } else {
      setHighlightedIds([]);
    }
  }, [visibleRecords, findMorningLocations]);

  useEffect(() => {
    soundService.setEnabled(soundEnabled);
  }, [soundEnabled]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const url = new URL(window.location.href);

    if (isNameConfirmed && !showEntryScreen && userName) {
      url.searchParams.set("userName", userName);
    } else {
      url.searchParams.delete("userName");
    }

    window.history.replaceState({}, "", url);
  }, [isNameConfirmed, showEntryScreen, userName]);

  useEffect(() => {
    const handleResize = () => {
      setIsMobileViewport(window.innerWidth < 1024);
    };

    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const openLocationDetails = useCallback((selection: NotionRecord) => {
    const record = getLocationDetailsRecord(selection, records);
    if (!record) return;
    soundService.playClick();
    setAwakeningDetailsId(undefined);
    setSelectedRecord(record);
    setSelectedCountry(null);
    setSelectedGroup(null);
    setShowDatabase(false);
  }, [records]);

  const openRecap = useCallback((record: NotionRecord) => {
    soundService.playClick();
    setAwakeningDetailsId(undefined);
    setJourneyEntryId(undefined);
    setRecapRecord(record);
  }, []);

  const scrollMobileRecap = useCallback((open: boolean) => {
    const track = recapTrack.current;
    track?.scrollTo({left: open ? track.clientWidth : 0, behavior: reduceRecapMotion ? "instant" : "smooth"});
  }, [reduceRecapMotion]);

  useEffect(() => {
    if (mobileRecapRecord && recapRecord?.id === mobileRecapRecord.id) {
      scrollMobileRecap(true);
      setRecapRecord(null);
    }
  }, [mobileRecapRecord?.id, recapRecord?.id, scrollMobileRecap]);

  useEffect(() => {
    if (!mobileRecapRecord) setMobileOnRecap(false);
  }, [mobileRecapRecord?.id]);

  // Keyboard Navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (loading || error || showEntryScreen || recapRecord || mobileOnRecap ||
          (e.target instanceof Element && e.target.closest("dialog[open]"))) return;
      if (e.key === "ArrowRight" && selectedRecord && !selectedGroup && !showDatabase &&
          selectedRecord.mapPointKind !== "reservation" &&
          !(e.target instanceof Element && e.target.closest("input, select, textarea, [contenteditable]"))) {
        e.preventDefault();
        openRecap(selectedRecord);
        return;
      }
      if (e.target instanceof Element && e.target.closest("button, input, select, textarea, a, [contenteditable]")) return;

      if (e.key === "ArrowDown") {
        if (showDatabase) {
          if (!sortedRecords.length) return;
          // Highlight next in journal
          setHighlightedJournalIndex(prev => (prev + 1) % sortedRecords.length);
          soundService.playHover();
          return;
        }
        // Older (Next in sorted list)
        if (locationRecords.length === 0) return;
        const currentIndex = selectedRecord ? locationRecords.findIndex(r => r.id === selectedRecord.id) : -1;
        const nextIndex = (currentIndex + 1) % locationRecords.length;
        openLocationDetails(locationRecords[nextIndex]);
      } else if (e.key === "ArrowUp") {
        if (showDatabase) {
          if (!sortedRecords.length) return;
          // Highlight prev in journal
          setHighlightedJournalIndex(prev => (prev - 1 + sortedRecords.length) % sortedRecords.length);
          soundService.playHover();
          return;
        }
        // Newer (Previous in sorted list)
        if (locationRecords.length === 0) return;
        const currentIndex = selectedRecord ? locationRecords.findIndex(r => r.id === selectedRecord.id) : locationRecords.length;
        const prevIndex = (currentIndex - 1 + locationRecords.length) % locationRecords.length;
        openLocationDetails(locationRecords[prevIndex]);
      } else if (e.key === "Enter") {
        if (showDatabase && sortedRecords.length > 0) {
          const record = sortedRecords[highlightedJournalIndex];
          if (record) openLocationDetails(record);
        }
      } else if (e.key === "ArrowLeft") {
        // Move towards Review Journal (Left side)
        if (selectedRecord || selectedCountry) {
          // If on Details (Right), return to Main (Center)
          setSelectedRecord(null);
          setSelectedCountry(null);
        } else if (!showDatabase) {
          // If on Main (Center), go to Journal (Left)
          setShowDatabase(true);
        }
        soundService.playClick();
      } else if (e.key === "ArrowRight") {
        // Move towards Details Panel (Right side)
        if (showDatabase) {
          // If on Journal (Left), return to Main (Center)
          setShowDatabase(false);
        } else if (!selectedRecord && !selectedCountry) {
          // If on Main (Center), go to Details (Right)
          if (sortedRecords.length > 0) {
            openLocationDetails(getLatestRecord(visibleRecords) ?? sortedRecords[0]);
          }
        }
        soundService.playClick();
      } else if (e.key === "Escape") {
        setSelectedRecord(null);
        setSelectedCountry(null);
        setShowDatabase(false);
        soundService.playClick();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loading, error, showDatabase, sortedRecords, selectedRecord, selectedCountry, showEntryScreen, recapRecord, highlightedJournalIndex, openLocationDetails, visibleRecords, locationRecords, selectedGroup, openRecap, mobileOnRecap]);

  if (showEntryScreen) {
    return (
      <div className="relative w-screen h-[100dvh] overflow-hidden font-sans select-none bg-white">
        <ParticleStorm isShifted={false} showDatabase={false} rotation={rotation} />
        <motion.div
          className="absolute inset-[-20%] pointer-events-none opacity-[0.02]"
          style={{ backgroundImage: "radial-gradient(#000 1px, transparent 1px)", backgroundSize: "30px 30px" }}
          animate={{ x: 0, y: 0 }}
        />

        <div className="absolute top-6 right-6 lg:top-10 lg:right-10 z-10 pointer-events-auto">
          <div className="flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.2em] text-gray-400">
            <Globe2 className="w-3.5 h-3.5" />
            <div className="flex border border-black/10">
              <button
                onClick={() => setLanguage("en")}
                className={`px-3 py-1 transition-colors ${language === "en" ? "bg-black text-white" : "text-gray-500 hover:text-black"}`}
              >
                {text.english}
              </button>
              <button
                onClick={() => setLanguage("zh")}
                className={`px-3 py-1 transition-colors ${language === "zh" ? "bg-black text-white" : "text-gray-500 hover:text-black"}`}
              >
                {text.chinese}
              </button>
            </div>
          </div>
        </div>

        <div className="relative z-20 flex min-h-full items-center justify-center px-6">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-2xl border border-black/10 bg-white/85 p-8 backdrop-blur-sm lg:p-12"
          >
            <div className="mb-6 flex items-center gap-3">
              <div className="h-2 w-2 rounded-full bg-accent-neon" />
              <span className="font-mono text-[10px] uppercase tracking-[0.35em] text-gray-400">
                {text.operatorIdentity}
              </span>
            </div>

            <div className="space-y-5">
              <h1 className="text-5xl font-sans font-bold uppercase leading-none tracking-tight text-black lg:text-7xl">
                {text.entryTitle}
              </h1>
              <p className="max-w-xl font-mono text-[11px] uppercase tracking-[0.22em] text-gray-400">
                {text.entryIdentityHint}
              </p>
            </div>

            <div className="mt-12 space-y-5">
              <input
                type="text"
                placeholder={text.enterName}
                value={userName}
                onChange={(e) => setUserName(normalizeIdentityName(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    handleEnterIdentity(userName);
                  }
                }}
                className="w-full border-b border-black/15 bg-transparent pb-4 font-mono text-2xl font-bold uppercase tracking-[0.18em] text-black outline-none transition-colors placeholder:text-gray-200 focus:border-accent-neon"
              />

	              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
	                <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-gray-400">
	                  {loading
	                    ? text.entryIdentityStatusLoading
	                    : entryIdentityStatus === "existing"
	                      ? text.entryIdentityStatusExisting
	                      : text.entryIdentityStatusNew}
	                </p>
	                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => handleEnterIdentity(userName)}
                  disabled={!normalizeIdentityName(userName)}
                  className={`inline-flex items-center justify-center gap-3 border px-6 py-3 font-mono text-[11px] font-bold uppercase tracking-[0.2em] transition-all ${
                    normalizeIdentityName(userName)
                      ? "bg-black text-white border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,0.25)]"
                      : "bg-white text-gray-300 border-black/10"
                  }`}
                >
	                  <Globe2 className="h-4 w-4" />
	                  {text.enterGlobe}
	                </motion.button>
	              </div>
	              <div className="flex flex-col gap-3 border border-black/10 bg-black/[0.02] p-4">
	                <div className="flex items-center justify-between gap-4">
	                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-gray-400">
	                    {currentBase ? `${text.currentBaseReady} // ${currentBase.label}` : text.currentBaseMissing}
	                  </p>
	                  <motion.button
	                    whileHover={{ scale: 1.02 }}
	                    whileTap={{ scale: 0.98 }}
	                    onClick={locateCurrentBase}
	                    disabled={currentBaseLoading}
	                    className="inline-flex items-center gap-2 border border-black px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-black transition-colors disabled:border-black/10 disabled:text-gray-300"
	                  >
	                    {currentBaseLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
	                    {text.locateCurrentBase}
	                  </motion.button>
	                </div>
	                {currentBaseLoading ? (
	                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-gray-400">
	                    {text.currentBaseLocating}
	                  </p>
	                ) : null}
	              </div>
	            </div>

            {error ? (
              <div className="mt-8 border border-red-200 bg-red-50/70 p-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-red-500">{error}</p>
              </div>
            ) : null}
          </motion.div>
        </div>
      </div>
    );
  }

  const renderMapToolbar = (showFilter = true) => <div className="relative max-w-full">
    <MapToolbar language={language} onLanguageChange={setLanguage} value={layerFilter}
      onFilterChange={value => { setLayerFilter(value); setSelectedRecord(null); setSelectedCountry(null); setSelectedGroup(null); soundService.playClick(); }}
      pendingCount={reservationState.targets.length} actualCount={showWakeupToday ? todayRecords.length : visibleRecords.length} showFilter={showFilter} />
    {showFilter && reservationError ? <p role="status" className="absolute right-0 top-full mt-2 max-w-[360px] bg-white/95 px-2 py-1 font-mono text-[10px] leading-relaxed text-[#a95018]">{language === "zh" ? "預約資料暫時無法更新，保留上次資料並自動重試。" : "Reservations could not refresh. Keeping the last snapshot and retrying."}</p> : null}
  </div>;

  return (
    <div className="recap-scroll-surface relative w-screen h-[100dvh] overflow-hidden font-sans select-none">
      <div ref={recapTrack} onScroll={event => {
        const track = event.currentTarget;
        setMobileOnRecap(Boolean(mobileRecapRecord && track.scrollLeft >= track.clientWidth / 2));
      }} className={`absolute inset-0 ${mobileRecapRecord ? "mobile-recap-track" : ""}`}>
      <motion.div data-location-page initial={false}
        animate={{x: !isMobileViewport && recapRecord && !reduceRecapMotion ? "-100%" : "0%"}}
        transition={reduceRecapMotion ? {duration: 0} : recapScrollTransition}
        aria-hidden={mobileOnRecap || undefined}
        {...(mobileOnRecap ? {inert: ""} : {})}
        className={`bg-white ${mobileRecapRecord ? "mobile-location-page" : "absolute inset-0"}`}>
      {/* Background Storm (Radial Emission & Grid Core) */}
      <ParticleStorm 
        isShifted={hasDetailPanelOpen} 
        showDatabase={showDatabase}
        rotation={rotation}
      />

      {/* Background Grid */}
      <motion.div 
        className="absolute inset-[-20%] pointer-events-none opacity-[0.015]" 
        style={{ backgroundImage: "radial-gradient(#000 1px, transparent 1px)", backgroundSize: "30px 30px" }}
        animate={{
          x: (rotation[0] * 0.05) + (
            isMobileDetailView
              ? -window.innerWidth
              : hasDetailPanelOpen 
              ? -window.innerWidth * 0.25 
              : (showDatabase ? window.innerWidth : 0)
          ),
          y: rotation[1] * 0.05
        }}
        transition={{ type: "spring", damping: 40, stiffness: 100 }}
      />

      {/* Background Map */}
      <motion.div 
        className={isMobileMainView ? "absolute inset-x-0 mobile-main-map-frame" : "absolute inset-0"}
        animate={{ 
          x: isMobileDetailView ? "-100%" : (hasDetailPanelOpen ? "-25%" : (showDatabase ? "100%" : "0%")),
          opacity: (showDatabase || isMobileDetailView) ? 0 : 1
        }}
        transition={{ type: "spring", damping: 30, stiffness: 150 }}
      >
        <Map
          records={visibleRecords}
          reservationTargets={reservationState.targets}
          comparisonPairs={reservationState.pairs}
          layerFilter={layerFilter}
          language={language}
          rotation={rotation}
          onRotationChange={setRotation}
          mobileJourneyFlight={isMobileViewport}
          journeyDestination={postcard ? {id: postcard.event.id, point: postcard.event.point,
            onOpen: () => setPostcardOpen(true)} : undefined}
          preserveJourneyView={!!recapRecord && !!journeyEntryId}
          onSelectRecord={openLocationDetails}
          onSelectCountry={(country) => {
            setSelectedCountry(country);
            setSelectedRecord(null);
          }}
          selectedId={selectedRecord?.id}
          highlightedIds={highlightedIds}
          isWakeupMode={showWakeupToday}
          todayRecords={todayRecords}
          onSelectGroup={(group) => {
            soundService.playClick();
            if (group.length === 1) openLocationDetails(group[0]);
            else setSelectedGroup(group);
          }}
        />
      </motion.div>

      {selectedRecord && <div aria-hidden="true" className="location-scroll-edge pointer-events-none absolute inset-y-0 right-0 w-1/3" />}

      {/* Top Left: Header & Menu */}
      <motion.div 
        className="absolute top-6 left-6 z-50 hidden flex-col gap-8 pointer-events-none lg:top-10 lg:left-10 lg:flex lg:gap-10"
        animate={headerAnimationState}
        transition={{ type: "spring", damping: 30, stiffness: 150 }}
      >
        <motion.div
          initial={{ x: -20, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          className="flex flex-col gap-4 lg:gap-6"
        >
          {/* User Name Input */}
          <div className="pointer-events-auto group">
              <div className="flex items-center gap-2 mb-1">
              <div className="w-1 h-1 bg-accent-neon rounded-full" />
              <span className="font-mono text-[9px] text-gray-400 uppercase tracking-widest">{text.operatorIdentity}</span>
            </div>
            {isNameConfirmed ? (
              <div className="flex items-center gap-4">
                <span className="font-mono text-xs text-accent-neon font-bold uppercase tracking-widest">
                  {userName}
                </span>
                <button 
                  onClick={() => {
                    setIsNameConfirmed(false);
                    setShowEntryScreen(true);
                    setShowWakeupToday(false);
                    setShowDatabase(false);
                    setSelectedRecord(null);
                    setSelectedCountry(null);
                    setSelectedGroup(null);
                    setHighlightedIds([]);
                  }}
                  className="font-mono text-[9px] text-gray-400 hover:text-black border border-black/10 px-2 py-0.5 transition-colors uppercase"
                >
                  {text.edit}
                </button>
              </div>
            ) : null}
          </div>

          <div className="pt-1">
            <h1 className="text-2xl lg:text-3xl font-sans font-bold text-black leading-none tracking-tight uppercase">
              {text.entryTitle}
            </h1>
            <div className="mt-2">
              <p className="text-[9px] font-mono font-bold uppercase tracking-[0.3em] text-black/70">
                {visibleRecords.length} {text.locationsDiscovered}
              </p>
            </div>
          </div>
        </motion.div>

        {/* Map Mode Toggle Buttons */}
        <div className="flex gap-2 pointer-events-auto">
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => {
              soundService.playClick();
              if (showWakeupToday) {
                setShowWakeupToday(false);
                setSelectedGroup(null);
              }
            }}
            className={`flex items-center gap-2 border px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.15em] transition-all ${
              !showWakeupToday
                ? "bg-black text-white border-black shadow-[3px_3px_0px_0px_rgba(0,0,0,0.3)]"
                : "bg-white text-gray-500 border-black/10 hover:border-black/30"
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            {text.myWakeupMap}
          </motion.button>
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={toggleWakeupToday}
            className={`flex items-center gap-2 border px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.15em] transition-all ${
              showWakeupToday
                ? "bg-black text-white border-black shadow-[3px_3px_0px_0px_rgba(0,0,0,0.3)]"
                : "bg-white text-gray-500 border-black/10 hover:border-black/30"
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            {text.whoWokeUpToday}
            {showWakeupToday && (
              <span className="text-[8px] tabular-nums opacity-70">[{todayRecords.length}]</span>
            )}
          </motion.button>
        </div>

        {/* Action Menu - Desktop only */}
        <div className="hidden lg:flex flex-col gap-6 pointer-events-auto pl-2">
          <div className="grid grid-cols-2 border border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
            {renderRoundButtons(false)}
          </div>

	          <div className="flex flex-col gap-4 mt-4">
	            <motion.button
	              whileHover={{ x: 5 }}
	              onMouseEnter={() => soundService.playHover()}
	              onClick={locateCurrentBase}
	              disabled={currentBaseLoading}
	              className="flex items-center gap-4 font-mono text-[11px] uppercase tracking-[0.2em] text-gray-400 hover:text-black transition-colors group disabled:opacity-40"
	            >
	              <div className="w-10 h-[1px] bg-gray-200 group-hover:bg-black transition-colors" />
	              {currentBaseLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
	              {text.refreshCurrentBase}
	            </motion.button>

	            <p className="pl-14 font-mono text-[9px] uppercase tracking-[0.18em] text-gray-300">
	              {currentBase ? `${text.currentBaseReady} // ${currentBase.label}` : text.currentBaseMissing}
	            </p>

	            <motion.button
	              whileHover={{ x: 5 }}
	              onMouseEnter={() => soundService.playHover()}
              onClick={() => {
                soundService.playClick();
                setShowDatabase(true);
                setShowWakeupToday(false);
              }}
              className="flex items-center gap-4 font-mono text-[11px] uppercase tracking-[0.2em] text-gray-400 hover:text-black transition-colors group"
            >
              <div className="w-10 h-[1px] bg-gray-200 group-hover:bg-black transition-colors" />
              <Database className="w-4 h-4" />
              {text.reviewJournal}
            </motion.button>

            <motion.button
              whileHover={{ x: 5 }}
              onMouseEnter={() => soundService.playHover()}
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="flex items-center gap-4 font-mono text-[11px] uppercase tracking-[0.2em] text-gray-400 hover:text-black transition-colors group"
            >
              <div className="w-10 h-[1px] bg-gray-200 group-hover:bg-black transition-colors" />
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              {text.audio}: {soundEnabled ? text.on : text.off}
            </motion.button>
          </div>
        </div>
      </motion.div>

      {isMobileMainView && (
        <>
          <div className="absolute inset-x-0 safe-top-offset z-50 px-5 pt-3 pointer-events-none">
            <div className={getMobileMainHeaderControlsClassName()}>
              <div className={getMobileMainHeaderIdentityRowClassName()}>
                <div className="min-w-0">
                  <div className="mb-1 flex items-center gap-2">
                    <div className="h-1.5 w-1.5 rounded-full bg-accent-neon" />
                    <span className="font-mono text-[9px] uppercase tracking-[0.28em] text-gray-400">
                      {text.operatorIdentity}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="truncate font-mono text-sm font-bold uppercase tracking-[0.2em] text-black">
                      {userName}
                    </span>
                    <button
                      onClick={() => {
                        setIsNameConfirmed(false);
                        setShowEntryScreen(true);
                        setShowWakeupToday(false);
                        setShowDatabase(false);
                        setSelectedRecord(null);
                        setSelectedCountry(null);
                        setSelectedGroup(null);
                        setHighlightedIds([]);
                      }}
                      className="border border-black/10 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.18em] text-gray-400 transition-colors hover:text-black"
                    >
                      {text.edit}
                    </button>
                  </div>
                </div>

              </div>

              {renderMapToolbar()}

              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                className={getMobileMainHeaderTitleClassName()}
              >
                <div className="space-y-2">
                  <h1 className="text-4xl font-sans font-bold uppercase leading-none tracking-tight text-black">
                    {text.entryTitle}
                  </h1>
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.3em] text-black/70">
                    {visibleRecords.length} {text.locationsDiscovered}
                  </p>
                </div>
              </motion.div>
            </div>
          </div>

          <div className="fixed inset-x-0 z-[95] px-4 pointer-events-none mobile-mode-tabs-fixed">
            <div className="pointer-events-auto flex gap-2">
              <motion.button
                whileTap={{ scale: 0.98 }}
                onClick={() => {
                  soundService.playClick();
                  if (showWakeupToday) {
                    setShowWakeupToday(false);
                    setSelectedGroup(null);
                  }
                }}
                className={`flex min-h-[var(--mobile-mode-tabs-height)] flex-1 items-center justify-center gap-2 border px-4 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.15em] transition-all ${
                  !showWakeupToday
                    ? "bg-black text-white border-black shadow-[3px_3px_0px_0px_rgba(0,0,0,0.25)]"
                    : "bg-white text-gray-500 border-black/10"
                }`}
              >
                <Globe2 className="h-3.5 w-3.5" />
                {text.myWakeupMap}
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.98 }}
                onClick={toggleWakeupToday}
                className={`flex min-h-[var(--mobile-mode-tabs-height)] flex-1 items-center justify-center gap-2 border px-4 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.15em] transition-all ${
                  showWakeupToday
                    ? "bg-black text-white border-black shadow-[3px_3px_0px_0px_rgba(0,0,0,0.25)]"
                    : "bg-white text-gray-500 border-black/10"
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                {text.whoWokeUpToday}
              </motion.button>
            </div>
          </div>
        </>
      )}

      {showIdentityEmptyState && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className="pointer-events-none absolute left-6 right-6 top-1/2 z-30 mx-auto max-w-md -translate-y-1/2 border border-black/10 bg-white/85 p-6 backdrop-blur-sm lg:left-auto lg:right-10 lg:top-1/2 lg:mx-0"
        >
          <div className="mb-3 flex items-center gap-3">
            <div className="h-2 w-2 rounded-full bg-accent-neon" />
            <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-gray-400">
              {userName}
            </span>
          </div>
          <h2 className="text-2xl font-sans font-bold uppercase tracking-tight text-black">
            {text.emptyIdentityTitle}
          </h2>
          <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.18em] text-gray-500">
            {text.emptyIdentityText}
          </p>
        </motion.div>
      )}

      {/* Map filters and language share one compact toolbar. */}
      {!isMobileViewport && languageToggleState.show && (
        <div className={`absolute top-6 lg:top-10 z-50 pointer-events-auto transition-all ${languageToggleState.position === "left" ? "left-6 lg:left-10" : "right-6 lg:right-10"}`}>
          {renderMapToolbar(!showEntryScreen && !showDatabase && !hasDetailPanelOpen)}
        </div>
      )}

      {/* Journal Panel (Sliding from left) */}
      <AnimatePresence>
        {showDatabase && (
          <motion.div
            initial={{ x: "-100%", opacity: 0 }}
            animate={{ x: "0%", opacity: 1 }}
            exit={{ x: "-100%", opacity: 0 }}
            transition={{ type: "spring", damping: 30, stiffness: 150 }}
            className="absolute top-0 left-0 w-full lg:w-[calc(100vw-440px)] bottom-0 z-[40] overflow-hidden flex flex-col pointer-events-none"
          >
            <div className="flex-1 flex flex-col pointer-events-auto px-5 pt-12 lg:p-12 lg:pt-16">
              <div className="mb-8 flex items-start gap-5 lg:mb-12 lg:gap-8">
                <button
                  onMouseEnter={() => soundService.playHover()}
                  onClick={() => {
                    soundService.playClick();
                    setShowDatabase(false);
                  }}
                  className="p-3 hover:bg-black/5 rounded-full transition-colors group"
                >
                  <X className="w-8 h-8 text-gray-400 group-hover:text-black" />
                </button>
                <div className="space-y-2">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-[1px] bg-black/20" />
                    <span className="font-mono text-[10px] text-gray-400 uppercase tracking-[0.3em]">
                      {text.systemArchive}
                    </span>
                  </div>
                  <h2 className="text-4xl font-sans font-bold text-gray-900 tracking-tighter uppercase leading-none lg:text-5xl">
                    {text.reviewJournal}
                  </h2>
                </div>
              </div>

              <p className="mb-3 font-mono text-[10px] text-gray-500 lg:hidden">{language === "zh" ? "左右滑動表格，查看完整日誌。" : "Swipe the table to see the full journal."}</p>
              <div className="flex-1 relative overflow-hidden group/scroll">
                <div
                  className="absolute inset-0 overflow-y-auto custom-scrollbar lg:pr-6"
                  style={{ paddingBottom: "calc(var(--safe-bottom) + var(--mobile-footer-height) + 24px)" }}
                >
                  <div className="-mx-5 overflow-x-auto px-5 lg:mx-0 lg:px-0">
                    <table className="min-w-[740px] w-full text-left font-mono text-[11px]">
                      <thead>
                        <tr className="border-b border-black/10 text-gray-400 uppercase tracking-widest">
                          <th className="py-6 px-4 font-medium">{text.date}</th>
                          <th className="py-6 px-4 font-medium">{language === "zh" ? "預約甦醒位置" : "Reserved position"}</th>
                          <th className="py-6 px-4 font-medium">{language === "zh" ? "實際甦醒位置" : "Actual position"}</th>
                          <th className="py-6 px-4 font-medium">{text.greeting}</th>
                          <th className="py-6 px-4 font-medium">{text.journalColumn}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/5">
                        {sortedRecords.map((record, idx) => (
                          <React.Fragment key={record.id}><JournalRecordRow record={record} language={language} highlighted={highlightedJournalIndex === idx}
                            onHover={() => { setHighlightedJournalIndex(idx); soundService.playHover(); }}
                            onSelect={() => openLocationDetails(record)} /></React.Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Loading State (Data only) */}
      <AnimatePresence>
        {loading && !showEntryScreen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-white z-[200] flex flex-col items-center justify-center"
          >
            <div className="space-y-8 text-center">
              <motion.div
                animate={{ scale: [1, 1.1, 1], opacity: [0.3, 1, 0.3] }}
                transition={{ repeat: Infinity, duration: 2 }}
                className="w-24 h-24 border border-black/10 flex items-center justify-center mx-auto"
              >
                <div className="w-12 h-12 border-2 border-accent-neon relative">
                   <div className="absolute inset-0 flex items-center justify-center">
                    <div className="w-[80%] h-[1px] bg-accent-neon rotate-45" />
                    <div className="w-[80%] h-[1px] bg-accent-neon -rotate-45" />
                  </div>
                </div>
              </motion.div>
              <div className="space-y-2">
                <p className="font-mono text-[10px] text-gray-400 uppercase tracking-[0.4em]">
                  {text.synchronizingData}
                </p>
                <div className="w-48 h-[1px] bg-gray-100 mx-auto relative overflow-hidden">
                  <motion.div 
                    animate={{ x: [-200, 200] }}
                    transition={{ repeat: Infinity, duration: 1.5, ease: "linear" }}
                    className="absolute inset-0 w-1/2 bg-black/20"
                  />
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Error State */}
      <AnimatePresence>
        {error && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="absolute inset-0 bg-white z-[300] flex items-center justify-center p-12"
          >
            <div className="max-w-md space-y-8 text-center">
              <AlertCircle className="w-16 h-16 text-red-500 mx-auto opacity-20" />
              <div className="space-y-4">
                <h2 className="text-3xl font-sans font-bold text-gray-900 tracking-tighter uppercase">
                  {text.connectionError}
                </h2>
                <p className="font-mono text-[10px] text-gray-500 leading-relaxed uppercase tracking-widest">
                  {error}
                </p>
              </div>
              <button
                onMouseEnter={() => soundService.playHover()}
                onClick={() => {
                  soundService.playClick();
                  fetchData();
                }}
                className="group flex items-center gap-4 mx-auto font-mono text-[11px] uppercase tracking-widest text-gray-400 hover:text-black transition-colors"
              >
                <div className="w-12 h-[1px] bg-gray-200 group-hover:bg-black transition-colors" />
                <RefreshCw className="w-4 h-4" />
                {text.retryConnection}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {journeyError && <p role="alert" className="fixed bottom-24 left-4 right-4 z-[60] border border-red-200 bg-white p-3 text-sm text-red-800 lg:bottom-6 lg:right-auto">
        {journeyError}
      </p>}

      {postcard && <JourneyPostcard event={postcard.event} record={postcard.record}
        userName={postcard.userName} language={language} mobile={isMobileViewport} open={postcardOpen} onDismiss={() => setPostcardOpen(false)}
        onAccept={() => {
          setJourney(current => current?.record?.id === postcard.record.id ? current : postcard.journey);
          setAwakeningDetailsId(undefined);
          setSelectedRecord(postcard.record);
          setSelectedCountry(null);
          setSelectedGroup(null);
          setJourneyEntryId(postcard.event.id);
          setRecapRecord(postcard.record);
          setPostcardOpen(false);
          setPostcard(null);
        }} />}

      {/* Details Panel */}
      <DetailsPanel
        record={selectedRecord}
        startOnAwakening={!!selectedRecord && selectedRecord.id === awakeningDetailsId}
        onOpenRecap={openRecap}
        mobileRecap={!!mobileRecapRecord}
        country={selectedCountry}
        group={selectedGroup}
        records={showWakeupToday ? records : visibleRecords}
        language={language}
        awakeningContentError={awakeningContentError}
        onRetryAwakeningContent={() => setAwakeningRetry(value => value + 1)}
        onSelectRecord={openLocationDetails}
        hasBreakfastRefreshReady={hasReadyBreakfastRefresh}
        onRefreshBreakfast={hasReadyBreakfastRefresh ? refreshReadyBreakfast : undefined}
        onClose={() => {
          setAwakeningDetailsId(undefined);
          setJourneyEntryId(undefined);
          soundService.playClick();
          setSelectedRecord(null);
          setSelectedCountry(null);
          setSelectedGroup(null);
        }}
      />

      </motion.div>
      {mobileRecapRecord && <JourneyRecap
        key={`${mobileRecapRecord.id}:${journeyEntryId ?? ""}`}
        record={mobileRecapRecord} language={language} initialEventId={journeyEntryId}
        startAtLatest embedded active={mobileOnRecap} onClose={() => scrollMobileRecap(false)} />}
      </div>

      {/* Mobile Navigation Controls */}
      {!mobileOnRecap && <div className="lg:hidden fixed bottom-0 left-0 right-0 z-[100] pointer-events-auto border-t border-black bg-white safe-bottom-pad">
        <div className="flex items-center w-full h-16">
          {/* Left Arrow - Journal */}
          <motion.button
            whileTap={{ scale: 0.95 }}
            onClick={() => {
              soundService.playClick();
              if (mobileView === "detail") {
                setSelectedRecord(null);
                setSelectedCountry(null);
                setSelectedGroup(null);
              } else if (showDatabase) {
                setShowDatabase(false);
              } else {
                setSelectedRecord(null);
                setSelectedCountry(null);
                setSelectedGroup(null);
                setShowDatabase(true);
                setShowWakeupToday(false);
              }
            }}
            className={`${mobileNavVisibility.showLeft ? "flex" : "hidden"} flex-1 h-full items-center justify-center border-r border-black active:bg-black/5 transition-colors`}
          >
            <ChevronLeft className="w-6 h-6 text-black" />
          </motion.button>

          <AnimatePresence mode="wait">
            {mobileNavVisibility.showCenter && (
              <motion.div key="round-actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                exit={{ opacity: 0 }} className="grid h-full flex-[3] grid-cols-2">
                {renderRoundButtons(true)}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Right Arrow - Details */}
          <motion.button
            whileTap={{ scale: 0.95 }}
            onClick={() => {
              soundService.playClick();
              if (mobileRecapRecord) {
                setJourneyEntryId(undefined);
                scrollMobileRecap(true);
              } else if (showDatabase) {
                setShowDatabase(false);
              } else if (sortedRecords.length > 0) {
                openLocationDetails(getLatestRecord(visibleRecords) ?? sortedRecords[0]);
              }
            }}
            aria-label={mobileRecapRecord ? "Recap" : language === "zh" ? "下一頁" : "Next page"}
            className={`${mobileNavVisibility.showRight || mobileRecapRecord ? "flex" : "hidden"} flex-1 h-full items-center justify-center border-l border-black active:bg-black/5 transition-colors`}
          >
            {mobileRecapRecord && <span className="mr-1 font-mono text-xs font-bold">Recap</span>}
            <ChevronRight aria-hidden="true" className="w-6 h-6 text-black" />
          </motion.button>
        </div>
      </div>}

      <AnimatePresence>
        {!isMobileViewport && recapRecord && <JourneyRecap key={recapRecord.id} record={recapRecord} language={language}
          initialEventId={journeyEntryId} startAtLatest
          onClose={() => { setRecapRecord(null); setJourneyEntryId(undefined); }} />}
      </AnimatePresence>
    </div>
  );
}
