import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject, type ReactNode, type TouchEvent as ReactTouchEvent } from "react";
import { createPortal } from "react-dom";
import { yellowCardStatus } from "./yellow-card-status";
import { ceremonyPolyvalents } from "./ceremony-selection";
import { qualificationReasons } from "./qualification-reasons";
import { BRIEF_LAYOUT_VERSION, BRIEF_TEXT_LIMITS, BRIEF_CAPTURE_LIMITS, BRIEF_INDICATOR_IDS, BRIEF_INDICATOR_SELECTION_VERSION, migrateBriefLayout, normalizeBriefIndicators } from "../server/brief-layout.mjs";
import {
  AlertTriangle,
  Award,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CirclePlay,
  CreditCard,
  ClipboardList,
  Clock3,
  Crown,
  Dumbbell,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileCheck2,
  CircleHelp,
  LayoutDashboard,
  ListFilter,
  Lock,
  Maximize2,
  Medal,
  MousePointerClick,
  Minimize2,
  RefreshCw,
  Save,
  Shield,
  Shirt,
  Sparkles,
  Settings2,
  Target,
  Trophy,
  Upload,
  Users,
  XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Agency, Highlight, Player, Snapshot } from "./types";
import { MatchIndicatorsCarousel } from "./MatchIndicatorsCarousel";
import { ReceptionScopeControls, type ReceptionExclusionChange, type LoadingExclusionChange } from "./ReceptionScopeControls";
import { KickoffMusicControl } from "./KickoffMusicControl";
import { ScoreRulesPanel } from "./ScoreRulesPanel";
import { OperationalDiagnosticCard, ReceptionHourlyChart } from "./OperationalAnalysisCards";
import { parseMercatoEntrants, type MercatoProfile, type MercatoProfiles } from "./mercato";
import "./match-export.css";

type Session = {
  agency: Agency;
  accessCode: string;
};

type CauserieContentZone = "attack" | "midfield" | "defense";
type CauserieAttachments = Record<CauserieContentZone, string[]>;

type CauseriePlan = {
  revision?: string | null;
  briefLayoutVersion: number;
  team: string;
  manager: string;
  updatedAt: string | null;
  attack: string[];
  midfield: string[];
  defense: string[];
  attachments: CauserieAttachments;
  mercato: string;
  mercatoProfiles: MercatoProfiles;
  redCards: string;
  visibleIndicators: string[];
  visibleIndicatorsVersion: number;
  coach: {
    tactic: string;
    priority: string;
    arbitration: string;
    review: string;
  };
};

type PdfBriefField = "safety" | "priorities" | "attack" | "midfield" | "defense" | "decisions";
type PdfProfile = {
  version: number;
  indicatorIds: string[];
  chartId: string;
  dailyBrief: { matchDate: string } & Record<PdfBriefField, string>;
};
type PdfProfileResponse = { profile: PdfProfile; profileRevision: string | null };
const PDF_CHART_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ["passes-hourly", "% passes réussies par heure"],
  ["reception-time", "Duels gagnés / réception"],
  ["loading", "% tirs cadrés"],
  ["centers", "% centres réussis"],
  ["operational-diagnostic", "Diagnostic opérationnel"],
];
const PDF_BRIEF_OPTIONS: ReadonlyArray<readonly [PdfBriefField, string, number]> = [
  ["safety", "Sécurité / vigilance", 260],
  ["priorities", "Priorités opérationnelles", 260],
  ["attack", "Service client", 240],
  ["midfield", "Expédition / Ramasse & Emballage", 240],
  ["defense", "SST", 240],
  ["decisions", "Décisions / arbitrages", 330],
];

type MatchKpiCopy = {
  injuriesValue: string;
  expectedPlayersValue: string;
};

const BRIEF_INDICATOR_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ["performance", "Performance d'équipe"],
  ["injuries", "Blessures A.T"],
  ["accident-free-days", "Jours sans accident du travail"],
  ["tonnage-distribution", "Tonnage Distribution"],
  ["tonnage-expedition", "Tonnage Expédition"],
  ["positions", "Positions"],
  ["arrival", "Ponctualité arrivage"],
  ["departure", "Ponctualité départ"],
  ["destination", "Ponctualité destination"],
  ["temperature", "Température retour ramasse"],
];

type CauserieToast = {
  title: string;
  detail: string;
  tone: "success" | "warning" | "error" | "loading";
} | null;

type Screen = "kickoff" | "match" | "composition" | "player" | "coach" | "tv" | "import" | "guide" | "admin";
type CompositionViewId = "full" | "first" | "second" | "q1" | "q2" | "q3" | "q4" | "custom";

const screens: Array<{ id: Exclude<Screen, "player">; label: string; icon: LucideIcon; step: string }> = [
  { id: "kickoff", label: "Coup d'envoi", icon: CirclePlay, step: "01" },
  { id: "match", label: "Feuille de match", icon: LayoutDashboard, step: "02" },
  { id: "composition", label: "Composition", icon: Shirt, step: "03" },
  { id: "coach", label: "Coach", icon: Dumbbell, step: "04" },
  { id: "tv", label: "BRIEF ÉQUIPE", icon: Eye, step: "05" },
  { id: "import", label: "Import", icon: Upload, step: "MAJ" },
  { id: "guide", label: "Guide", icon: BookOpen, step: "?" },
  { id: "admin", label: "Administrateur", icon: Settings2, step: "ADM" },
];

type LeagueId = "bronze" | "argent" | "or" | "platine";

type LeagueConfig = {
  id: LeagueId;
  label: string;
  tone: "bronze" | "silver" | "gold" | "platinum";
  description: string;
  zonageMinutes: number;
  loadingSeconds: number;
  unloadingSeconds: number;
  scoreTargetPercent: number;
};
type PerformanceCriteria = Pick<LeagueConfig, "zonageMinutes" | "loadingSeconds" | "unloadingSeconds" | "scoreTargetPercent">;
type AgencySyncState = {
  snapshotRevision: string | null;
  leagueConfigRevision: string | null;
  causerieRevision: string | null;
  scoreRulesRevision: string | null;
};

type WeightedScoreIndicator = {
  id: string; label: string; targetPercent: number;
  value: number | null; reached: boolean | null;
  goalsFor: number; goalsAgainst: number;
  awardedGoals: number; concededGoals: number;
  source: "Excel" | "106J"; sourceDate: string | null; sourceAgency: string | null;
  reason: string | null;
};
type WeightedScorePreview = {
  status: "available" | "unavailable" | "no_match";
  goalsFor: number | null; goalsAgainst: number | null;
  indicators: WeightedScoreIndicator[];
  missingIndicators: Array<{id: string; label: string; reason: string}>;
  referenceScore: { status: "available" | "unavailable"; goalsFor: number | null; goalsAgainst: number | null };
  matchDate: string; importedAt: string; criteria: PerformanceCriteria;
};
type ActiveScoreState = {
  agencyCode: string; leagueId: LeagueId; scoreRulesRevision: string | null;
  customized: boolean; changedAt: string | null; preview: WeightedScorePreview;
};

class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const leagueOptions: LeagueConfig[] = [
  { id: "bronze", label: "LIGUE 2", tone: "bronze", description: "Un niveau accessible pour installer les standards.", zonageMinutes: 45, loadingSeconds: 195, unloadingSeconds: 75, scoreTargetPercent: 45 },
  { id: "argent", label: "LIGUE 1", tone: "silver", description: "Le niveau de référence actuellement proposé.", zonageMinutes: 30, loadingSeconds: 165, unloadingSeconds: 60, scoreTargetPercent: 50 },
  { id: "or", label: "LDC", tone: "gold", description: "Un niveau plus exigeant pour tirer la performance vers le haut.", zonageMinutes: 25, loadingSeconds: 150, unloadingSeconds: 55, scoreTargetPercent: 60 },
  { id: "platine", label: "CDM", tone: "platinum", description: "Le niveau d’excellence, à confirmer sur plusieurs imports.", zonageMinutes: 20, loadingSeconds: 135, unloadingSeconds: 50, scoreTargetPercent: 70 },
];

const zonageMinuteOptions = Array.from({ length: 120 }, (_, index) => index + 1);
const loadingTimeOptions = [105, 120, 135, 150, 165, 180, 195, 210, 225, 240, 255, 270, 300];
const unloadingTimeOptions = [30, 40, 45, 50, 55, 60, 75, 90, 105, 120];
const halfHourClockOptions = buildClockOptions();

type StorageKind = "local" | "session";

function readStorageValue(kind: StorageKind, key: string) {
  try {
    const storage = kind === "local" ? window.localStorage : window.sessionStorage;
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageValue(kind: StorageKind, key: string, value: string) {
  try {
    const storage = kind === "local" ? window.localStorage : window.sessionStorage;
    storage.setItem(key, value);
  } catch {
    // The remote API remains the source of truth when browser storage is unavailable.
  }
}

function removeStorageValue(kind: StorageKind, key: string) {
  try {
    const storage = kind === "local" ? window.localStorage : window.sessionStorage;
    storage.removeItem(key);
  } catch {
    // There is nothing else to do when browser storage is unavailable.
  }
}

function readLeagueConfigs(agencyCode: string): LeagueConfig[] {
  const saved = readStorageValue("local", `stef-match-league-configs-${agencyCode}`);
  if (!saved) return leagueOptions;
  try {
    const parsed = JSON.parse(saved) as Array<Partial<LeagueConfig>>;
    return leagueOptions.map((defaultLeague) => {
      const savedLeague = parsed.find((league) => league.id === defaultLeague.id);
      const zonageMinutes = Number(savedLeague?.zonageMinutes);
      const loadingSeconds = Number(savedLeague?.loadingSeconds);
      const unloadingSeconds = Number(savedLeague?.unloadingSeconds);
      const scoreTargetPercent = Number(savedLeague?.scoreTargetPercent);
      return {
        ...defaultLeague,
        zonageMinutes: Number.isFinite(zonageMinutes) ? Math.max(1, zonageMinutes) : defaultLeague.zonageMinutes,
        loadingSeconds: Number.isFinite(loadingSeconds) ? Math.max(1, loadingSeconds) : defaultLeague.loadingSeconds,
        unloadingSeconds: Number.isFinite(unloadingSeconds) ? Math.max(1, unloadingSeconds) : defaultLeague.unloadingSeconds,
        scoreTargetPercent: Number.isFinite(scoreTargetPercent) ? Math.min(100, Math.max(1, Math.round(scoreTargetPercent))) : defaultLeague.scoreTargetPercent,
      };
    });
  } catch {
    return leagueOptions;
  }
}

function readLeagueConfig(agencyCode: string, leagueId: LeagueId): LeagueConfig {
  return readLeagueConfigs(agencyCode).find((league) => league.id === leagueId) ?? leagueOptions[1];
}

function mergeLeagueConfigs(value: unknown, agencyCode: string): LeagueConfig[] {
  if (!Array.isArray(value)) return readLeagueConfigs(agencyCode);
  return leagueOptions.map((defaultLeague) => {
    const shared = value.find((league) => (league as Partial<LeagueConfig>)?.id === defaultLeague.id) as Partial<LeagueConfig> | undefined;
    return {
      ...defaultLeague,
      zonageMinutes: Number.isFinite(Number(shared?.zonageMinutes)) ? Math.max(1, Math.round(Number(shared?.zonageMinutes))) : defaultLeague.zonageMinutes,
      loadingSeconds: Number.isFinite(Number(shared?.loadingSeconds)) ? Math.max(1, Math.round(Number(shared?.loadingSeconds))) : defaultLeague.loadingSeconds,
      unloadingSeconds: Number.isFinite(Number(shared?.unloadingSeconds)) ? Math.max(1, Math.round(Number(shared?.unloadingSeconds))) : defaultLeague.unloadingSeconds,
      scoreTargetPercent: Number.isFinite(Number(shared?.scoreTargetPercent)) ? Math.min(100, Math.max(1, Math.round(Number(shared?.scoreTargetPercent)))) : defaultLeague.scoreTargetPercent,
    };
  });
}

function configForLeague(configs: LeagueConfig[], leagueId: LeagueId): LeagueConfig {
  return configs.find((league) => league.id === leagueId) ?? leagueOptions.find((league) => league.id === leagueId) ?? leagueOptions[1];
}

function readActiveLeague(agencyCode: string): LeagueId {
  const saved = readStorageValue("local", `stef-match-active-league-${agencyCode}`);
  return leagueOptions.some((league) => league.id === saved) ? saved as LeagueId : "argent";
}

type CompositionRole = "Attaquant" | "Milieu" | "Défenseur";
type MatchCeremonyTone = "victory" | "controlled" | "finalize" | "rework";
type MatchAwardKind = "attack" | "midfield" | "defense" | "polyvalent";

type MatchAward = {
  kind: MatchAwardKind;
  label: string;
  symbol: string;
  podiumLabel: string;
  highlight: NonNullable<Highlight>;
};

const compositionLines: Array<{
  role: CompositionRole;
  zone: "attack" | "midfield" | "defense";
  title: string;
  code: "CHG" | "ZONAGE" | "DECHG";
  helper: string;
}> = [
  { role: "Attaquant", zone: "attack", title: "ATTAQUE", code: "CHG", helper: "Ce que nous devons faire avancer" },
  { role: "Milieu", zone: "midfield", title: "MILIEU", code: "ZONAGE", helper: "Ce qui doit rester fluide et coordonné" },
  { role: "Défenseur", zone: "defense", title: "DÉFENSE", code: "DECHG", helper: "Réception des palettes" },
];

const kickoffScenePlayers: Array<{
  id: string;
  team: "stef" | "opponent";
  x: number;
  y: number;
  dx: number;
  dy: number;
  keeper?: boolean;
  starter?: boolean;
}> = [
  { id: "stef-gk", team: "stef", x: 10, y: 50, dx: 1.2, dy: 0, keeper: true },
  { id: "stef-def-1", team: "stef", x: 20, y: 20, dx: 1.1, dy: -0.8 },
  { id: "stef-def-2", team: "stef", x: 20, y: 40, dx: 1.1, dy: -0.4 },
  { id: "stef-def-3", team: "stef", x: 20, y: 60, dx: 1.1, dy: 0.4 },
  { id: "stef-def-4", team: "stef", x: 20, y: 80, dx: 1.1, dy: 0.8 },
  { id: "stef-mid-1", team: "stef", x: 30, y: 40, dx: 1.8, dy: -1.2 },
  { id: "stef-mid-2", team: "stef", x: 30, y: 60, dx: 1.8, dy: 1.2 },
  { id: "stef-am-1", team: "stef", x: 39, y: 25, dx: 2.2, dy: -1.4 },
  { id: "stef-am-2", team: "stef", x: 39, y: 50, dx: 2.4, dy: -1.8 },
  { id: "stef-am-3", team: "stef", x: 39, y: 75, dx: 2.2, dy: 1.4 },
  { id: "stef-9", team: "stef", x: 46, y: 50, dx: 3.2, dy: -2.4, starter: true },
  { id: "opp-gk", team: "opponent", x: 90, y: 50, dx: -1.2, dy: 0, keeper: true },
  { id: "opp-def-1", team: "opponent", x: 80, y: 20, dx: -1.1, dy: -0.8 },
  { id: "opp-def-2", team: "opponent", x: 80, y: 40, dx: -1.1, dy: -0.4 },
  { id: "opp-def-3", team: "opponent", x: 80, y: 60, dx: -1.1, dy: 0.4 },
  { id: "opp-def-4", team: "opponent", x: 80, y: 80, dx: -1.1, dy: 0.8 },
  { id: "opp-mid-1", team: "opponent", x: 70, y: 40, dx: -1.8, dy: -1.2 },
  { id: "opp-mid-2", team: "opponent", x: 70, y: 60, dx: -1.8, dy: 1.2 },
  { id: "opp-am-1", team: "opponent", x: 61, y: 25, dx: -2.2, dy: -1.4 },
  { id: "opp-am-2", team: "opponent", x: 61, y: 50, dx: -2.4, dy: 1.8 },
  { id: "opp-am-3", team: "opponent", x: 61, y: 75, dx: -2.2, dy: -1.4 },
  { id: "opp-9", team: "opponent", x: 54, y: 50, dx: -3.2, dy: 2.4 },
];

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [leagueConfigs, setLeagueConfigs] = useState<LeagueConfig[]>(leagueOptions);
  const [leagueConfigRevision, setLeagueConfigRevision] = useState<string | null>(null);
  const [activeLeague, setActiveLeague] = useState<LeagueId>("argent");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [snapshotViewRevision, setSnapshotViewRevision] = useState(0);
  const [causerieRevision, setCauserieRevision] = useState<string | null>(null);
  const [activeScoreState,setActiveScoreState] = useState<ActiveScoreState | null>(null);
  const [scoreRefreshVersion,setScoreRefreshVersion] = useState(0);
  const [scoreLoadError,setScoreLoadError] = useState("");
  const [screen, setScreen] = useState<Screen>("kickoff");
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [playerReturnScreen, setPlayerReturnScreen] = useState<Screen>("composition");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const snapshotRequestRef = useRef(0);
  const backgroundRefreshRef = useRef(0);
  const agencySyncStateRef = useRef<{ agencyCode: string; state: AgencySyncState } | null>(null);
  const leagueConfigSaveQueueRef = useRef(Promise.resolve());
  const leagueConfigsRef = useRef(leagueConfigs);
  const snapshotRef = useRef(snapshot);
  leagueConfigsRef.current = leagueConfigs;
  snapshotRef.current = snapshot;

  const publishSnapshot = useCallback((nextSnapshot: Snapshot | null) => {
    const current = snapshotRef.current;
    const sameData = nextSnapshot === null
      ? current === null
      : snapshotsHaveSameData(current, nextSnapshot);
    snapshotRef.current = nextSnapshot;
    if (!sameData) setSnapshotViewRevision((revision) => revision + 1);
    setSnapshot(nextSnapshot);
  }, []);

  const loadLeagueConfigs = useCallback(async (currentSession: Session) => {
    const state = await fetchSharedLeagueConfigs(currentSession);
    setLeagueConfigRevision(state.leagueConfigRevision);
    return state.configs;
  }, []);

  function queueLeagueConfigSave(next: LeagueConfig[], expectedRevision: string | null) {
    const currentSession = session;
    if (!currentSession) return Promise.reject(new Error("Session absente."));
    const save = leagueConfigSaveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        const saved = await saveSharedLeagueConfigs(currentSession, next, expectedRevision);
        setLeagueConfigs(saved.configs);
        setLeagueConfigRevision(saved.leagueConfigRevision);
        return saved;
      });
    leagueConfigSaveQueueRef.current = save.then(() => undefined, () => undefined);
    return save;
  }

  useEffect(() => {
    const saved = readStorageValue("session", "stef-match-session");
    if (!saved) return;
    try {
      const nextSession = JSON.parse(saved) as Session;
      const nextLeague = readActiveLeague(nextSession.agency.code);
      setSession(nextSession);
      setActiveLeague(nextLeague);
      setSnapshotLoading(true);
      const requestId = ++snapshotRequestRef.current;
      let initialSyncState: AgencySyncState | null = null;
      fetchAgencySyncState(nextSession)
        .then((state) => {
          initialSyncState = state;
        })
        .catch(() => undefined)
        .then(() => Promise.all([
          loadLeagueConfigs(nextSession).catch(() => readLeagueConfigs(nextSession.agency.code)),
        ]))
        .then(([nextConfigs]) => {
          if (requestId !== snapshotRequestRef.current) return null;
          setLeagueConfigs(nextConfigs);
          return fetchSnapshot(nextSession, configForLeague(nextConfigs, nextLeague));
        })
        .then((nextSnapshot) => {
          if (!nextSnapshot || requestId !== snapshotRequestRef.current) return;
          publishSnapshot(nextSnapshot);
          if (initialSyncState) {
            agencySyncStateRef.current = { agencyCode: nextSession.agency.code, state: initialSyncState };
          }
          setStatusMessage("");
        })
        .catch((error) => {
          if (requestId !== snapshotRequestRef.current) return;
          publishSnapshot(null);
          if (error instanceof ApiError && error.status === 404 && initialSyncState) {
            agencySyncStateRef.current = { agencyCode: nextSession.agency.code, state: initialSyncState };
          }
          setStatusMessage(error instanceof Error ? error.message : "Le match n'a pas pu être chargé.");
        })
        .finally(() => {
          if (requestId === snapshotRequestRef.current) setSnapshotLoading(false);
        });
    } catch {
      removeStorageValue("session", "stef-match-session");
    }
  }, [publishSnapshot, loadLeagueConfigs]);

  useEffect(() => {
    document.body.classList.toggle("tv-screen-active", screen === "tv");
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    return () => document.body.classList.remove("tv-screen-active");
  }, [screen]);

  // An agency import is shared by all screens, but each browser keeps its
  // current snapshot in memory. Refresh visible screens so a second display
  // does not remain on the previous import indefinitely.
  useEffect(() => {
    if (!session || screen === "import") return;
    let disposed = false;
    let syncInProgress = false;

    const syncSharedSnapshot = async () => {
      if (syncInProgress) return;
      syncInProgress = true;
      const requestVersion = snapshotRequestRef.current;
      const refreshId = ++backgroundRefreshRef.current;
      try {
        const nextSyncState = await fetchAgencySyncState(session, snapshotRef.current?.match.date);
        if (disposed || refreshId !== backgroundRefreshRef.current || requestVersion !== snapshotRequestRef.current) return;

        const previous = agencySyncStateRef.current?.agencyCode === session.agency.code
          ? agencySyncStateRef.current.state
          : null;
        const configsChanged = !previous || previous.leagueConfigRevision !== nextSyncState.leagueConfigRevision;
        const snapshotChanged = !previous || previous.snapshotRevision !== nextSyncState.snapshotRevision;
        const causerieChanged = !previous || previous.causerieRevision !== nextSyncState.causerieRevision;
        const scoreRulesChanged = !previous || previous.scoreRulesRevision !== nextSyncState.scoreRulesRevision;
        if (!configsChanged && !snapshotChanged && !causerieChanged && !scoreRulesChanged) return;
        if (scoreRulesChanged) setScoreRefreshVersion(version=>version+1);

        let nextConfigs = leagueConfigsRef.current;
        if (configsChanged) {
          nextConfigs = await loadLeagueConfigs(session);
          if (disposed || refreshId !== backgroundRefreshRef.current || requestVersion !== snapshotRequestRef.current) return;
          leagueConfigsRef.current = nextConfigs;
          setLeagueConfigs(nextConfigs);
        }

        if (nextSyncState.snapshotRevision === null) {
          if (previous?.snapshotRevision || snapshotRef.current) {
            publishSnapshot(null);
            setStatusMessage("Le snapshot de cette agence n'est plus présent sur le serveur. Les données source doivent être réimportées.");
          }
          if (causerieChanged) setCauserieRevision(nextSyncState.causerieRevision);
          agencySyncStateRef.current = { agencyCode: session.agency.code, state: nextSyncState };
          return;
        }

        if (snapshotChanged || configsChanged) {
          const nextSnapshot = await fetchSnapshot(session, configForLeague(nextConfigs, activeLeague));
          if (disposed || refreshId !== backgroundRefreshRef.current || requestVersion !== snapshotRequestRef.current) return;
          publishSnapshot(nextSnapshot);
          setStatusMessage("");
        }
        if (causerieChanged) setCauserieRevision(nextSyncState.causerieRevision);
        agencySyncStateRef.current = { agencyCode: session.agency.code, state: nextSyncState };
      } catch {
        // A transient refresh failure must not blank a valid operational view.
      } finally {
        syncInProgress = false;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") void syncSharedSnapshot();
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") void syncSharedSnapshot();
    }, 15000);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      disposed = true;
      backgroundRefreshRef.current += 1;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [session, activeLeague, screen, publishSnapshot, loadLeagueConfigs]);

  // The server alone evaluates the score for a specific agency, league and
  // import. Identity and criteria checks prevent cross-MATCH score displays.
  useEffect(() => {
    setActiveScoreState(null);
    setScoreLoadError("");
    if (!session || !snapshot) return;
    let disposed=false;
    const load=async()=>{
      try {
        const response=await fetch(
          "/api/agencies/"+encodeURIComponent(session.agency.code)+
          "/score-rules?leagueId="+encodeURIComponent(activeLeague)+"&preview=1",
          {headers:{"x-access-code":session.accessCode},cache:"no-store"});
        const payload=await response.json();
        if(!response.ok)throw new Error(payload.message??"Impossible de lire le score.");
        const scored=payload.preview as WeightedScorePreview;
        if(!scored || scored.status==="no_match" ||
          scored.matchDate!==snapshot.match.date ||
          scored.importedAt!==snapshot.importedAt ||
          !["available","unavailable"].includes(scored.status) ||
          ["zonageMinutes","loadingSeconds","unloadingSeconds","scoreTargetPercent"]
            .some(key=>(scored.criteria as unknown as Record<string,number>)?.[key]
              !==(snapshot.performanceCriteria as unknown as Record<string,number>)?.[key])){
          throw new Error("Le résultat du score ne correspond plus au MATCH affiché. Actualise.");
        }
        if(disposed)return;
        setActiveScoreState({
          agencyCode:session.agency.code,leagueId:activeLeague,
          customized:Boolean(payload.customized),
          changedAt:payload.changedAt??null,
          scoreRulesRevision:payload.scoreRulesRevision??null,
          preview:scored,
        });
      } catch(error) {
        if(disposed)return;
        setScoreLoadError(error instanceof Error?error.message:"Score indisponible.");
      }
    };
    void load();
    return ()=>{disposed=true};
  },[session,snapshot,activeLeague,scoreRefreshVersion]);

  async function handleLogin(agencyCode: string, accessCode: string) {
    const requestId = ++snapshotRequestRef.current;
    setLoading(true);
    setStatusMessage("");
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agencyCode, accessCode }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message ?? "Accès refusé.");
      const nextSession = { agency: payload.agency, accessCode };
      const nextLeague = readActiveLeague(agencyCode);
      const nextSyncState = await fetchAgencySyncState(nextSession).catch(() => null);
      const nextConfigs = await loadLeagueConfigs(nextSession).catch(() => readLeagueConfigs(agencyCode));
      let nextSnapshot: Snapshot | null = null;
      try {
        nextSnapshot = await fetchSnapshot(nextSession, configForLeague(nextConfigs, nextLeague));
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
      if (requestId !== snapshotRequestRef.current) return;
      setSession(nextSession);
      setLeagueConfigs(nextConfigs);
      setActiveLeague(nextLeague);
      setCauserieRevision(null);
      agencySyncStateRef.current = nextSyncState
        ? { agencyCode: nextSession.agency.code, state: nextSyncState }
        : null;
      writeStorageValue("session", "stef-match-session", JSON.stringify(nextSession));
      publishSnapshot(nextSnapshot);
      setScreen("kickoff");
    } catch (error) {
      if (requestId === snapshotRequestRef.current) {
        setStatusMessage(error instanceof Error ? error.message : "Accès refusé.");
      }
    } finally {
      if (requestId === snapshotRequestRef.current) setLoading(false);
    }
  }

  async function handleLogout() {
    snapshotRequestRef.current += 1;
    agencySyncStateRef.current = null;
    removeStorageValue("session", "stef-match-session");
    setSession(null);
    setActiveLeague("argent");
    setCauserieRevision(null);
    publishSnapshot(null);
    setSelectedPlayer(null);
    setScreen("kickoff");
  }

  async function refreshSnapshot() {
    if (!session) return;
    const requestId = ++snapshotRequestRef.current;
    setSnapshotLoading(true);
    try {
      const nextSnapshot = await fetchSnapshot(session, configForLeague(leagueConfigs, activeLeague));
      if (requestId !== snapshotRequestRef.current) return;
      publishSnapshot(nextSnapshot);
      setStatusMessage("");
    } catch (error) {
      // Keep the last valid snapshot visible when a refresh is temporarily unavailable.
      if (requestId === snapshotRequestRef.current) {
        setStatusMessage(error instanceof Error ? error.message : "L'actualisation n'a pas pu être effectuée.");
      }
    } finally {
      if (requestId === snapshotRequestRef.current) setSnapshotLoading(false);
    }
  }

  async function applyLeague(id: LeagueId, config = configForLeague(leagueConfigs, id)) {
    if (!session) {
      setActiveLeague(id);
      return;
    }
    const requestId = ++snapshotRequestRef.current;
    backgroundRefreshRef.current += 1;
    setSnapshotLoading(true);
    setStatusMessage("");
    try {
      const nextSnapshot = await fetchSnapshot(session, config);
      if (requestId !== snapshotRequestRef.current) return;
      setActiveLeague(id);
      writeStorageValue("local", `stef-match-active-league-${session.agency.code}`, id);
      publishSnapshot(nextSnapshot);
      setStatusMessage("");
    } catch (error) {
      if (requestId === snapshotRequestRef.current) {
        if (error instanceof ApiError && error.status === 404) {
          if (!snapshot) {
            setActiveLeague(id);
            writeStorageValue("local", `stef-match-active-league-${session.agency.code}`, id);
            setStatusMessage("Ligue activée. Importe un match pour appliquer ses objectifs.");
          } else {
            setStatusMessage("Ligue non modifiée : le serveur ne retrouve pas l’Excel source pour recalculer. Les résultats et la ligue actuels sont conservés. Réimporte l’Excel uniquement si la source a été perdue.");
          }
          return;
        }
        setStatusMessage(error instanceof Error ? `Ligue non modifiée : ${error.message}` : "Ligue non modifiée : le recalcul n'a pas abouti. Les résultats actuels sont conservés.");
      }
    } finally {
      if (requestId === snapshotRequestRef.current) setSnapshotLoading(false);
    }
  }

  function openPlayer(player: Player) {
    setPlayerReturnScreen(screen);
    setSelectedPlayer(player);
    setScreen("player");
  }

  if (!session) {
    return <LoginView onLogin={handleLogin} loading={loading} message={statusMessage} />;
  }

  const playerScreen = screen === "player";
  const activeLeagueConfig = configForLeague(leagueConfigs, activeLeague);
  const currentScore = snapshot && activeScoreState
    && activeScoreState.agencyCode === session.agency.code
    && activeScoreState.leagueId === activeLeague
    && activeScoreState.preview.matchDate === snapshot.match.date
    && activeScoreState.preview.importedAt === snapshot.importedAt
    && ["zonageMinutes","loadingSeconds","unloadingSeconds","scoreTargetPercent"]
      .every(key=>(activeScoreState.preview.criteria as unknown as Record<string,number>)[key]
        ===(snapshot.performanceCriteria as unknown as Record<string,number>)?.[key])
    ? activeScoreState : null;

  return (
    <div className={`app-shell league-${activeLeagueConfig.id}`}>
      <aside className="sidebar">
        <div className="brand-block">
          <div className="brand-mark">FC STEF</div>
          <div>
            <p>STEF</p>
            <h1>Match Center <small style={{fontSize:"0.45em",whiteSpace:"nowrap"}}>V2 — Pilote</small></h1>
          </div>
        </div>
        <div className="agency-pill">
          <Shield size={18} />
          <span>{session.agency.name}</span>
        </div>
        <nav className="nav-list" aria-label="Parcours Match Center">
          {screens.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={screen === item.id ? "nav-item active" : "nav-item"}
                aria-label={`${item.step} ${item.label}`}
                disabled={snapshotLoading && !snapshot && !["kickoff", "import", "guide", "admin", "tv"].includes(item.id)}
                onClick={() => setScreen(item.id)}
              >
                <span className="nav-step">{item.step}</span>
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button className="nav-item compact-agency-switch" type="button" onClick={handleLogout}>
            <span className="nav-step" aria-hidden="true"><Lock size={15} /></span>
            <span>Changer d'agence</span>
          </button>
        </nav>
        <button className="logout-button" type="button" onClick={handleLogout}>
          <Lock size={16} />
          Changer d'agence
        </button>
      </aside>

      <main className="main-area">
        <TopBar
          snapshot={snapshot}
          agency={session.agency}
          activeLeague={activeLeagueConfig}
          onRefresh={refreshSnapshot}
          message={statusMessage}
          onTimeRangeChange={async (start, end) => {
            if (snapshot?.match.periodStart === start && snapshot.match.periodEnd === end) return;
            const requestId = ++snapshotRequestRef.current;
            // Invalidate an automatic refresh already in flight so it cannot
            // overwrite the newly calculated active range with an old snapshot.
            backgroundRefreshRef.current += 1;
            setSnapshotLoading(true);
            try {
              const nextSnapshot = await updateTimeRange(session, start, end, activeLeagueConfig);
              if (requestId === snapshotRequestRef.current) {
                publishSnapshot(nextSnapshot);
                setStatusMessage("");
              }
            } catch (error) {
              if (requestId === snapshotRequestRef.current) {
                setStatusMessage(error instanceof Error ? error.message : "La plage horaire n'a pas pu être actualisée.");
              }
              throw error instanceof Error ? error : new Error("La plage horaire n'a pas pu être actualisée.");
            } finally {
              if (requestId === snapshotRequestRef.current) setSnapshotLoading(false);
            }
          }}
          loading={snapshotLoading}
        />
        <KickoffMusicControl active={screen === "kickoff" || screen === "match"} />
        {snapshotLoading && !snapshot ? (
          <LoadingView />
        ) : !snapshot && screen !== "import" && screen !== "kickoff" && screen !== "guide" && screen !== "tv" && screen !== "admin" ? (
          <NoDataView onImport={() => setScreen("import")} />
        ) : (
          <div className="screen-transition" key={screen === "import" ? `import-${session.agency.code}` : screen === "match" ? `match-${session.agency.code}` : `${screen}-${snapshotViewRevision}`}>
            {screen === "kickoff" && (
              <Kickoff
                snapshot={snapshot}
                onGo={() => setScreen(snapshot ? "match" : "import")}
                onTv={() => setScreen("tv")}
              />
            )}
            {screen === "match" && snapshot && (
              <MatchSheet
                snapshot={snapshot}
                session={session}
                causerieRevision={causerieRevision}
                activeLeague={activeLeague}
                liveScore={currentScore}
                scoreLoadError={scoreLoadError}
                onPlayer={openPlayer}
                onCoach={() => setScreen("coach")}
                onComposition={() => setScreen("composition")}
                onTravelExclusionChange={async (travelCode, excluded) => {
                  if (!session) return;
                  try {
                    const nextSnapshot = await updateTravelExclusion(session, travelCode, excluded);
                    publishSnapshot(nextSnapshot);
                    setStatusMessage("");
                  } catch (error) {
                    setStatusMessage(error instanceof Error ? error.message : "Le périmètre des voyages n'a pas pu être actualisé.");
                  }
                }}
                onReceptionExclusionChange={async (kind, code, excluded, reason) => {
                  if (!session) throw new Error("Session absente.");
                  try {
                    const nextSnapshot = await updateReceptionExclusion(session, kind, code, excluded, reason);
                    publishSnapshot(nextSnapshot);
                    setStatusMessage("");
                  } catch (error) {
                    setStatusMessage(error instanceof Error ? error.message : "Le périmètre réception n'a pas pu être actualisé.");
                    throw error;
                  }
                }}
                onLoadingExclusionChange={async (code, excluded, reason) => {
                  if (!session) throw new Error("Session absente.");
                  try {
                    const nextSnapshot = await updateLoadingExclusion(session, code, excluded, reason);
                    publishSnapshot(nextSnapshot);
                    setStatusMessage("");
                  } catch (error) {
                    setStatusMessage(error instanceof Error ? error.message : "Les exclusions de chargement n'ont pas pu être actualisées.");
                    throw error;
                  }
                }}
              />
            )}
            {screen === "composition" && snapshot && <Composition snapshot={snapshot} session={session} onPlayer={openPlayer} />}
            {playerScreen && snapshot && selectedPlayer && (
              <PlayerSheet
                snapshot={snapshot}
                player={selectedPlayer}
                onBack={() => setScreen(playerReturnScreen === "player" ? "composition" : playerReturnScreen)}
                onSelect={setSelectedPlayer}
              />
            )}
            {screen === "coach" && snapshot && (
              <Coach snapshot={snapshot} session={session} leagueConfig={activeLeagueConfig} liveScore={currentScore} onPlayer={openPlayer} onComposition={() => setScreen("composition")} />
            )}
            {screen === "tv" && (snapshot ? <TvMode snapshot={snapshot} session={session} liveScore={currentScore} causerieRevision={causerieRevision} onExit={() => setScreen("kickoff")} /> : <NoDataView onImport={() => setScreen("import")} onBack={() => setScreen("kickoff")} />)}
            {screen === "guide" && <GuideView snapshot={snapshot} leagueConfigs={leagueConfigs} onNavigate={setScreen} />}
            {screen === "admin" && <AdministratorView agencyCode={session.agency.code} accessCode={session.accessCode} canEdit={session.agency.canImport} activeLeague={activeLeague} leagueConfigs={leagueConfigs} leagueConfigRevision={leagueConfigRevision} onLeagueConfigsChange={queueLeagueConfigSave} onLeagueConfigsReload={async () => {
              const state = await fetchSharedLeagueConfigs(session);
              setLeagueConfigs(state.configs);
              setLeagueConfigRevision(state.leagueConfigRevision);
              return state;
            }} onActiveLeagueChange={applyLeague} onScoreRulesSaved={()=>setScoreRefreshVersion(v=>v+1)} />}
            {screen === "import" && (
              <ImportView
                session={session}
                onImported={(next) => {
                  const requestId = ++snapshotRequestRef.current;
                  setStatusMessage("");
                  publishSnapshot(next);
                  setSelectedPlayer(next.players[0] ?? null);
                  setSnapshotLoading(true);
                  fetchSnapshot(session, activeLeagueConfig)
                    .then((activeLeagueSnapshot) => {
                      if (requestId === snapshotRequestRef.current) publishSnapshot(activeLeagueSnapshot);
                    })
                    .catch(() => {
                      // Keep the imported snapshot visible if the follow-up league rebuild fails.
                      if (requestId === snapshotRequestRef.current) publishSnapshot(next);
                    })
                    .finally(() => {
                      if (requestId === snapshotRequestRef.current) setSnapshotLoading(false);
                    });
                }}
                onOpenMatch={() => setScreen("match")}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}

async function fetchSnapshot(session: Session, criteria?: PerformanceCriteria): Promise<Snapshot> {
  const query = criteria
    ? `?${new URLSearchParams({
        zonageMinutes: String(criteria.zonageMinutes),
        loadingSeconds: String(criteria.loadingSeconds),
        unloadingSeconds: String(criteria.unloadingSeconds),
        scoreTargetPercent: String(criteria.scoreTargetPercent),
      })}`
    : "";
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/snapshot${query}`, {
    cache: "no-store",
    headers: { "x-access-code": session.accessCode },
  });
  const payload = await response.json();
  if (!response.ok) throw new ApiError(response.status, payload.message ?? "Le match n'a pas pu être chargé.");
  return payload.snapshot;
}

async function fetchAgencySyncState(session: Session, matchDate?: string): Promise<AgencySyncState> {
  const query = matchDate ? `?matchDate=${encodeURIComponent(matchDate)}` : "";
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/sync-state${query}`, {
    cache: "no-store",
    headers: { "x-access-code": session.accessCode },
  });
  const payload = await response.json();
  if (!response.ok) throw new ApiError(response.status, payload.message ?? "L'état de synchronisation n'a pas pu être chargé.");
  const { snapshotRevision, leagueConfigRevision, causerieRevision = null,
    scoreRulesRevision = null } = payload as AgencySyncState;
  if (
    (snapshotRevision !== null && typeof snapshotRevision !== "string") ||
    (leagueConfigRevision !== null && typeof leagueConfigRevision !== "string") ||
    (causerieRevision !== null && typeof causerieRevision !== "string") ||
    (scoreRulesRevision !== null && typeof scoreRulesRevision !== "string")
  ) {
    throw new Error("L'état de synchronisation reçu est invalide.");
  }
  return { snapshotRevision, leagueConfigRevision, causerieRevision, scoreRulesRevision };
}

type SharedLeagueConfigState = { configs: LeagueConfig[]; leagueConfigRevision: string | null };

async function fetchSharedLeagueConfigs(session: Session): Promise<SharedLeagueConfigState> {
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/league-configs`, {
    cache: "no-store",
    headers: { "x-access-code": session.accessCode },
  });
  const payload = await response.json();
  if (!response.ok) throw new ApiError(response.status, payload.message ?? "Les paramètres des ligues n'ont pas pu être chargés.");
  return { configs: mergeLeagueConfigs(payload.configs, session.agency.code), leagueConfigRevision: typeof payload.leagueConfigRevision === "string" ? payload.leagueConfigRevision : null };
}

async function saveSharedLeagueConfigs(session: Session, configs: LeagueConfig[], expectedRevision: string | null): Promise<SharedLeagueConfigState> {
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/league-configs`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "x-access-code": session.accessCode },
    body: JSON.stringify({ configs, expectedRevision }),
  });
  const payload = await response.json();
  if (!response.ok) throw new ApiError(response.status, payload.message ?? "Les paramètres des ligues n'ont pas pu être enregistrés.");
  return { configs: mergeLeagueConfigs(payload.configs, session.agency.code), leagueConfigRevision: payload.leagueConfigRevision };
}

function snapshotsHaveSameData(left: Snapshot | null, right: Snapshot): boolean {
  if (!left) return false;
  const comparable = (snapshot: Snapshot) => {
    const { importedAt: _importedAt, ...data } = snapshot;
    return data;
  };
  return JSON.stringify(comparable(left)) === JSON.stringify(comparable(right));
}

async function updateTimeRange(session: Session, start: string, end: string, criteria?: PerformanceCriteria): Promise<Snapshot> {
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/time-range`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-access-code": session.accessCode,
    },
    body: JSON.stringify({ start, end, criteria }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "La plage horaire n'a pas pu être actualisée.");
  return payload.snapshot;
}

async function updateTravelExclusion(session: Session, travelCode: string, excluded: boolean): Promise<Snapshot> {
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/travel-exclusions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-access-code": session.accessCode,
    },
    body: JSON.stringify({ travelCode, excluded }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "Le périmètre d'analyse n'a pas pu être actualisé.");
  if (!payload.snapshot || typeof payload.snapshot !== "object") {
    throw new Error("Le recalcul du périmètre n'a pas renvoyé de résultat exploitable.");
  }
  return payload.snapshot;
}

async function updateReceptionExclusion(session: Session, kind: "travel" | "client", code: string, excluded: boolean, reason: string): Promise<Snapshot> {
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/reception-exclusions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-access-code": session.accessCode },
    body: JSON.stringify({ kind, code, excluded, reason }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "Les exclusions de réception n'ont pas pu être enregistrées.");
  if (!payload.snapshot || typeof payload.snapshot !== "object") throw new Error("Le recalcul de réception a échoué.");
  return payload.snapshot;
}

async function updateLoadingExclusion(session: Session, code: string, excluded: boolean, reason: string): Promise<Snapshot> {
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/loading-exclusions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-access-code": session.accessCode },
    body: JSON.stringify({ code, excluded, reason }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "L'exclusion de chargement n'a pas pu être enregistrée.");
  if (!payload.snapshot || typeof payload.snapshot !== "object") throw new Error("Recalcul des KPI de chargement impossible.");
  return payload.snapshot;
}

async function fetchCompositionRange(session: Session, start: string, end: string): Promise<{ label: string; players: Player[] }> {
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/composition-range`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-access-code": session.accessCode,
    },
    body: JSON.stringify({ start, end }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "La sous-plage de composition n'a pas pu être chargée.");
  return { label: payload.range.label, players: payload.players };
}

async function fetchCauseriePlan(session: Session, snapshot: Snapshot): Promise<CauseriePlan | null> {
  const localPlan = readLocalCauseriePlan(snapshot);
  try {
    const response = await fetch(
      `/api/agencies/${encodeURIComponent(session.agency.code)}/causerie?matchDate=${encodeURIComponent(snapshot.match.date)}`,
      { headers: { "x-access-code": session.accessCode }, cache: "no-store" }
    );
    if (!response.ok) throw new Error("Causerie non disponible.");
    const payload = await response.json();
    return { ...(payload.plan ?? localPlan ?? buildEmptyCauseriePlan()), revision: payload.causerieRevision };
  } catch (error) {
    if (localPlan) return localPlan;
    throw error;
  }
}

/** Compare the operational content, not the browser-only revision or
 * updatedAt stamp. The download reads the real server revision every time. */
function sameCauserieContent(a: CauseriePlan, b: CauseriePlan): boolean {
  const signature = (raw: CauseriePlan) => {
    const p = normalizeCauseriePlan(raw);
    return JSON.stringify({
      team: p.team, manager: p.manager, attack: p.attack,
      midfield: p.midfield, defense: p.defense, attachments: p.attachments,
      coach: p.coach, mercato: p.mercato, mercatoProfiles: p.mercatoProfiles,
      redCards: p.redCards, visibleIndicators: p.visibleIndicators,
    });
  };
  return signature(a) === signature(b);
}

class CauserieConflictError extends Error {
  constructor(message: string, readonly serverPlan: CauseriePlan) { super(message); }
}

async function saveCauseriePlan(session: Session, snapshot: Snapshot, plan: CauseriePlan): Promise<CauseriePlan> {
  const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/causerie`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-access-code": session.accessCode,
    },
    body: JSON.stringify({
      matchDate: snapshot.match.date,
      // An unread draft can only create an absent plan; an existing plan
      // still fails the server's revision comparison with HTTP 409.
      expectedRevision: plan.revision ?? null,
      plan,
    }),
  });
  const payload = await response.json();
  if (response.status === 409) {
    throw new CauserieConflictError(payload.message, normalizeCauseriePlan({ ...(payload.plan ?? buildEmptyCauseriePlan()), revision: payload.causerieRevision }));
  }
  if (!response.ok) throw new ApiError(response.status, payload.message ?? "Causerie non enregistrée.");
  const savedPlan = payload.plan as CauseriePlan;
  if (!savedPlan || typeof savedPlan !== "object") {
    throw new Error("Le serveur a renvoyé une causerie invalide. Réessaie après actualisation.");
  }
  savedPlan.revision = payload.causerieRevision;
  const savedProfiles = savedPlan?.mercatoProfiles ?? {};
  const profileWasDropped = Object.entries(plan.mercatoProfiles ?? {}).some(([key, profile]) => savedProfiles[key] !== profile);
  if (profileWasDropped) {
    throw new Error("Le serveur n'a pas conservé les choix Femme/Homme. Tes choix restent dans le formulaire ; actualise le service puis réessaie.");
  }
  writeLocalCauseriePlan(snapshot, savedPlan);
  return savedPlan;
}

async function prepareCauserieImage(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Sélectionne une image PNG, JPG ou WebP.");
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const maxWidth = 1400;
    const maxHeight = 900;
    const scale = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    let quality = 0.78;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrl.length > 240_000 && quality > 0.46) {
      quality -= 0.08;
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }
    if (dataUrl.length > 260_000) throw new Error("Cette capture est trop lourde. Réduis sa taille puis réessaie.");
    return dataUrl;
  } finally {
    URL.revokeObjectURL(source);
  }
}

function LoginView({ onLogin, loading, message }: { onLogin: (agencyCode: string, accessCode: string) => void; loading: boolean; message: string }) {
  const [agencyCode, setAgencyCode] = useState("058");
  const [accessCode, setAccessCode] = useState("");
  const [agencies, setAgencies] = useState<Array<Pick<Agency, "code" | "name">>>([
    { code: "058", name: "Agen - 058" },
    { code: "01K", name: "Montpellier" },
    { code: "05R", name: "Toulouse" },
    { code: "04P", name: "Bordeaux" },
    { code: "R3A", name: "Lyon - R3A" },
    { code: "04H", name: "Brive - 04H" },
  ]);

  useEffect(() => {
    fetch("/api/agencies")
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("Agences indisponibles"))))
      .then((payload: { agencies?: Array<Pick<Agency, "code" | "name">> }) => {
        if (payload.agencies?.length) setAgencies(payload.agencies);
      })
      .catch(() => {
        // Keep the local list available if the public catalogue is temporarily unavailable.
      });
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    onLogin(agencyCode, accessCode);
  }

  return (
    <div className="login-page">
      <section className="login-panel">
        <div className="login-visual">
          <div className="stadium-light" />
          <div className="brand-block large">
            <div className="brand-mark">FC STEF</div>
            <div>
              <p>STEF</p>
              <h1>Match Center</h1>
            </div>
          </div>
          <h2>Le vestiaire privé de ton agence.</h2>
          <p>Dépose l'Excel actualisé, puis transforme le match du quai en lecture simple et actionnable.</p>
          <div className="login-signature" aria-label="Signature de réalisation">
            <span>Réalisé par</span>
            <strong>Arnaud Szymaniak</strong>
            <a href="mailto:arnaud.szymaniak@stef.com">Contact : arnaud.szymaniak@stef.com</a>
          </div>
        </div>
        <form className="login-form" onSubmit={submit}>
          <span className="eyebrow">Accès agence · <span>V2 — Pilote</span></span>
          <h2>Entrer dans le Match Center</h2>
          <label>
            Agence
            <select aria-label="Code agence" value={agencyCode} onChange={(event) => setAgencyCode(event.target.value)}>
              {agencies.map((agency) => (
                <option key={agency.code} value={agency.code}>
                  {agency.name}{agency.name.includes(agency.code) ? "" : ` - ${agency.code}`}
                </option>
              ))}
            </select>
          </label>
          <label>
            Code d'accès
            <input value={accessCode} onChange={(event) => setAccessCode(event.target.value)} autoComplete="off" type="password" />
          </label>
          {message && <p className="form-error">{message}</p>}
          <button className="primary-button" disabled={loading} type="submit">
            <Lock size={18} />
            {loading ? "Contrôle..." : "Accéder au match"}
          </button>
          <p className="helper-text">Mode pilote : accès réservé aux équipes autorisées.</p>
        </form>
      </section>
    </div>
  );
}

function TopBar({ snapshot, agency, activeLeague, onRefresh, onTimeRangeChange, loading, message }: { snapshot: Snapshot | null; agency: Agency; activeLeague: (typeof leagueOptions)[number]; onRefresh: () => void; onTimeRangeChange: (start: string, end: string) => Promise<void>; loading: boolean; message: string }) {
  const [start, setStart] = useState(snapshot?.match.periodStart ?? "13:00");
  const [end, setEnd] = useState(snapshot?.match.periodEnd ?? "22:30");
  const [savingRange, setSavingRange] = useState(false);
  const [rangeError, setRangeError] = useState("");

  useEffect(() => {
    setStart(snapshot?.match.periodStart ?? "13:00");
    setEnd(snapshot?.match.periodEnd ?? "22:30");
    setRangeError("");
  }, [snapshot?.match.periodStart, snapshot?.match.periodEnd]);

  async function submitTimeRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!start || !end || start === end) {
      setRangeError("Choisis un début et une fin valides, par pas de 30 minutes.");
      return;
    }
    setSavingRange(true);
    setRangeError("");
    try {
      await onTimeRangeChange(start, end);
    } catch (error) {
      setRangeError(error instanceof Error ? error.message : "La plage horaire n'a pas pu être actualisée.");
    } finally {
      setSavingRange(false);
    }
  }

  return (
    <header className="top-bar">
      <div>
        <p className="eyebrow">Espace agence</p>
        <h2>{agency.name}</h2>
      </div>
      <div className="top-actions">
        <div className={`top-league-badge ${activeLeague.tone}`} aria-label={`Ligue active : ${activeLeague.label}`}>
          <LeagueIcon leagueId={activeLeague.id} size={17} />
          <strong>{activeLeague.label}</strong>
        </div>
        {snapshot && (
          <form className="time-range-control" onSubmit={submitTimeRange}>
            <span><Clock3 size={15} /> Plage active</span>
            <small className="time-range-hint">pas de 30 min · fin incluse</small>
            <label>
              <span className="sr-only">Début</span>
              <select aria-label="Début" value={start} onChange={(event) => setStart(event.target.value)}>
                {halfHourClockOptions.map((time) => <option key={`start-${time}`} value={time}>{time}</option>)}
              </select>
            </label>
            <b>à</b>
            <label>
              <span className="sr-only">Fin</span>
              <select aria-label="Fin" value={end} onChange={(event) => setEnd(event.target.value)}>
                {halfHourClockOptions.map((time) => <option key={`end-${time}`} value={time}>{time}</option>)}
              </select>
            </label>
            <button className="secondary-button compact" type="submit" disabled={savingRange || loading}>
              {savingRange ? "Mise à jour..." : "Appliquer"}
            </button>
            {rangeError && <small className="time-range-error">{rangeError}</small>}
          </form>
        )}
        <span>{snapshot ? `Dernière actualisation : ${formatDateTime(snapshot.importedAt)}` : "Aucun match importé"}</span>
        <button className="secondary-button" type="button" onClick={onRefresh} disabled={loading}>
          <RefreshCw size={16} />
          {loading ? "Actualisation..." : "Actualiser"}
        </button>
      </div>
      {message && <div className="top-status-message" role="status" aria-live="polite">{message}</div>}
    </header>
  );
}

function LoadingView() {
  return (
    <section className="empty-state">
      <RefreshCw size={42} />
      <h2>Chargement du match</h2>
      <p>Le Match Center récupère la dernière feuille importée.</p>
    </section>
  );
}

function ActivePeriodBadge({ snapshot, className = "" }: { snapshot: Snapshot; className?: string }) {
  return (
    <span className={`active-period-badge ${className}`.trim()}>
      <Clock3 size={14} />
      Plage {snapshot.match.timeRangeLabel}
    </span>
  );
}

function NoDataView({ onImport, onBack }: { onImport: () => void; onBack?: () => void }) {
  return (
    <section className="empty-state">
      <FileSpreadsheet size={42} />
      <h2>Aucun match importé</h2>
      <p>Dépose l'Excel actualisé pour créer la première feuille de match de cette agence.</p>
      <button className="primary-button" type="button" onClick={onImport}>
        <Upload size={18} />
        Importer le match
      </button>
      {onBack && (
        <button className="secondary-button" type="button" onClick={onBack}>
          <ChevronLeft size={18} />
          Retour au coup d'envoi
        </button>
      )}
    </section>
  );
}

function Kickoff({ snapshot, onGo, onTv }: { snapshot: Snapshot | null; onGo: () => void; onTv: () => void }) {
  const [isKicking, setIsKicking] = useState(false);
  const kickoffTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (kickoffTimeoutRef.current) window.clearTimeout(kickoffTimeoutRef.current);
    };
  }, []);

  function launchMatch() {
    if (isKicking) return;
    if (!snapshot) {
      onGo();
      return;
    }
    setIsKicking(true);
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    kickoffTimeoutRef.current = window.setTimeout(onGo, reduceMotion ? 120 : 1120);
  }

  if (!snapshot) {
    return (
      <section className="kickoff-page no-data-kickoff">
        <div className="kickoff-stands top" aria-hidden="true">
          {Array.from({ length: 44 }).map((_, index) => <span key={`ready-top-${index}`} />)}
        </div>
        <div className="kickoff-stands bottom" aria-hidden="true">
          {Array.from({ length: 44 }).map((_, index) => <span key={`ready-bottom-${index}`} />)}
        </div>
        <header className="kickoff-header">
          <div>
            <p className="eyebrow">01 - Coup d'envoi</p>
            <h2>Le stade est prêt</h2>
            <span>Importe les données pour préparer le match.</span>
          </div>
        </header>
        <div className="kickoff-scoreboard">
          <span>STEF MATCH CENTER</span>
          <strong>Match à préparer</strong>
          <small>Aucun fichier importé</small>
        </div>
        <div className="kickoff-layout">
          <div className="kickoff-field-shell">
            <div className="kickoff-tunnel" aria-hidden="true">
              <span />
              <span />
            </div>
            <div className="kickoff-pitch no-match" aria-label="Terrain de coup d'envoi">
              <div className="kickoff-half-line" aria-hidden="true" />
              <div className="kickoff-goal top" aria-hidden="true" />
              <div className="kickoff-goal bottom" aria-hidden="true" />
              <div className="kickoff-penalty-box top" aria-hidden="true" />
              <div className="kickoff-penalty-box bottom" aria-hidden="true" />
              <div className="kickoff-goal-box top" aria-hidden="true" />
              <div className="kickoff-goal-box bottom" aria-hidden="true" />
              <div className="kickoff-penalty-spot top" aria-hidden="true" />
              <div className="kickoff-penalty-spot bottom" aria-hidden="true" />
              <div className="kickoff-center-circle" aria-hidden="true" />
              <div className="kickoff-center-spot" aria-hidden="true" />
              <button className="kickoff-ball" type="button" onClick={launchMatch} aria-label="Importer le match">
                <span />
              </button>
              <button className="primary-button kickoff-cta" type="button" onClick={launchMatch}>
                <Upload size={18} />
                Importer le match
              </button>
            </div>
          </div>
          <aside className="kickoff-context-panel">
            <span>Vestiaire</span>
            <strong>Le match n'est pas encore chargé.</strong>
            <p>Dépose l'Excel actualisé pour créer la feuille de match de cette agence.</p>
          </aside>
        </div>
      </section>
    );
  }

  const kickoff = kickoffState(snapshot);
  const launchLabel = isKicking ? "Coup d'envoi..." : kickoff.cta;
  const scoreboardState = isKicking || kickoff.tone === "live" ? "MATCH EN COURS" : "MATCH PRÊT";

  return (
    <section className={`kickoff-page ${kickoff.tone} ${isKicking ? "is-kicking" : ""}`}>
      <div className="kickoff-stands top" aria-hidden="true">
        {Array.from({ length: 44 }).map((_, index) => <span key={`kick-top-${index}`} />)}
      </div>
      <div className="kickoff-stands bottom" aria-hidden="true">
        {Array.from({ length: 44 }).map((_, index) => <span key={`kick-bottom-${index}`} />)}
      </div>

      <header className="kickoff-header">
        <div>
          <p className="eyebrow">01 - Coup d'envoi</p>
          <h2>{kickoff.title}</h2>
          <span>Dernière actualisation : {formatDateTime(snapshot.importedAt)}</span>
        </div>
        <div className="kickoff-header-actions">
          <button className="secondary-on-dark" type="button" onClick={onTv}>
            <Eye size={18} />
            BRIEF ÉQUIPE
          </button>
        </div>
      </header>

      <div className="kickoff-scoreboard">
        <span>STEF MATCH CENTER</span>
        <strong>{scoreboardState}</strong>
        <small>{snapshot.agency.name} - {formatDate(snapshot.match.lastOperation ?? snapshot.match.date)} - {snapshot.match.timeRangeLabel}</small>
      </div>

      <div className="kickoff-layout">
        <div className="kickoff-field-shell">
          <div className="kickoff-tunnel" aria-hidden="true">
            <span />
            <span />
          </div>
          <div className="kickoff-pitch" aria-label="Terrain de coup d'envoi">
            <div className="kickoff-half-line" aria-hidden="true" />
            <div className="kickoff-goal top" aria-hidden="true" />
            <div className="kickoff-goal bottom" aria-hidden="true" />
            <div className="kickoff-penalty-box top" aria-hidden="true" />
            <div className="kickoff-penalty-box bottom" aria-hidden="true" />
            <div className="kickoff-goal-box top" aria-hidden="true" />
            <div className="kickoff-goal-box bottom" aria-hidden="true" />
            <div className="kickoff-penalty-spot top" aria-hidden="true" />
            <div className="kickoff-penalty-spot bottom" aria-hidden="true" />
            <div className="kickoff-center-circle" aria-hidden="true" />
            <div className="kickoff-center-spot" aria-hidden="true" />
            <div className="kickoff-players" aria-hidden="true">
              {kickoffScenePlayers.map((player) => (
                <span
                  className={`kickoff-player-token ${player.team} ${player.keeper ? "keeper" : ""} ${player.starter ? "starter" : ""}`}
                  key={player.id}
                  style={{
                    "--x": `${player.x}%`,
                    "--y": `${player.y}%`,
                    "--dx": `${player.dx}px`,
                    "--dy": `${player.dy}px`,
                  } as CSSProperties}
                >
                  <i />
                </span>
              ))}
            </div>
            <button className="kickoff-ball" type="button" onClick={launchMatch} disabled={isKicking} aria-label={kickoff.cta}>
              <span />
            </button>
            <button className="primary-button kickoff-cta" type="button" onClick={launchMatch} disabled={isKicking}>
              <CirclePlay size={18} />
              {isKicking ? launchLabel : "Cliquer pour donner le coup d'envoi"}
            </button>
          </div>
        </div>

        <aside className="kickoff-context-panel">
          <div className="kickoff-status-card">
            <span>Statut du match</span>
            <strong>{kickoff.statusLabel}</strong>
            <p>{kickoff.detail}</p>
          </div>

          <div className="kickoff-context-grid">
            <div>
              <span>Site</span>
              <strong>{snapshot.agency.name}</strong>
            </div>
            <div>
              <span>Équipe alignée</span>
              <strong>{snapshot.summary.players} joueurs actifs</strong>
            </div>
            <div>
              <span>Plage horaire</span>
              <strong>{snapshot.match.timeRangeLabel}</strong>
            </div>
            <div>
              <span>Volume préparé</span>
              <strong>{formatNumber(snapshot.summary.positions)} positions</strong>
            </div>
          </div>

          <button className="secondary-on-dark kickoff-secondary" type="button" onClick={onTv}>
            <Eye size={18} />
            Préparer le brief équipe
          </button>
        </aside>
      </div>
    </section>
  );
}

function MatchSheet({ snapshot, session, causerieRevision, activeLeague, liveScore, scoreLoadError, onPlayer, onCoach, onComposition, onTravelExclusionChange, onReceptionExclusionChange, onLoadingExclusionChange }: { snapshot: Snapshot; session: Session; causerieRevision: string | null; activeLeague: LeagueId; liveScore: ActiveScoreState | null; scoreLoadError: string; onPlayer: (player: Player) => void; onCoach: () => void; onComposition: () => void; onTravelExclusionChange: (travelCode: string, excluded: boolean) => Promise<void>; onReceptionExclusionChange: ReceptionExclusionChange; onLoadingExclusionChange: LoadingExclusionChange }) {
  const [celebrationMode, setCelebrationMode] = useState(false);
  const [thresholdPulse, setThresholdPulse] = useState(false);
  const [editingKpis, setEditingKpis] = useState(false);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [pdfExportError, setPdfExportError] = useState<string | null>(null);
  const [pdfExportNotice, setPdfExportNotice] = useState<string | null>(null);
  const [pdfProfile, setPdfProfile] = useState<PdfProfile | null>(null);
  const [pdfProfileRevision, setPdfProfileRevision] = useState<string | null>(null);
  const [pdfSettingsOpen, setPdfSettingsOpen] = useState(false);
  const [pdfSettingsDraft, setPdfSettingsDraft] = useState<PdfProfile | null>(null);
  const [pdfSettingsSaving, setPdfSettingsSaving] = useState(false);
  const [pdfSettingsError, setPdfSettingsError] = useState<string | null>(null);
  const [kpiCopy, setKpiCopy] = useState<MatchKpiCopy>(() => loadMatchKpiCopy(snapshot));
  const [savedKpiCopy, setSavedKpiCopy] = useState<MatchKpiCopy>(kpiCopy);
  const [mercatoPlan, setMercatoPlan] = useState<{ key: string; plan: CauseriePlan | null } | null>(null);
  const [indicatorSettingsOpen, setIndicatorSettingsOpen] = useState(false);
  const [indicatorSettingsDraft, setIndicatorSettingsDraft] = useState<string[]>(() => [...BRIEF_INDICATOR_IDS]);
  const [indicatorSettingsSaving, setIndicatorSettingsSaving] = useState(false);
  const [indicatorSettingsFeedback, setIndicatorSettingsFeedback] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [slideDirection, setSlideDirection] = useState<"next" | "previous">("next");
  const [pendingTravelCode, setPendingTravelCode] = useState<string | null>(null);
  const [pendingReceptionCode, setPendingReceptionCode] = useState<string | null>(null);
  const [pendingLoadingCode, setPendingLoadingCode] = useState<string | null>(null);
  const slideViewportRef = useRef<HTMLDivElement | null>(null);
  const indicatorDialogRef = useRef<HTMLDivElement | null>(null);
  const slideTouchStart = useRef<{ x: number; y: number } | null>(null);
  const slideLabels = ["Coup de sifflet final", "Cérémonie des performances", "Statistiques du match", "Brief équipe"];
  const mercatoPlanKey = `${session.agency.code}:${snapshot.match.date}:${snapshot.importedAt}`;
  const mercatoText = mercatoPlan?.key === mercatoPlanKey ? mercatoPlan.plan?.mercato ?? "" : null;
  const mercatoProfiles = mercatoPlan?.key === mercatoPlanKey ? mercatoPlan.plan?.mercatoProfiles ?? {} : {};
  const redCards = mercatoPlan?.key === mercatoPlanKey ? mercatoPlan.plan?.redCards ?? "" : "";
  const briefIndicatorIds = mercatoPlan?.key === mercatoPlanKey ? mercatoPlan.plan?.visibleIndicators : undefined;
  const indicatorSettingsReady = mercatoPlan?.key === mercatoPlanKey;
  const pdfAvailableIndicatorIds = normalizeBriefIndicators(briefIndicatorIds);
  // With fewer than four visible cards, print all available cards rather than
  // forcing an agency to re-enable indicators it intentionally hid.
  const pdfMinimumIndicators = Math.min(4, pdfAvailableIndicatorIds.length);

  const leagueConfig = readLeagueConfig(snapshot.agency.code, activeLeague);
  const footballScore = buildFootballScore(snapshot,
    snapshot.performanceCriteria?.scoreTargetPercent ?? leagueConfig.scoreTargetPercent, liveScore);
  // One source of truth: only configured scoring KPIs occupy the scoreboard.
  // Keep all available values even when another selected KPI is missing.
  const scoreCards=liveScore?.preview.indicators??[];
  const scoreExplanations: Record<string, string> = {
    passRate: `Objectif zonage : ${snapshot.performanceCriteria?.zonageMinutes ?? leagueConfig.zonageMinutes} min ou moins`,
    loadingPercent: `Voyages chargés en ${formatReadableDuration(snapshot.performanceCriteria?.loadingSeconds ?? leagueConfig.loadingSeconds)} ou moins par position`,
    unloadingPercent: `Voyages réceptionnés en ${formatReadableDuration(snapshot.performanceCriteria?.unloadingSeconds ?? leagueConfig.unloadingSeconds)} ou moins par position`,
    possessionPercent: "Positions zonées",
    arrivalPunctuality: "Ponctualité arrivage · PDF 106J",
    departurePunctuality: "Ponctualité départ · PDF 106J",
    destinationPunctuality: "Ponctualité destination · PDF 106J",
    temperatureReturn: "Température retour ramasse · PDF 106J",
  };
  const scoreToCarouselId:Record<string,string>={
    arrivalPunctuality:"arrival",
    departurePunctuality:"departure",
    destinationPunctuality:"destination",
    temperatureReturn:"temperature",
  };
  // A card returns to the carousel when its KPI is deselected, provided the
  // user's independently saved carousel selection permits that card.
  const scoreCarouselIds=new Set(scoreCards
    .map(rule=>scoreToCarouselId[rule.id]).filter((id):id is string=>Boolean(id)));
  const carouselVisibleIds=normalizeBriefIndicators(briefIndicatorIds)
    .filter(id=>!scoreCarouselIds.has(id));
  const thresholdReached = footballScore.available && footballScore.goalsFor > footballScore.goalsAgainst;
  const outcome = matchCeremonyOutcome(footballScore);
  const teamMotivation = teamMotivationMessage(footballScore);
  const awards = reorderMatchSheetAwards(buildAwardItems(snapshot));
  const playersByName = new Map(snapshot.players.map((player) => [player.name, player]));
  const jerseyNumbers = buildJerseyNumbers(snapshot.players);

  useEffect(() => {
    document.body.classList.toggle("match-celebration-active", celebrationMode);
    return () => document.body.classList.remove("match-celebration-active");
  }, [celebrationMode]);

  useEffect(() => {
    let cancelled = false;
    fetchCauseriePlan(session, snapshot)
      .then((plan) => {
        if (!cancelled) setMercatoPlan({ key: mercatoPlanKey, plan: plan ? normalizeCauseriePlan(plan) : null });
      })
      .catch(() => {
        if (!cancelled) setMercatoPlan({ key: mercatoPlanKey, plan: null });
      });
    return () => {
      cancelled = true;
    };
  }, [mercatoPlanKey, session, snapshot, causerieRevision]);


  useEffect(() => {
    let cancelled = false;
    setPdfProfile(null);
    setPdfProfileRevision(null);
    setPdfSettingsOpen(false);
    setPdfSettingsDraft(null);
    fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/export/profile`, {
      cache: "no-store", headers: { "x-access-code": session.accessCode },
    }).then(async response => {
      if (!response.ok) throw new Error("Impossible de charger la personnalisation du PDF.");
      return response.json() as Promise<PdfProfileResponse>;
    }).then(state => {
      if (!cancelled) {
        setPdfProfile(state.profile);
        setPdfProfileRevision(state.profileRevision);
      }
    }).catch(error => {
      if (!cancelled) setPdfExportError(error instanceof Error ? error.message : "Profil PDF indisponible.");
    });
    return () => { cancelled = true; };
  }, [mercatoPlanKey, session.agency.code, session.accessCode]);

  function openPdfSettings() {
    if (!pdfProfile || !indicatorSettingsReady || !session.agency.canImport) return;
    const brief = pdfProfile.dailyBrief.matchDate === snapshot.match.date
      ? pdfProfile.dailyBrief
      : { matchDate: snapshot.match.date, safety: "", priorities: "", attack: "", midfield: "", defense: "", decisions: "" };
    const selected = pdfProfile.indicatorIds.filter(id => pdfAvailableIndicatorIds.includes(id));
    const filled = [...selected, ...pdfAvailableIndicatorIds.filter(id => !selected.includes(id))]
      .slice(0, Math.max(pdfMinimumIndicators, selected.length));
    setPdfSettingsDraft({ ...pdfProfile, indicatorIds: filled, dailyBrief: { ...brief } });
    setPdfSettingsError(null);
    setPdfSettingsOpen(true);
  }

  async function savePdfSettings(exportImmediately = false) {
    if (!pdfSettingsDraft || !session.agency.canImport || pdfSettingsSaving) return;
    if (pdfSettingsDraft.indicatorIds.length < pdfMinimumIndicators || pdfSettingsDraft.indicatorIds.length > 6) {
      setPdfSettingsError(`Sélectionne entre ${pdfMinimumIndicators} et 6 KPI complémentaires.`);
      return;
    }
    setPdfSettingsSaving(true);
    setPdfSettingsError(null);
    try {
      const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/export/profile`, {
        method: "PUT", cache: "no-store",
        headers: { "Content-Type": "application/json", "x-access-code": session.accessCode },
        body: JSON.stringify({ profile: pdfSettingsDraft, expectedRevision: pdfProfileRevision }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.message ?? "Impossible d'enregistrer le profil PDF.");
      }
      const result = await response.json() as PdfProfileResponse;
      setPdfProfile(result.profile);
      setPdfProfileRevision(result.profileRevision);
      setPdfSettingsOpen(false);
      setPdfSettingsDraft(null);
      if (exportImmediately) await downloadMatchPdf(result);
    } catch (error) {
      setPdfSettingsError(error instanceof Error ? error.message : "Enregistrement du profil impossible.");
    } finally {
      setPdfSettingsSaving(false);
    }
  }

  useEffect(() => {
    if (!celebrationMode || !indicatorSettingsOpen) return;
    const previouslyFocused = document.activeElement;
    indicatorDialogRef.current?.querySelector<HTMLElement>(".match-indicator-settings-options input:not(:disabled)")?.focus();
    return () => {
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, [celebrationMode, indicatorSettingsOpen]);

  // Confirmation is transient on the presentation screen, so no banner remains
  // over the score after the settings dialog has closed.
  useEffect(() => {
    if (!celebrationMode || indicatorSettingsOpen || !indicatorSettingsFeedback) return;
    const timeout = window.setTimeout(() => setIndicatorSettingsFeedback(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [celebrationMode, indicatorSettingsOpen, indicatorSettingsFeedback]);

  function closeIndicatorSettings() {
    if (indicatorSettingsSaving) return;
    setIndicatorSettingsOpen(false);
    setIndicatorSettingsFeedback(null);
  }

  function toggleIndicatorSettings() {
    if (indicatorSettingsOpen) closeIndicatorSettings();
    else openIndicatorSettings();
  }

  function handleIndicatorDialogKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeIndicatorSettings();
      return;
    }
    if (event.key !== "Tab") return;
    const dialog = indicatorDialogRef.current;
    if (!dialog) return;
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])"))
      .filter(element => element.getClientRects().length > 0);
    if (!controls.length) return;
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function openIndicatorSettings() {
    if (!indicatorSettingsReady || !session.agency.canImport) return;
    setIndicatorSettingsDraft(normalizeBriefIndicators(briefIndicatorIds));
    setIndicatorSettingsFeedback(null);
    setIndicatorSettingsOpen(true);
  }

  async function saveIndicatorSettings() {
    if (!indicatorSettingsReady || !session.agency.canImport || indicatorSettingsSaving) return;
    setIndicatorSettingsSaving(true);
    setIndicatorSettingsFeedback(null);
    try {
      // Read the freshest revision so this action cannot overwrite other
      // causerie sections (Mercato, coach notes, captures or team brief).
      const latest = await fetchCauseriePlan(session, snapshot);
      const base = normalizeCauseriePlan(latest ?? buildEmptyCauseriePlan());
      const next: CauseriePlan = {
        ...base,
        visibleIndicators: normalizeBriefIndicators(indicatorSettingsDraft),
        updatedAt: new Date().toISOString(),
      };
      const saved = normalizeCauseriePlan(await saveCauseriePlan(session, snapshot, next));
      setMercatoPlan({ key: mercatoPlanKey, plan: saved });
      setIndicatorSettingsDraft(saved.visibleIndicators);
      setIndicatorSettingsOpen(false);
      setIndicatorSettingsFeedback({ tone: "success", message: "Affichage du carrousel enregistré pour ce match." });
    } catch (error) {
      const message = error instanceof CauserieConflictError
        ? "Le brief a été modifié ailleurs. Annule puis rouvre ce réglage pour repartir de sa dernière version."
        : error instanceof Error ? error.message : "Impossible d'enregistrer la personnalisation.";
      setIndicatorSettingsFeedback({ tone: "error", message });
    } finally {
      setIndicatorSettingsSaving(false);
    }
  }

  useEffect(() => {
    if (!thresholdReached) return;
    setThresholdPulse(true);
    const timer = window.setTimeout(() => setThresholdPulse(false), 3200);
    return () => window.clearTimeout(timer);
  }, [footballScore.goalsFor, footballScore.goalsAgainst, footballScore.available, thresholdReached]);

  useEffect(() => {
    slideViewportRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [activeSlide]);

  async function downloadMatchPdf(updated?: PdfProfileResponse) {
    if (pdfExporting) return;
    setPdfExporting(true);
    setPdfExportError(null);
    setPdfExportNotice(null);
    try {
      if (!(updated?.profile ?? pdfProfile)) throw new Error("La personnalisation du PDF n'est pas chargée. Actualise le MATCH.");
      if (!indicatorSettingsReady) {
        throw new Error("Le brief équipe est en cours de chargement. Réessaie après actualisation.");
      }
      if (!liveScore) {
        throw new Error(scoreLoadError || "Le score est en cours de synchronisation. Actualise le MATCH avant l'export.");
      }
      // Never infer persistence from the browser's cached Causerie object.
      // The server's dated brief and its revision are authoritative.
      const plan = mercatoPlan?.key === mercatoPlanKey ? mercatoPlan.plan : null;
      const briefResponse = await fetch(
        `/api/agencies/${encodeURIComponent(session.agency.code)}/causerie?matchDate=${encodeURIComponent(snapshot.match.date)}`,
        { cache: "no-store", headers: { "x-access-code": session.accessCode } },
      );
      if (!briefResponse.ok) {
        throw new Error("Impossible de vérifier le brief enregistré sur le serveur. Réessaie lorsque la connexion est disponible.");
      }
      const serverBrief = await briefResponse.json() as {
        plan: CauseriePlan | null; causerieRevision: string | null;
      };
      const currentRevision = serverBrief.causerieRevision ?? "";
      const localContent = Boolean(plan && hasManualCauserieContent(plan, snapshot));
      const needsLocalWarning = Boolean(localContent && (
        !serverBrief.plan || !sameCauserieContent(plan!, normalizeCauseriePlan(serverBrief.plan))));
      if (needsLocalWarning) {
        const proceed = window.confirm(
          "Le BRIEF affiché sur ce poste diffère de la version enregistrée en ligne. "
          + "Le PDF utilisera uniquement le brief serveur et les synthèses PDF enregistrées, "
          + "sans inclure les modifications locales. Continuer le téléchargement ?",
        );
        if (!proceed) {
          throw new Error("Export annulé : enregistre d'abord le BRIEF ÉQUIPE sur le serveur ou utilise les synthèses papier.");
        }
        setPdfExportNotice("Le PDF utilise la version du brief enregistrée en ligne, et non les modifications locales.");
      } else if (serverBrief.plan && (!plan?.revision || plan.revision !== currentRevision)) {
        setMercatoPlan({ key: mercatoPlanKey,
          plan: normalizeCauseriePlan({ ...serverBrief.plan, revision: currentRevision }) });
      }
      const params = new URLSearchParams({
        leagueId: activeLeague,
        matchDate: snapshot.match.date,
        importedAt: snapshot.importedAt,
        causerieRevision: currentRevision,
        pdfProfileRevision: updated?.profileRevision ?? pdfProfileRevision ?? "",
        scoreRulesRevision: liveScore.scoreRulesRevision ?? "",
        zonageMinutes: String(snapshot.performanceCriteria?.zonageMinutes ?? ""),
        loadingSeconds: String(snapshot.performanceCriteria?.loadingSeconds ?? ""),
        unloadingSeconds: String(snapshot.performanceCriteria?.unloadingSeconds ?? ""),
        scoreTargetPercent: String(snapshot.performanceCriteria?.scoreTargetPercent ?? ""),
      });
      if (/^(?:[0-9]|[1-9][0-9])$/.test(savedKpiCopy.injuriesValue.trim())) {
        params.set("injuries", savedKpiCopy.injuriesValue.trim());
      }
      if (/^[1-9][0-9]{0,5}$/.test(savedKpiCopy.expectedPlayersValue.trim())) {
        params.set("expectedPlayers", savedKpiCopy.expectedPlayersValue.trim());
      }
      const response = await fetch(
        `/api/agencies/${encodeURIComponent(session.agency.code)}/export/match.pdf?${params}`,
        { cache: "no-store", headers: { "x-access-code": session.accessCode } },
      );
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        const reason = new Error(payload?.message ?? "L'export PDF a échoué.") as Error & { status?: number };
        reason.status = response.status;
        throw reason;
      }
      if (!response.headers.get("Content-Type")?.includes("application/pdf")) {
        throw new Error("La réponse du serveur n'est pas un PDF.");
      }
      const pdf = await response.blob();
      const url = URL.createObjectURL(pdf);
      const link = document.createElement("a");
      link.href = url;
      link.download = `STEF_MATCH_${session.agency.code}_${snapshot.match.date}_${activeLeague}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible de télécharger le MATCH.";
      setPdfExportError(message);
      if ((error as Error & { status?: number })?.status === 422
        && /rubrique|synthèse/i.test(message) && session.agency.canImport) {
        const saved = updated?.profile ?? pdfProfile;
        if (saved) {
          const brief = saved.dailyBrief.matchDate === snapshot.match.date ? saved.dailyBrief
            : { matchDate: snapshot.match.date, safety: "", priorities: "", attack: "", midfield: "", defense: "", decisions: "" };
          setPdfSettingsDraft({ ...saved, indicatorIds: [...saved.indicatorIds], dailyBrief: { ...brief } });
          setPdfSettingsError(message);
          setPdfSettingsOpen(true);
        }
      }
    } finally {
      setPdfExporting(false);
    }
  }

  function moveSlide(nextIndex: number) {
    const next = Math.max(0, Math.min(slideLabels.length - 1, nextIndex));
    if (next !== activeSlide) setSlideDirection(next > activeSlide ? "next" : "previous");
    setActiveSlide(next);
  }

  function handleSlideKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!(event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End")) return;
    const target = event.target;
    if (target instanceof Element && target.closest("button, input, textarea, select, [contenteditable='true'], .match-indicators, .operational-charts-carousel")) return;
    event.preventDefault();
    moveSlide(event.key === "Home" ? 0 : event.key === "End" ? slideLabels.length - 1 : activeSlide + (event.key === "ArrowRight" ? 1 : -1));
  }

  async function handleReceptionExclusionChange(kind: "travel" | "client", code: string, excluded: boolean, reason: string) {
    setPendingReceptionCode(kind + ":" + code);
    try {
      await onReceptionExclusionChange(kind, code, excluded, reason);
    } finally {
      setPendingReceptionCode(null);
    }
  }

  async function handleLoadingExclusionChange(code: string, excluded: boolean, reason: string) {
    setPendingLoadingCode(code);
    try {
      await onLoadingExclusionChange(code, excluded, reason);
    } finally {
      setPendingLoadingCode(null);
    }
  }

  function handleSlideTouchStart(event: ReactTouchEvent<HTMLDivElement>) {
    const target = event.target;
    if (target instanceof Element && target.closest(".match-indicators, .operational-charts-carousel, input, textarea, select, [contenteditable='true']")) return;
    const touch = event.touches[0];
    if (touch) slideTouchStart.current = { x: touch.clientX, y: touch.clientY };
  }

  function handleSlideTouchEnd(event: ReactTouchEvent<HTMLDivElement>) {
    const start = slideTouchStart.current;
    slideTouchStart.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    if (Math.abs(deltaX) < 56 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return;
    moveSlide(activeSlide + (deltaX < 0 ? 1 : -1));
  }

  async function handleTravelExclusionChange(travelCode: string, excluded: boolean) {
    setPendingTravelCode(travelCode);
    try {
      await onTravelExclusionChange(travelCode, excluded);
    } finally {
      setPendingTravelCode(null);
    }
  }

  const slideClass = (index: number) => `match-slide-panel ${activeSlide === index ? `is-active is-enter-${slideDirection}` : index < activeSlide ? "is-before" : "is-after"}`;

  // One editor serves the normal sheet and the presentation dialog.
  const indicatorSettingsEditor = session.agency.canImport && (indicatorSettingsOpen || indicatorSettingsFeedback) ? (
            <div className="match-indicator-settings">
              {indicatorSettingsOpen && (
                <div id="match-indicator-settings-panel" className="match-indicator-settings-panel" role="group" aria-label="Personnalisation des dix cartes du carrousel">
                  <p>Choisis les cartes à conserver dans « Le collectif en chiffres ».
                    Les indicateurs utilisés dans le score passent automatiquement dans les bulles du MATCH ;
                    leur préférence est conservée ici pour un éventuel retour au carrousel.</p>
                  <div className="match-indicator-settings-options">
                    {BRIEF_INDICATOR_OPTIONS.map(([id, label]) => (
                      <label key={id}>
                        <input
                          type="checkbox"
                          checked={indicatorSettingsDraft.includes(id)}
                          disabled={indicatorSettingsSaving || (indicatorSettingsDraft.length === 1 && indicatorSettingsDraft.includes(id))}
                          onChange={(event) => setIndicatorSettingsDraft((current) => normalizeBriefIndicators(
                            event.target.checked ? [...current, id] : current.filter((item) => item !== id)
                          ))}
                        />
                        <span>{label}</span>
                        {scoreCarouselIds.has(id) && <small className="match-indicator-score-transfer">
                          Dans le score · masqué du carrousel
                        </small>}
                      </label>
                    ))}
                  </div>
                  <div className="match-indicator-settings-actions">
                    <button type="button" className="secondary-button compact" disabled={indicatorSettingsSaving}
                      onClick={() => setIndicatorSettingsDraft([...BRIEF_INDICATOR_IDS])}>
                      Tout afficher
                    </button>
                    <button type="button" className="secondary-button compact" disabled={indicatorSettingsSaving}
                      onClick={() => { setIndicatorSettingsOpen(false); setIndicatorSettingsFeedback(null); }}>
                      Annuler
                    </button>
                    <button type="button" className="primary-button compact" disabled={indicatorSettingsSaving}
                      onClick={saveIndicatorSettings}>
                      <Save size={15} /> {indicatorSettingsSaving ? "Enregistrement..." : "Enregistrer l'affichage"}
                    </button>
                  </div>
                </div>
              )}
              {indicatorSettingsFeedback && (
                <p className={`match-indicator-settings-feedback is-${indicatorSettingsFeedback.tone}`}
                  role={indicatorSettingsFeedback.tone === "error" ? "alert" : "status"}>
                  {indicatorSettingsFeedback.message}
                </p>
              )}
            </div>
  ) : null;

  return (
    <div className={`${celebrationMode ? "match-page is-celebration-mode" : "match-page"} ${outcome.tone} ${thresholdReached ? "is-threshold-reached" : ""} ${thresholdPulse ? "is-threshold-pulse" : ""}`}>
      <nav className="match-carousel-navigation" aria-label="Navigation de la feuille de match">
        <div className="match-carousel-heading">
          <span>FEUILLE DE MATCH</span>
          <strong aria-live="polite">{slideLabels[activeSlide]}</strong>
          <div className="match-pdf-actions">
          {session.agency.canImport && (
            <button className="match-pdf-export-button" type="button"
              aria-label="Personnaliser l'export PDF"
              disabled={!pdfProfile || !indicatorSettingsReady || pdfExporting}
              onClick={openPdfSettings}>
              <Settings2 size={15} aria-hidden="true" />
              Personnaliser le PDF
            </button>
          )}
          <button className="match-pdf-export-button" type="button"
            aria-label="Exporter le MATCH en PDF" disabled={pdfExporting || editingKpis}
            title={editingKpis ? "Enregistre les chiffres avant l\u0027export." : "Exporter le MATCH en PDF"}
            onClick={() => void downloadMatchPdf()}>
            <Download size={15} aria-hidden="true" />
            {pdfExporting ? "Génération du PDF..." : "Exporter le MATCH en PDF"}
          </button>
          </div>
          {pdfExportError && <small className="match-pdf-export-error" role="alert">{pdfExportError}</small>}
          {pdfExportNotice && <small className="match-pdf-export-notice" role="status">{pdfExportNotice}</small>}

          {pdfSettingsOpen && pdfSettingsDraft && createPortal(
            <div className="match-pdf-modal-backdrop">
              <section className="match-pdf-modal" role="dialog" aria-modal="true"
                aria-label="Personnaliser l'export PDF"
                onKeyDown={(event) => { if (event.key === "Escape" && !pdfSettingsSaving) setPdfSettingsOpen(false); }}>
                <div className="match-pdf-modal-head">
                  <div><h2>Personnaliser l'export PDF</h2><p>2 pages maximum · Choix indépendant de l'affichage du MATCH</p></div>
                  <button className="secondary-button compact" type="button" disabled={pdfSettingsSaving}
                    aria-label="Fermer la personnalisation PDF" onClick={() => setPdfSettingsOpen(false)}>Fermer</button>
                </div>
                <h3>KPI complémentaires (4 à 6)</h3>
                <p>Choisis de 4 à 6 KPI parmi ceux visibles dans le MATCH. Si moins de 4 sont activés sur le site, l'export reprend tous ceux disponibles.</p>
                <div className="match-pdf-kpi-list">
                  {BRIEF_INDICATOR_OPTIONS.map(([id, label]) => {
                    const visible = normalizeBriefIndicators(briefIndicatorIds).includes(id);
                    const checked = pdfSettingsDraft.indicatorIds.includes(id);
                    return <label key={id}>
                      <input type="checkbox" checked={checked}
                        disabled={(!visible && !checked) || (!checked && pdfSettingsDraft.indicatorIds.length >= 6)}
                        onChange={(event) => setPdfSettingsDraft(current => current ? {
                          ...current, indicatorIds: event.target.checked ? [...current.indicatorIds, id]
                            : current.indicatorIds.filter(value => value !== id),
                        } : null)} />
                      <span>{label}{!visible ? " (masqué dans le MATCH)" : ""}</span>
                    </label>;
                  })}
                </div>
                <label className="match-pdf-chart-picker">Graphique opérationnel prioritaire
                  <select value={pdfSettingsDraft.chartId}
                    onChange={(event) => setPdfSettingsDraft(current => current ? { ...current, chartId: event.target.value } : null)}>
                    {PDF_CHART_OPTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </label>
                <h3>Synthèse papier du {snapshot.match.date}</h3>
                <p>Les textes du Brief équipe sont repris automatiquement. Si une rubrique contient uniquement des captures d’écran, sa synthèse papier devient obligatoire : les images ne sont pas interprétées ni insérées dans le PDF.</p>
                <div className="match-pdf-brief-list">
                  {PDF_BRIEF_OPTIONS.map(([field, label, max]) => {
                    const zone = field === "attack" || field === "midfield" || field === "defense" ? field : null;
                    const plan = mercatoPlan?.key === mercatoPlanKey ? mercatoPlan.plan : null;
                    const captures = zone ? (plan?.attachments?.[zone]?.length ?? 0) : 0;
                    const sourceTextPresent = zone ? (plan?.[zone] ?? []).some(value => value.trim().length > 0) : true;
                    const needsSummary = captures > 0 && !sourceTextPresent;
                    return <label key={field}>{label}
                      {captures > 0 && (
                        <small className={needsSummary ? "match-pdf-brief-warning" : "match-pdf-brief-note"}>
                          {needsSummary
                            ? `${captures} capture(s), aucun texte : synthèse obligatoire pour pouvoir exporter.`
                            : `${captures} capture(s) conservée(s) sur le site : seul le texte sera imprimé.`}
                        </small>
                      )}
                      <textarea rows={2} maxLength={max} required={needsSummary}
                        aria-invalid={needsSummary && !pdfSettingsDraft.dailyBrief[field].trim()}
                        value={pdfSettingsDraft.dailyBrief[field]}
                        onChange={(event) => setPdfSettingsDraft(current => current ? {
                          ...current, dailyBrief: { ...current.dailyBrief, matchDate: snapshot.match.date, [field]: event.target.value },
                        } : null)} />
                    </label>;
                  })}
                </div>
                {pdfSettingsError && <p className="match-pdf-export-error" role="alert">{pdfSettingsError}</p>}
                <div className="match-pdf-modal-actions">
                  <button type="button" className="secondary-button compact" disabled={pdfSettingsSaving}
                    onClick={() => setPdfSettingsOpen(false)}>Annuler</button>
                  <button type="button" className="primary-button compact" disabled={pdfSettingsSaving || pdfSettingsDraft.indicatorIds.length < pdfMinimumIndicators || pdfSettingsDraft.indicatorIds.length > 6}
                    onClick={() => void savePdfSettings(false)}>{pdfSettingsSaving ? "Enregistrement..." : "Enregistrer"}</button>
                  <button type="button" className="primary-button compact"
                    disabled={pdfSettingsSaving || pdfExporting || pdfSettingsDraft.indicatorIds.length < pdfMinimumIndicators || pdfSettingsDraft.indicatorIds.length > 6}
                    onClick={() => void savePdfSettings(true)}>
                    {pdfSettingsSaving || pdfExporting ? "Préparation..." : "Enregistrer et télécharger le PDF"}
                  </button>
                </div>
              </section>
            </div>, document.body
          )}
        </div>
        <div className="match-carousel-controls">

          {celebrationMode && activeSlide === 0 && session.agency.canImport && (
            <button
              type="button"
              className="match-celebration-indicator-button"
              aria-label="Personnaliser les indicateurs"
              title="Personnaliser les indicateurs"
              aria-controls="match-indicator-settings-panel"
              aria-expanded={indicatorSettingsOpen}
              disabled={!indicatorSettingsReady || indicatorSettingsSaving}
              onClick={toggleIndicatorSettings}
            >
              <Settings2 size={16} aria-hidden="true" />
              <span>Indicateurs</span>
            </button>
          )}
          {celebrationMode && (
            <button
              type="button"
              className="match-exit-celebration"
              onClick={() => {
                setCelebrationMode(false);
                setActiveSlide(0);
              }}
              aria-label="Sortir du mode Célébration"
              title="Sortir du mode Célébration"
            >
              <Minimize2 size={15} />
              <span>Sortir du mode Célébration</span>
            </button>
          )}
          <span className="match-carousel-count" aria-live="polite">0{activeSlide + 1} / 04</span>
          <button type="button" className="match-carousel-arrow" onClick={() => moveSlide(activeSlide - 1)} disabled={activeSlide === 0} aria-label="Section précédente" title="Section précédente">
            <ChevronLeft size={20} />
          </button>
          <button type="button" className="match-carousel-arrow" onClick={() => moveSlide(activeSlide + 1)} disabled={activeSlide === slideLabels.length - 1} aria-label="Section suivante" title="Section suivante">
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="match-carousel-progress" aria-label="Accès direct aux sections">
          {slideLabels.map((label, index) => (
            <button
              type="button"
              className={index <= activeSlide ? "is-active" : ""}
              key={label}
              aria-label={`Aller à ${label}`}
              aria-current={index === activeSlide ? "step" : undefined}
              title={`Aller à ${label}`}
              onClick={() => moveSlide(index)}
            />
          ))}
        </div>
      </nav>
      <div ref={slideViewportRef} className="match-slide-viewport" role="group" aria-label="Sections de la feuille de match" tabIndex={0} onKeyDown={handleSlideKeyDown} onTouchStart={handleSlideTouchStart} onTouchEnd={handleSlideTouchEnd}>
      <section className={`match-ceremony ${outcome.tone} ${slideClass(0)}`} aria-hidden={activeSlide !== 0} inert={activeSlide !== 0} aria-roledescription="diapositive" aria-label="1 sur 4 : Coup de sifflet final">
        <div className="match-stands top" aria-hidden="true">
          {Array.from({ length: 46 }).map((_, index) => <span key={`match-top-${index}`} />)}
        </div>
        <div className="match-stands bottom" aria-hidden="true">
          {Array.from({ length: 46 }).map((_, index) => <span key={`match-bottom-${index}`} />)}
        </div>
        {outcome.celebration && (
          <div className="match-confetti" aria-hidden="true">
            {Array.from({ length: 18 }).map((_, index) => <span key={`confetti-${index}`} />)}
          </div>
        )}

        <header className="match-ceremony-header">
          <div>
            <p className="eyebrow">02 - Feuille de match</p>
            <h2>{outcome.title}</h2>
            <span>{snapshot.agency.name} - Match du {formatDate(snapshot.match.lastOperation ?? snapshot.match.date)} - {snapshot.match.timeRangeLabel}</span>
            <ActivePeriodBadge snapshot={snapshot} />
          </div>
          <div className="match-header-actions">
            <span className={`match-header-league-trophy ${activeLeague}`} aria-label={`Trophée de la ligue ${activeLeague}`}>
              <span className={`trophy-cup small league-trophy ${activeLeague}`} aria-hidden="true">
                <LeagueIcon leagueId={activeLeague} size={28} className="league-trophy-icon" />
                <i />
              </span>
            </span>
            {!celebrationMode && (
              <button className="secondary-on-dark" type="button" onClick={() => setCelebrationMode(true)}>
                <Maximize2 size={16} />
                Mode célébration
              </button>
            )}
            <button className="secondary-on-dark" type="button" onClick={onComposition}>
              <Shirt size={16} />
              Composition
            </button>
          </div>
        </header>

        <div className="match-result-stage">
          <div className="match-result-visual">
            <FootballScoreDisplay footballScore={footballScore} />
            {scoreLoadError && <p role="alert" className="form-error">
              Synchronisation du score : {scoreLoadError}
            </p>}
            <YellowCardsPanel snapshot={snapshot} redCards={redCards} />
          </div>

          <div className="match-scoreboard">
            <span>STEF MATCH CENTER</span>
            <strong>{outcome.verdict}</strong>
            <div className={`match-score-bubbles score-count-${scoreCards.length}`} aria-label="Indicateurs participant au score">
              {scoreCards.map(rule=>{
                const classById:Record<string,string>={
                  passRate:"pass-score-bubble",
                  loadingPercent:"loading-score-bubble",
                  unloadingPercent:"reception-score-bubble",
                  possessionPercent:"possession-score-bubble",
                };
                const conceded=rule.reached===false;
                return (
                  <div key={rule.id} data-score-kpi={rule.id}
                    title={rule.source==="106J"
                      ?"Rapport 106J"+(rule.sourceDate?" du "+rule.sourceDate:" (date non précisée)")
                        +(rule.sourceAgency?" · site source "+rule.sourceAgency:"")
                      :"KPI calculé depuis le fichier Excel du MATCH"}
                    className={`match-score-bubble ${classById[rule.id]??"custom-score-bubble"} ${rule.value===null?"is-data-unavailable":""} ${conceded?"is-goal-conceded":""}`}>
                    <span>{rule.label}</span>
                    <strong>{rule.value===null?"Indisponible":formatPercent(rule.value)}</strong>
                    {conceded?<em className="match-score-goal-warning">
                      But encaissé · objectif &gt; {formatPercent(rule.targetPercent)} · {rule.concededGoals} but(s)
                    </em>:<small className="match-score-kpi-result">
                      {rule.reached===null
                        ?"Objectif > "+formatPercent(rule.targetPercent)+" · Valeur indisponible"
                        :"Objectif > "+formatPercent(rule.targetPercent)+" · +"+rule.awardedGoals+" but(s)"}
                    </small>}
                    {scoreExplanations[rule.id] && <small className="match-score-kpi-explanation">{scoreExplanations[rule.id]}</small>}
                  </div>
                );
              })}
              {!liveScore&&<p role="status" className="match-score-loading">
                Chargement des indicateurs du score…
              </p>}
            </div>
          </div>

        </div>

        <div className="match-indicators-area">
          {!celebrationMode && indicatorSettingsEditor}
          <MatchIndicatorsCarousel
            snapshot={snapshot}
            performance={outcome.collectiveTitle}
            motivation={teamMotivation}
            injuries={kpiCopy.injuriesValue}
            staffPercent={formatRealStaffPercent(snapshot, kpiCopy.expectedPlayersValue)}
            staffDetail={formatRealStaffDetail(snapshot, kpiCopy.expectedPlayersValue)}
            mercato={mercatoText}
            mercatoProfiles={mercatoProfiles}
            visibleIndicatorIds={carouselVisibleIds}
            session={session}
            indicatorCustomization={!celebrationMode && session.agency.canImport ? {
              expanded: indicatorSettingsOpen,
              disabled: !indicatorSettingsReady || indicatorSettingsSaving,
              onToggle: toggleIndicatorSettings,
            } : undefined}
          />
          <div className="match-kpi-wrap">
            {editingKpis && (
              <div className="match-indicators-editor">
                <label>
                  Effectif prévu du jour
                  <input type="number" min="1" step="1" inputMode="numeric" value={kpiCopy.expectedPlayersValue} onChange={(event) => setKpiCopy({ ...kpiCopy, expectedPlayersValue: event.target.value })} placeholder="À renseigner" />
                </label>
                <label>
                  Nombre de blessures A.T
                  <select value={kpiCopy.injuriesValue} onChange={(event) => setKpiCopy({ ...kpiCopy, injuriesValue: event.target.value })}>
                    <option value="">À renseigner</option>
                    {Array.from({ length: 100 }, (_, value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
              </div>
            )}
            <div className="match-kpi-actions">
              {editingKpis ? (
                <>
                  <button className="secondary-button compact" type="button" onClick={() => { setKpiCopy(savedKpiCopy); setEditingKpis(false); }}>Annuler</button>
                  <button className="secondary-button compact" type="button" onClick={() => setKpiCopy(defaultMatchKpiCopy())}>Réinitialiser les chiffres</button>
                  <button className="primary-button compact" type="button" onClick={() => { const next = normalizeMatchKpiCopy(kpiCopy); writeStorageValue("local", matchKpiStorageKey(snapshot), JSON.stringify(next)); setKpiCopy(next); setSavedKpiCopy(next); setEditingKpis(false); }}>Enregistrer les chiffres</button>
                </>
              ) : (
                <button className="secondary-button compact" type="button" onClick={() => setEditingKpis(true)}><Edit3 size={15} />Modifier les chiffres</button>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className={`awards-ceremony ${slideClass(1)}`} aria-hidden={activeSlide !== 1} inert={activeSlide !== 1} aria-roledescription="diapositive" aria-label="2 sur 4 : Cérémonie des performances">
        <div className="awards-heading">
          <div>
            <p className="eyebrow">Cérémonie des performances</p>
            <h2>Joueurs clés par ligne</h2>
            <span>Une référence par catégorie métier : Attaque CHG, Milieu ZONAGE, Défense · Réception.</span>
          </div>
        </div>

        <div className="awards-stage category-awards-stage">
          {awards.length > 0 ? (
            <div className="special-awards category-awards">
              {awards.map((award, index) => {
                const player = playersByName.get(award.highlight.name);
                const jersey = formatJerseyNumber(jerseyNumbers.get(award.highlight.name) ?? index + 1);
                const role = player?.role ?? award.highlight.role;
                const candidates = award.kind === "polyvalent"
                  ? ceremonyPolyvalents(snapshot.players, awards.filter((item) => item.kind !== "polyvalent").map((item) => item.highlight.name))
                  : snapshot.players;
                const challengers = buildAwardChallengers(candidates, award);
                const leaderScore = awardReferenceScore(award, player);
                const className = `award-card ${award.kind}`;
                const disabled = !player;
                return (
                  <button
                    className={className}
                    disabled={disabled}
                    key={`${award.kind}-${award.highlight.name}`}
                    type="button"
                    title={awardHoverTitle(player, award.highlight)}
                    onClick={() => player && onPlayer(player)}
                  >
                    <span className="award-symbol">{award.symbol}</span>
                    <span className={`award-shirt ${roleClass(role)}`} aria-hidden="true">
                      <b>{jersey}</b>
                      <em>{initials(award.highlight.name)}</em>
                    </span>
                    <span className="award-copy">
                      <i>{award.label}</i>
                      <strong>{award.highlight.name}</strong>
                      <span className="award-leader-score" aria-label={`Score du premier : ${formatNumber(leaderScore.value)}${leaderScore.suffix} ${leaderScore.label}`}>
                        <b>{formatNumber(leaderScore.value)}{leaderScore.suffix}</b>
                        <small>{leaderScore.label}</small>
                      </span>
                    </span>
                    <span className="award-challengers">
                      <strong>CHALLENGERS</strong>
                      {challengers.length > 0 ? challengers.map((challenger) => (
                        <span className="award-challenger" key={challenger.player.name}>
                          <b>{challenger.player.name}</b>
                          <small>{award.kind === "polyvalent"
                            ? `${formatNumber(challenger.score)}% polyvalence · ${challenger.scoreDelta === 0 ? "à égalité" : `${challenger.scoreDelta > 0 ? "-" : "+"}${formatNumber(Math.abs(challenger.scoreDelta))} point(s) avec le premier`}`
                            : `${formatNumber(challenger.positions)} poz · ${challenger.positionDelta === 0 ? "à égalité" : `${challenger.positionDelta > 0 ? "-" : "+"}${formatNumber(Math.abs(challenger.positionDelta))} avec le premier`}`}</small>
                        </span>
                      )) : <small>Aucun challenger disponible</small>}
                    </span>
                    <span className="award-footer">
                      <span className="podium-step" aria-hidden="true">{award.podiumLabel}</span>
                      <em>Voir sa fiche</em>
                    </span>
                  </button>
                );
              })}
              {!awards.some((award) => award.kind === "polyvalent") && (
                <div className="award-card polyvalent award-unavailable">
                  <span className="award-copy"><i>Meilleur polyvalent</i><strong>Aucun candidat disponible</strong><small>Aucun autre joueur éligible à cette distinction.</small></span>
                  <span className="award-footer"><span className="podium-step">Polyvalence</span></span>
                </div>
              )}
            </div>
          ) : (
            <div className="award-empty-state">
              <strong>Aucune distinction disponible</strong>
              <p>Le fichier importé ne contient pas assez de données Chargement, Zonage ou Réception pour désigner les trois joueurs clés.</p>
            </div>
          )}
        </div>
      </section>

      <section className={`match-statistics-section ${slideClass(2)}`} aria-hidden={activeSlide !== 2} inert={activeSlide !== 2} aria-roledescription="diapositive" aria-label="3 sur 4 : Statistiques du match">
        <div className="match-section-heading">
          <div>
            <p className="eyebrow">Statistiques du match</p>
            <h2>Lecture opérationnelle</h2>
            <span>Les chiffres restent disponibles après la célébration, sans concurrencer le résultat.</span>
          </div>
          <button className="secondary-button" type="button" onClick={onCoach}>
            Passer à l'action
            <ArrowRight size={16} />
          </button>
        </div>

        <div className="match-stat-grid">
          <OperationalChartsCarousel
            snapshot={snapshot}
            canEditTravelScope={session.agency.canImport}
            onToggleTravel={handleTravelExclusionChange}
            pendingTravelCode={pendingTravelCode}
          >
            <ReceptionScopeControls scope={snapshot.receptionScope} loadingScope={snapshot.loadingScope}
              canEdit={session.agency.canImport} pending={pendingReceptionCode} pendingLoading={pendingLoadingCode}
              onChange={handleReceptionExclusionChange} onLoadingChange={handleLoadingExclusionChange} />
          </OperationalChartsCarousel>
        </div>
      </section>
      <section className={`match-brief-slide ${slideClass(3)}`} aria-hidden={activeSlide !== 3} inert={activeSlide !== 3} aria-roledescription="diapositive" aria-label="4 sur 4 : Brief équipe">
        <BriefTeamPlan
          key={causerieStorageKey(snapshot)}
          snapshot={snapshot}
          session={session}
          sharedPlan={{ ready: mercatoPlan?.key === mercatoPlanKey, plan: mercatoPlan?.key === mercatoPlanKey ? mercatoPlan.plan : null }}
          onPlanSaved={(plan) => setMercatoPlan({ key: mercatoPlanKey, plan })}
        />
        <MatchCoachPlan plan={mercatoPlan?.key === mercatoPlanKey ? mercatoPlan.plan : null} onCoach={onCoach} />

      </section>
      </div>
      {celebrationMode && indicatorSettingsOpen && indicatorSettingsEditor && createPortal(
        <div
          className="match-indicator-settings-backdrop"
          onMouseDown={(event) => { if (event.target === event.currentTarget) closeIndicatorSettings(); }}
        >
          <div
            ref={indicatorDialogRef}
            className="match-indicator-settings-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Personnaliser les indicateurs"
            onKeyDown={handleIndicatorDialogKeyDown}
          >
            <div className="match-indicator-settings-dialog-heading">
              <div>
                <strong>Personnaliser les indicateurs</strong>
                <span>Choisis les vignettes visibles dans le carrousel</span>
              </div>
              <button
                type="button"
                aria-label="Fermer la personnalisation"
                title="Fermer"
                onClick={closeIndicatorSettings}
                disabled={indicatorSettingsSaving}
              >
                <XCircle size={21} aria-hidden="true" />
              </button>
            </div>
            {indicatorSettingsEditor}
          </div>
        </div>,
        document.body
      )}
      {celebrationMode && !indicatorSettingsOpen && indicatorSettingsFeedback && createPortal(
        <p
          className={"match-indicator-settings-celebration-feedback is-" + indicatorSettingsFeedback.tone}
          role={indicatorSettingsFeedback.tone === "error" ? "alert" : "status"}
        >
          {indicatorSettingsFeedback.message}
        </p>,
        document.body
      )}
    </div>
  );
}

type TravelScopeToggle = (travelCode: string, excluded: boolean) => Promise<void>;

function OperationalChartsCarousel({ snapshot, canEditTravelScope, onToggleTravel, pendingTravelCode, children }: { snapshot: Snapshot; canEditTravelScope: boolean; onToggleTravel: TravelScopeToggle; pendingTravelCode: string | null; children: ReactNode }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLElement | null>>([]);
  const cards = [
    {
      id: "passes-hourly",
      label: "% déchargements dans le délai",
      content: <PerformanceChart snapshot={snapshot} />,
    },
    {
      id: "reception-time",
      label: "% duels gagnés",
      content: <ReceptionQualityCard snapshot={snapshot} />,
    },
    {
      id: "loading",
      label: "% tirs cadrés",
      content: <LoadingQualityCard snapshot={snapshot} />,
    },
    {
      id: "operational-diagnostic",
      label: "Diagnostic opérationnel",
      content: <OperationalDiagnosticCard snapshot={snapshot} />,
    },
  ];

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    const handleScroll = () => {
      const viewportCenter = viewport.getBoundingClientRect().left + viewport.clientWidth / 2;
      let closestIndex = 0;
      let closestDistance = Number.POSITIVE_INFINITY;
      slideRefs.current.forEach((slide, index) => {
        if (!slide) return;
        const slideRect = slide.getBoundingClientRect();
        const slideCenter = slideRect.left + slideRect.width / 2;
        const distance = Math.abs(viewportCenter - slideCenter);
        if (distance < closestDistance) {
          closestDistance = distance;
          closestIndex = index;
        }
      });
      setActiveIndex((current) => current === closestIndex ? current : closestIndex);
    };
    viewport.addEventListener("scroll", handleScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", handleScroll);
  }, [cards.length]);

  const goToSlide = (requestedIndex: number) => {
    const nextIndex = (requestedIndex + cards.length) % cards.length;
    const viewport = viewportRef.current;
    const slide = slideRefs.current[nextIndex];
    if (!viewport || !slide) return;
    const isCelebrationMode = Boolean(viewport.closest(".match-page.is-celebration-mode"));
    const viewportRect = viewport.getBoundingClientRect();
    const slideRect = slide.getBoundingClientRect();
    const centeredLeft = isCelebrationMode
      ? slide.offsetLeft - viewport.offsetLeft - (viewport.clientWidth - slide.offsetWidth) / 2
      : viewport.scrollLeft + slideRect.left + slideRect.width / 2 - (viewportRect.left + viewport.clientWidth / 2);
    const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const targetLeft = Math.max(0, Math.min(maxScrollLeft, centeredLeft));
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    viewport.scrollTo({ left: targetLeft, behavior: isCelebrationMode || reducedMotion ? "auto" : "smooth" });
    setActiveIndex(nextIndex);
  };

  return (
    <section className="operational-charts-carousel" aria-label="Carrousel de lecture opérationnelle">
      {snapshot.excludedTravelCodes && snapshot.excludedTravelCodes.length > 0 && (
        <details className="travel-exclusion-panel">
          <summary><EyeOff size={15} /> Exclusions globales historiques <span>{formatNumber(snapshot.excludedTravelCodes.length)}</span></summary>
          <div className="travel-exclusion-list">
            {snapshot.excludedTravelCodes.map((travelCode) => (
              <button
                type="button"
                className="travel-restore-button"
                key={travelCode}
                disabled={!canEditTravelScope || pendingTravelCode === travelCode}
                onClick={() => void onToggleTravel(travelCode, false)}
              >
                <RefreshCw size={14} />
                <span>Réintégrer {travelCode}</span>
              </button>
            ))}
          </div>
        </details>
      )}
      <div className="operational-charts-carousel-toolbar">
        {children}
        <span className="operational-charts-carousel-counter" aria-live="polite">{activeIndex + 1} / {cards.length}</span>
        <div className="operational-charts-carousel-actions">
          <button type="button" className="icon-button" onClick={() => goToSlide(activeIndex - 1)} aria-label="Graphique précédent" title="Graphique précédent">
            <ChevronLeft size={18} />
          </button>
          <button type="button" className="icon-button" onClick={() => goToSlide(activeIndex + 1)} aria-label="Graphique suivant" title="Graphique suivant">
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div
        className="operational-charts-carousel-viewport"
        ref={viewportRef}
        role="region"
        aria-label="Graphiques de lecture opérationnelle"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (!(["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))) return;
          event.preventDefault();
          const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? cards.length - 1 : activeIndex + (event.key === "ArrowRight" ? 1 : -1);
          goToSlide(nextIndex);
        }}
      >
        <div className="operational-charts-carousel-track">
          {cards.map((card, index) => (
            <article
              className={`operational-chart-slide ${activeIndex === index ? "is-active" : ""}`}
              key={card.id}
              inert={activeIndex !== index}
              ref={(element) => { slideRefs.current[index] = element; }}
              aria-label={`${card.label}, graphique ${index + 1} sur ${cards.length}`}
            >
              {card.content}
            </article>
          ))}
        </div>
      </div>

      <div className="operational-charts-carousel-dots" role="tablist" aria-label="Sélection du graphique">
        {cards.map((card, index) => (
          <button
            className={activeIndex === index ? "is-active" : ""}
            key={card.id}
            type="button"
            role="tab"
            aria-selected={activeIndex === index}
            aria-label={`Afficher ${card.label}`}
            onClick={() => goToSlide(index)}
          />
        ))}
      </div>
    </section>
  );
}

function LoadingQualityCard({ snapshot }: { snapshot: Snapshot }) {
  const quality = snapshot.loadingQuality;
  if (!quality) return null;
  const loadingTarget = formatReadableDuration(snapshot.performanceCriteria?.loadingSeconds ?? 165);
  const total = quality.targeted + quality.offTarget;
  const hasData = total > 0 && Number.isFinite(quality.targetedPercent) && Number.isFinite(quality.offTargetPercent);
  const targetedPercent = quality.targetedPercent ?? 0;

  return (
    <section className="loading-quality-card" aria-label="Qualité des chargements">
      <div className="loading-quality-heading">
        <div>
          <span>Chargements</span>
          <strong>% tirs cadrés</strong>
          <p className="loading-quality-explanation">Chargement avec une moyenne inférieure ou égale à {loadingTarget} par position. Les tirs non cadrés sont identifiables par le point rouge.</p>
        </div>
        {hasData && <b>{formatNumber(total)} chargements</b>}
      </div>
      {hasData ? (
        <div className="loading-quality-overview">
          <div
            className="loading-quality-pie"
            style={{ background: `conic-gradient(#73b9a6 0 ${targetedPercent}%, #ef0b45 ${targetedPercent}% 100%)` }}
            aria-label={`${formatPercent(quality.targetedPercent)} cadrés, ${formatPercent(quality.offTargetPercent)} non cadrés`}
          >
            <span>{formatPercent(quality.targetedPercent)}</span>
          </div>
          <div className="loading-quality-legend">
            <span><i className="is-targeted" />Cadrés <b>{formatNumber(quality.targeted)} chargements · {formatPercent(quality.targetedPercent)}</b></span>
            <span><i className="is-off-target" />Non cadrés <b>{formatNumber(quality.offTarget)} chargements · {formatPercent(quality.offTargetPercent)}</b></span>
          </div>
        </div>
      ) : (
        <p className="loading-quality-empty">Aucune donnée de chargement disponible dans cet import Excel.</p>
      )}
      {quality.nonTargetedShots.length > 0 && (
        <details className="duel-quality-details loading-quality-details">
          <summary>Voir les tirs non cadrés <span>{formatNumber(quality.nonTargetedShots.length)}</span></summary>
          <div className="loading-quality-table-wrap">
          <div className="loading-quality-table" role="table" aria-label="Détails des tirs non cadrés">
            <div className="loading-quality-table-row is-head" role="row">
              <span>Voyage</span><span>Heure</span><span>Nb poz</span><span>Temps/poz</span><span>Frappe</span><span>Résultat</span>
            </div>
            {quality.nonTargetedShots.map((shot) => (
              <div className="loading-quality-table-row" role="row" key={`${shot.travelCode}-${shot.time}`}>
                <span>{shot.travelCode}</span><span>{shot.time}</span><span>{shot.positions}</span><span>{shot.timePerPosition}</span><span>{shot.where}</span><span><i className="loading-result-dot is-off-target" title="Non cadré" aria-label="Non cadré" /></span>
              </div>
            ))}
          </div>
          </div>
        </details>
      )}
    </section>
  );
}

function ReceptionQualityCard({ snapshot }: { snapshot: Snapshot }) {
  const quality = snapshot.unloadingQuality;
  const duelQuality = snapshot.unloadingDuelQuality;
  if (!quality) return null;
  const total = quality.targeted + quality.offTarget;
  const hasData = total > 0 && Number.isFinite(quality.targetedPercent) && Number.isFinite(quality.offTargetPercent);
  const targetedPercent = quality.targetedPercent ?? 0;
  const target = formatReadableDuration(snapshot.performanceCriteria?.unloadingSeconds ?? 60);
  const average = quality.averageTimePerPositionSeconds === null || quality.averageTimePerPositionSeconds === undefined
    ? null
    : formatReadableDuration(quality.averageTimePerPositionSeconds);
  return (
    <section className="loading-quality-card loading-duel-quality-card reception-quality-card" aria-label="% Duels gagnés">
      <div className="loading-quality-heading">
        <div>
          <span>Déchargement</span>
          <strong>% Duels gagnés</strong>
          <p className="loading-quality-explanation">Voyages éligibles (15 positions minimum, hors activité AQ) : temps moyen inférieur ou égal à {target}/poz.</p>
        </div>
        <b>{formatNumber(total)} voyages</b>
      </div>
      {hasData && (
        <div className="loading-quality-overview">
          <div
            className="loading-quality-pie reception-quality-pie"
            style={{ background: `conic-gradient(#73b9a6 0 ${targetedPercent}%, #ef0b45 ${targetedPercent}% 100%)` }}
            aria-label={`${formatPercent(quality.targetedPercent)} dans la cible, ${formatPercent(quality.offTargetPercent)} hors cible`}
          >
            <span>{formatPercent(quality.targetedPercent)}</span>
          </div>
          <div className="loading-quality-legend">
            <span><i className="is-targeted" />Dans la cible <b>{formatNumber(quality.targeted)} voyages · {formatPercent(quality.targetedPercent)}</b></span>
            <span><i className="is-off-target" />Hors cible <b>{formatNumber(quality.offTarget)} voyages · {formatPercent(quality.offTargetPercent)}</b></span>
          </div>
        </div>
      )}
      {!hasData && <p className="loading-quality-empty">Aucune donnée de réception disponible sur cette plage.</p>}
      {average && <p className="reception-quality-average">Moyenne observée : <strong>{average}/poz</strong></p>}
      {duelQuality && (
        <details className="duel-quality-details">
          <summary>Voir les duels perdus <span>{formatNumber(duelQuality.lostDuels.length)}</span></summary>
          {duelQuality.lostDuels.length > 0 ? (
            <div className="duel-quality-table-wrap">
              <div className="duel-quality-table" role="table" aria-label="Duels perdus">
                <div className="duel-quality-table-row is-head" role="row">
                  <span>Voyage</span><span>Heure</span><span>Nb poz</span><span>Temps/poz</span><span>Résultat</span>
                </div>
                {duelQuality.lostDuels.map((duel) => (
                  <div className="duel-quality-table-row" role="row" key={`${duel.travelCode}-${duel.time}`}>
                    <span>{duel.travelCode}</span><span>{duel.time}</span><span>{formatNumber(duel.positions)}</span><span>{duel.timePerPosition}</span><span className="duel-result duel-result-perdu">perdu</span>
                  </div>
                ))}
              </div>
            </div>
          ) : <p className="loading-quality-empty">Aucun duel à détailler sur cette plage.</p>}
        </details>
      )}
      <ReceptionHourlyChart snapshot={snapshot} />
    </section>
  );
}

function PerformanceChart({ snapshot }: { snapshot: Snapshot }) {
  const [expanded, setExpanded] = useState(false);
  const expandedPanel = useRef<HTMLDialogElement>(null);
  const expandTrigger = useRef<HTMLButtonElement>(null);
  const restoreBackgroundScroll = useRef<() => void>(() => {});
  const openExpanded = () => {
    const windowPosition = { top: window.scrollY, left: window.scrollX };
    const positions: Array<{ element: HTMLElement; top: number; left: number }> = [];
    for (let element = expandTrigger.current?.parentElement; element; element = element.parentElement) {
      positions.push({ element, top: element.scrollTop, left: element.scrollLeft });
    }
    restoreBackgroundScroll.current = () => {
      positions.forEach(({ element, top, left }) => element.scrollTo({ top, left, behavior: "instant" }));
      window.scrollTo({ ...windowPosition, behavior: "instant" });
    };
    setArrivalDetail(null);
    setExpanded(true);
  };
  const closeExpanded = () => {
    setArrivalDetail(null);
    expandedPanel.current?.close();
    setExpanded(false);
    expandTrigger.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!expanded || !expandedPanel.current) return;
    const dialog = expandedPanel.current;
    const trigger = expandTrigger.current;
    // Capture before mounting the portal: native dialog focus can scroll its background.
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>(".performance-chart-close")?.focus({ preventScroll: true });
    restoreBackgroundScroll.current();
    // Lock background scrolling without removing its scrollbar or moving it.
    const lockScroll = (event: WheelEvent | TouchEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const scrollable = target?.closest(".performance-chart-expanded-scroll, .hourly-arrivals-detail ul");
      if (!scrollable || !dialog.contains(scrollable) || (scrollable.scrollHeight <= scrollable.clientHeight && scrollable.scrollWidth <= scrollable.clientWidth)) event.preventDefault();
    };
    window.addEventListener("wheel", lockScroll, { passive: false });
    window.addEventListener("touchmove", lockScroll, { passive: false });
    return () => {
      window.removeEventListener("wheel", lockScroll);
      window.removeEventListener("touchmove", lockScroll);
      dialog.close();
      trigger?.focus({ preventScroll: true });
      restoreBackgroundScroll.current();
    };
  }, [expanded]);
  const [arrivalDetail, setArrivalDetail] = useState<{ hour: string; codes: string[]; left: number; top: number; width: number; height: number } | null>(null);
  const arrivalPanel = useRef<HTMLDivElement>(null);
  const arrivalTrigger = useRef<SVGTextElement | null>(null);
  useLayoutEffect(() => {
    if (!arrivalDetail || !arrivalPanel.current || !arrivalTrigger.current) return;
    const box = arrivalTrigger.current.getBoundingClientRect();
    const height = arrivalPanel.current.getBoundingClientRect().height;
    const minTop = expandedPanel.current?.open
      ? (expandedPanel.current.querySelector(".performance-chart-heading")?.getBoundingClientRect().bottom ?? 4) + 8
      : 12;
    const below = box.bottom + 8;
    const desiredTop = below + height <= window.innerHeight - 12 ? below : box.top - height - 8;
    const top = Math.max(minTop, Math.min(desiredTop, window.innerHeight - height - 12));
    if (top !== arrivalDetail.top) setArrivalDetail({ ...arrivalDetail, top });
  }, [arrivalDetail]);
  useEffect(() => {
    if (!arrivalDetail) return;
    const outside = (event: PointerEvent) => {
      if (!arrivalPanel.current?.contains(event.target as Node) && !arrivalTrigger.current?.contains(event.target as Node)) setArrivalDetail(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setArrivalDetail(null);
        arrivalTrigger.current?.focus({ preventScroll: true });
      }
    };
    const reposition = () => setArrivalDetail(null);
    const anchor = arrivalTrigger.current?.getBoundingClientRect();
    const scroll = (event: Event) => {
      if (event.target instanceof Node && arrivalPanel.current?.contains(event.target)) return;
      const current = arrivalTrigger.current?.getBoundingClientRect();
      // Focus can queue a scroll event before the detail opens; ignore it if its anchor has not moved.
      if (anchor && current && current.left === anchor.left && current.top === anchor.top) return;
      setArrivalDetail(null);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", reposition);
    document.addEventListener("scroll", scroll, true);
    arrivalPanel.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", reposition);
      document.removeEventListener("scroll", scroll, true);
    };
  }, [arrivalDetail]);
  const openArrivals = (trigger: SVGTextElement, hour: string, codes: string[]) => {
    trigger.focus({ preventScroll: true });
    if (arrivalDetail?.hour === hour) { setArrivalDetail(null); return; }
    arrivalTrigger.current = trigger;
    const box = trigger.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 24);
    const height = Math.min(360, window.innerHeight - 24);
    const left = Math.max(12, Math.min(box.left, window.innerWidth - width - 12));
    const below = box.bottom + 8;
    const desiredTop = below + height <= window.innerHeight - 12 ? below : box.top - height - 8;
    const top = Math.max(12, Math.min(desiredTop, window.innerHeight - height - 12));
    setArrivalDetail({ hour, codes, left, top, width, height });
  };
  // Display only eligible unloading operations. The official KPI and its
  // overall series remain in the server snapshot, unchanged.
  const data: NonNullable<Snapshot["hourlyPerformance"]> = snapshot.hourlyPerformance ?? [];
  const chartWon = data.reduce((sum, point) => sum + (point.won ?? 0), 0);
  const chartTotal = data.reduce((sum, point) => sum + (point.total ?? 0), 0);
  const totalPassRate = chartTotal > 0 ? Math.round(chartWon / chartTotal * 1000) / 10 : null;
  // Always expose actual denominators: 100% can represent only one operation.
  const eligibleHours = data.filter(point => Number.isFinite(point.total) && (point.total ?? 0) > 0);
  const smallSampleHours = eligibleHours.filter(point => (point.total ?? 0) < 5).length;
  const hoursWithData = eligibleHours.length;

  // Use elapsed CLOCK HOURS, never equally-spaced array indices: missing hours
  // must have a real gap instead of making 13h, 19h and 22h look consecutive.
  // The 13:00–22:30 window keeps the last half-hour at the right edge.
  const height = 600;
  const left = 124;
  const right = 110;
  // Reserve label room above points at 100%.
  const top = 52;
  const bottom = data.some(item => item.arrivingTravels != null) ? 126 : 76;
  const chartHeight = height - top - bottom;
  const parseTimeMinutes = (value?: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(value ?? "");
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2]);
    return h < 24 && min < 60 ? h * 60 + min : null;
  };
  const periodStart = parseTimeMinutes(snapshot.match.periodStart);
  const periodEnd = parseTimeMinutes(snapshot.match.periodEnd);
  const firstHour = periodStart !== null ? Math.floor(periodStart / 60)
    : (Number.isInteger(data[0]?.hour) ? data[0].hour : Number.parseInt(data[0]?.label ?? "0", 10)) || 0;
  const hourOffset = (hour: number, index: number) =>
    Number.isInteger(hour) && hour >= 0 && hour < 24
      ? (hour - firstHour + 24) % 24
      : index;
  const offsets = data.map((point, index) => hourOffset(point.hour, index));
  const selectedMinutes = periodStart !== null && periodEnd !== null
    ? ((periodEnd - periodStart + 1440) % 1440 || 1440)
    : null;
  const displayedSpan = selectedMinutes !== null
    ? (periodStart! % 60 + selectedMinutes) / 60
    : Math.max(1, ...offsets);
  const spanHours = Math.max(1, displayedSpan, ...offsets);
  // Reserve a readable column for each hour, including gaps. Only the plot
  // scrolls when a long period needs more space than the original viewBox.
  const columnWidth = data.some(item => (item.arrivingTravels ?? 0) >= 100 || (item.total ?? 0) >= 1000) ? 156 : 126;
  const chartWidth = Math.max(1440 - left - right, spanHours * columnWidth);
  const width = left + chartWidth + right;
  const points = data.map((item, index) => ({
    ...item,
    hourOffset: offsets[index],
    x: left + (offsets[index] / spanHours) * chartWidth,
    y: top + ((100 - item.rate) / 100) * chartHeight,
  }));
  // A solid trace covers observed consecutive hours. Dashed connectors
  // preserve the graph's shape across gaps without inventing observations.
  const hasHourlyGap = points.some((point, index) =>
    index > 0 && point.hourOffset - points[index - 1].hourOffset > 1);
  const path = points.map((point, index) =>
    `${index === 0 || point.hourOffset - points[index - 1].hourOffset > 1 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");
  const gapConnectors = points.flatMap((point, index) => {
    if (index === 0 || point.hourOffset - points[index - 1].hourOffset <= 1) return [];
    const previous = points[index - 1];
    return [`M ${previous.x} ${previous.y} L ${point.x} ${point.y}`];
  });
  // Show the COMPLETE selected period, including empty hours before the first
  // observation and after the last one. Empty buckets never enter any KPI
  // numerator/denominator or create a plotted rate.
  const plottedHours = new Set(points.map((point) => point.hourOffset));
  const emptyHourOffsets = selectedMinutes !== null
    ? Array.from({ length: Math.min(24, Math.floor(displayedSpan) + 1) }, (_, hour) => hour)
      .filter((hour) => !plottedHours.has(hour))
    : points.flatMap((point, index) => {
      if (index === 0) return [];
      const previous = points[index - 1];
      return Array.from(
        { length: Math.min(23, Math.max(0, point.hourOffset - previous.hourOffset - 1)) },
        (_, offset) => previous.hourOffset + offset + 1,
      );
    });
  const missingHours = emptyHourOffsets.map((hourOffset) => ({
    label: `${String((firstHour + hourOffset) % 24).padStart(2, "0")}h`,
    x: left + (hourOffset / spanHours) * chartWidth,
    // Shade the unobserved hourly bucket, clipped at the selected-period end.
    // A bucket ending at the boundary contributes no area.
    width: Math.max(0, Math.min(1, displayedSpan - hourOffset) / spanHours * chartWidth),
  }));
  // A partial final hour must be visible on the X axis (e.g. 22h30), even
  // when 21h was the last measured point. Do not extend the success curve.
  const endBoundaryLabel = periodEnd !== null && periodEnd % 60 !== 0
    ? `${String(Math.floor(periodEnd / 60)).padStart(2, "0")}h${String(periodEnd % 60).padStart(2, "0")}`
    : null;
  const finalPoint = points.at(-1);
  const lastMeasuredOffset = finalPoint?.hourOffset ?? -1;
  const firstTrailingEmptyOffset = emptyHourOffsets.find((hour) => hour > lastMeasuredOffset);
  // Visually join the no-following-measurement region to the LAST plotted dot:
  // otherwise an unexplained blank strip sits between the dot and grey area.
  // IMPORTANT: the dot at 21h aggregates operations from 21:00 to 21:59,
  // whereas the first truly empty bucket is 22:00. Do not change either
  // the sample's clock label or its underlying numerator/denominator.
  const noDataTail = firstTrailingEmptyOffset !== undefined && finalPoint && selectedMinutes !== null
    ? {
      x: finalPoint.x,
      width: Math.max(0, left + chartWidth - finalPoint.x),
      lastPoint: finalPoint.label,
      from: `${String((firstHour + firstTrailingEmptyOffset) % 24).padStart(2, "0")}h`,
    }
    : null;
  // Shade only measured continuous runs; a lone hour gets a narrow
  // vertical column so it still reads as part of the chart.
  const areaPaths: string[] = [];
  const baseY = top + chartHeight;
  let segmentStart = 0;
  for (let index = 1; index <= points.length; index += 1) {
    if (index < points.length && points[index].hourOffset - points[index - 1].hourOffset <= 1) continue;
    const run = points.slice(segmentStart, index);
    if (run.length === 1) {
      // An isolated LAST observation must remain a point only: no green
      // strip beyond the final sample that could imply later measurements.
      if (index < points.length) {
        const point = run[0];
        const minX = Math.max(left, point.x - 14);
        const maxX = Math.min(left + chartWidth, point.x + 14);
        areaPaths.push(`M ${minX} ${baseY} L ${minX} ${point.y} L ${maxX} ${point.y} L ${maxX} ${baseY} Z`);
      }
    } else if (run.length > 1) {
      const first = run[0], last = run[run.length - 1];
      areaPaths.push(`M ${first.x} ${baseY} L ${run.map(point => `${point.x} ${point.y}`).join(" L ")} L ${last.x} ${baseY} Z`);
    }
    segmentStart = index;
  }

  const heading = (large: boolean) => (
      <div className="performance-chart-heading">
        <div>
          <span>Performance horaire</span>
          <strong>% déchargements dans le délai</strong>
          <small className="performance-chart-caption">
            Tous les déchargements éligibles (col. C), tous segments dont LIV · délai de zonage ≤ {snapshot.performanceCriteria?.zonageMinutes ?? snapshot.match.dzTargetMinutes} min · KPI officiel indépendant.
          </small>
          <small className="performance-chart-sample" role="note">
            {hoursWithData} h mesurées sur {snapshot.match.timeRangeLabel}.
            {smallSampleHours > 0 && ` ${smallSampleHours} h à faible volume (moins de 5 opérations).`}
            {hasHourlyGap && " Pointillés : liaison visuelle entre heures sans données, sans mesure intermédiaire."}
          </small>
        </div>
        <div className="performance-chart-actions">
          <div className="performance-chart-total">
          <small>Total déchargements</small>
          <b>{formatPercent(totalPassRate)}</b>
          <small>{chartTotal > 0 ? `${chartWon}/${chartTotal} opérations` : "Volumes non disponibles"}</small>
          </div>
          {large ? (
            <button className="secondary-button compact performance-chart-close" type="button" aria-label="Fermer le graphique agrandi" title="Fermer" onClick={closeExpanded}><XCircle size={22} /></button>
          ) : (
            <button ref={expandTrigger} className="secondary-button compact performance-chart-expand" type="button" aria-label="Agrandir le graphique" title="Agrandir le graphique"
              onClick={openExpanded}><Maximize2 size={16} />Agrandir</button>
          )}
        </div>
      </div>
  );
  const chart = () => (data.length > 0 || selectedMinutes !== null) ? (
        <svg className="performance-chart" style={width > 1440 ? { minWidth: width * 1120 / 1440 } : undefined} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" role="group" aria-label="Évolution horaire du pourcentage de déchargements dans le délai">
          <rect className="performance-chart-plot" x={left} y={top} width={chartWidth} height={chartHeight} rx="10" />
          {/* Neutral full-height bands explicitly mark hours WITHOUT readings,
              including internal gaps and the time after the final sample. */}
          {missingHours.filter(hour => hour.width > 0).map((hour) => (
            <rect key={`empty-${hour.label}`} className="performance-chart-empty-bucket"
              x={hour.x} y={top} width={hour.width} height={chartHeight} />
          ))}
          {[0, 20, 40, 60, 80, 100].map((value) => {
            const y = top + ((100 - value) / 100) * chartHeight;
            return <g key={value}><line x1={left} x2={width - right} y1={y} y2={y} /><text x={left - 62} y={y + 4}>{value}%</text></g>;
          })}
          {data.length > 0 && noDataTail && noDataTail.width > 0 && (
            <g className="performance-chart-no-data-tail"
              aria-label={`Pas de nouveau point après ${noDataTail.lastPoint} ; aucun créneau éligible à partir de ${noDataTail.from}`}>
              <rect x={noDataTail.x} y={top} width={noDataTail.width} height={chartHeight} />
              <title>{`Aucune donnée horaire supplémentaire après le point ${noDataTail.lastPoint}, qui représente son créneau horaire. Les créneaux entièrement sans opération éligible commencent à ${noDataTail.from}.`}</title>
              {noDataTail.width >= 214 ? (
                <text x={noDataTail.x + (noDataTail.width + 48) / 2} y={top + chartHeight / 2}>Sans données</text>
              ) : (
                <text transform={`translate(${noDataTail.x + (noDataTail.width + 48) / 2} ${top + chartHeight / 2}) rotate(-90)`}
                  x={0} y={0}>Sans données</text>
              )}
            </g>
          )}
          {areaPaths.map((area, index) => <path className="performance-chart-area" key={index} d={area} />)}
          {missingHours.map((hour, index) => (
            <g className="performance-chart-empty-hour" key={`${hour.label}-${index}`}>
              <line x1={hour.x} x2={hour.x} y1={top} y2={baseY} />
              <text x={hour.x} y={height - 20}>{hour.label}</text>
            </g>
          ))}
          {endBoundaryLabel && (
            <g className="performance-chart-end-boundary" aria-label={`Fin de la plage : ${endBoundaryLabel}`}>
              <line x1={left + chartWidth} x2={left + chartWidth} y1={top} y2={baseY} />
              <text x={left + chartWidth + 30} y={height - 20}>{endBoundaryLabel}</text>
            </g>
          )}
          {gapConnectors.map((gap, index) => <path className="performance-chart-gap" key={index} d={gap} />)}
          <path className="performance-chart-line" d={path} />
          {data.length === 0 && (
            <g className="performance-chart-no-data-message">
              <text x={left + chartWidth / 2} y={top + chartHeight / 2 + 32}>Aucune opération éligible sur cette plage</text>
            </g>
          )}
          {points.map((point) => (
            <g className={`performance-chart-point${arrivalDetail?.hour === point.label ? " is-selected" : ""}`} key={point.label}>
              <circle cx={point.x} cy={point.y} r="6" />
              <text x={point.x} y={point.y - 17}>{point.rate}%</text>
              <text className="performance-chart-volume" x={point.x} y={baseY + 24}>{point.won !== null && point.total !== null ? `${point.won}/${point.total}` : "Excel"}</text>
              {point.arrivingTravels != null && point.arrivingTravelCodes?.length === point.arrivingTravels && (
                <text className="performance-chart-travels" x={point.x} y={baseY + 50}
                  role="button" tabIndex={0} aria-pressed={arrivalDetail?.hour === point.label} aria-expanded={arrivalDetail?.hour === point.label} aria-controls="hourly-arrivals-detail"
                  aria-label={`${point.arrivingTravels} ${point.arrivingTravels === 1 ? "voyage arrivé" : "voyages arrivés"} à ${point.label}`}
                  onClick={(event) => openArrivals(event.currentTarget, point.label, point.arrivingTravelCodes!)}
                  onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openArrivals(event.currentTarget, point.label, point.arrivingTravelCodes!); } }}>
                  <tspan x={point.x}>{point.arrivingTravels} {point.arrivingTravels === 1 ? "voyage " : "voyages "}</tspan>
                  <tspan x={point.x} dy="1.2em">{point.arrivingTravels === 1 ? "arrivé" : "arrivés"}</tspan>
                </text>
              )}
              <text className="performance-chart-hour" x={point.x} y={height - 20}>{point.label}</text>
            </g>
          ))}
        </svg>
      ) : (
        <div className="performance-chart-empty">Aucune donnée horaire de déchargement disponible sur cette plage.</div>
      );
  return (
    <div className="performance-chart-panel">
      {heading(false)}
      <div className="performance-chart-viewport" tabIndex={0} role="region" aria-label="Graphique horaire, défilement horizontal sur petit écran">
        {chart()}
      </div>
      {data.length > 0 && (
        <details className="performance-chart-breakdown">
          <summary>Contrôler le calcul de chaque heure (réussites / opérations éligibles)</summary>
          <div className="performance-chart-breakdown-scroll">
            <table>
              <thead><tr><th>Heure</th><th>Réussites</th><th>Éligibles</th><th>Taux</th></tr></thead>
              <tbody>{data.map(point => (
                <tr key={point.label}>
                  <th scope="row">{point.label}</th>
                  <td>{point.won ?? "—"}</td>
                  <td>{point.total ?? "—"}</td>
                  <td>{formatPercent(point.rate)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p>Ces volumes concernent tous les déchargements éligibles, sans exclusion par segment. Ils restent distincts du KPI officiel.</p>
        </details>
      )}
      {expanded && createPortal(
        <dialog ref={expandedPanel} className="performance-chart-expanded" aria-label="Graphique Performance horaire agrandi" aria-modal="true"
          onKeyDown={(event) => {
            if (event.key === "Escape" && arrivalDetail) {
              event.preventDefault();
              event.stopPropagation();
              setArrivalDetail(null);
              arrivalTrigger.current?.focus({ preventScroll: true });
              return;
            }
            if (event.key !== "Tab") return;
            const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')];
            const destination = event.shiftKey && document.activeElement === controls[0] ? controls.at(-1)
              : !event.shiftKey && document.activeElement === controls.at(-1) ? controls[0] : null;
            if (destination) { event.preventDefault(); destination.focus({ preventScroll: true }); }
          }}
          onCancel={(event) => { event.preventDefault(); closeExpanded(); }}>
          {heading(true)}
          <div className="performance-chart-expanded-scroll">{chart()}</div>
        </dialog>, document.body,
      )}
      {arrivalDetail && createPortal(
        <div ref={arrivalPanel} id="hourly-arrivals-detail" className="hourly-arrivals-detail" role="dialog" aria-label={`Voyages arrivés à ${arrivalDetail.hour}`} tabIndex={-1}
          style={{ left: arrivalDetail.left, top: arrivalDetail.top, width: arrivalDetail.width, maxHeight: arrivalDetail.height }}>
          <div className="hourly-arrivals-heading"><strong>Voyages arrivés à {arrivalDetail.hour}</strong><button type="button" aria-label="Fermer les voyages arrivés" onClick={() => { setArrivalDetail(null); arrivalTrigger.current?.focus({ preventScroll: true }); }}><XCircle size={18} /></button></div>
          <ul>{arrivalDetail.codes.map((code) => <li key={code}>{code}</li>)}</ul>
          <small>{arrivalDetail.codes.length} {arrivalDetail.codes.length === 1 ? "voyage" : "voyages"}</small>
        </div>, expanded && expandedPanel.current ? expandedPanel.current : document.body,
      )}
    </div>
  );
}

function Composition({ snapshot, session, onPlayer }: { snapshot: Snapshot; session: Session; onPlayer: (player: Player) => void }) {
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [fieldMode, setFieldMode] = useState(false);
  const [compositionView, setCompositionView] = useState<CompositionViewId>("full");
  const [customStart, setCustomStart] = useState(snapshot.match.periodStart ?? "13:00");
  const [customEnd, setCustomEnd] = useState(snapshot.match.periodEnd ?? "22:30");
  const [customComposition, setCustomComposition] = useState<{ label: string; players: Player[] } | null>(null);
  const [customLoading, setCustomLoading] = useState(false);
  const [customError, setCustomError] = useState("");
  const customRequestRef = useRef(0);
  const customPeriodOptions = buildClockOptions(snapshot.match.periodStart, snapshot.match.periodEnd);
  const selectedPeriod = compositionView === "first" || compositionView === "second"
    ? snapshot.compositionPeriods?.[compositionView]
    : null;
  const selectedQuarter = compositionView.startsWith("q")
    ? snapshot.compositionPeriods?.quarters?.find((quarter) => quarter.id === compositionView)
    : null;
  const periodPlayers = compositionView === "full"
    ? snapshot.players
    : compositionView === "custom"
      ? customComposition?.players ?? snapshot.players
      : selectedPeriod?.players ?? selectedQuarter?.players ?? snapshot.players;
  const periodLabel = compositionView === "full"
    ? snapshot.match.timeRangeLabel
    : compositionView === "custom"
      ? customComposition?.label ?? `${customStart} - ${customEnd}`
      : selectedPeriod?.label ?? selectedQuarter?.label ?? snapshot.match.timeRangeLabel;
  const groups = buildCompositionGroups(periodPlayers);
  const selectedPlayer = selectedName ? periodPlayers.find((player) => player.name === selectedName) ?? null : null;
  const categoryWinnerNames = new Set(
    [
      snapshot.highlights.bestScorer?.name,
      snapshot.highlights.bestPasser?.name,
      snapshot.highlights.defensiveWall?.name,
    ].filter((name): name is string => Boolean(name)),
  );
  const jerseyNumbers = buildJerseyNumbers(snapshot.players);
  const roleVolumes = new Map(compositionLines.map((line) => [line.role, {
    count: groups[line.role].length,
    percent: percentValue(groups[line.role].length, periodPlayers.length),
  }]));
  const compositionSummary = `${periodPlayers.length} joueurs - ${groups.Attaquant.length} Attaque / ${groups.Milieu.length} Milieu / ${groups.Défenseur.length} Défense`;

  useEffect(() => {
    document.body.classList.toggle("composition-field-active", fieldMode);
    return () => document.body.classList.remove("composition-field-active");
  }, [fieldMode]);

  useEffect(() => {
    customRequestRef.current += 1;
    setCompositionView("full");
    setCustomStart(snapshot.match.periodStart ?? "13:00");
    setCustomEnd(snapshot.match.periodEnd ?? "22:30");
    setCustomComposition(null);
    setCustomError("");
  }, [snapshot.importedAt, snapshot.match.periodStart, snapshot.match.periodEnd]);

  useEffect(() => {
    if (selectedName && !periodPlayers.some((player) => player.name === selectedName)) setSelectedName(null);
  }, [compositionView, customComposition, selectedName, periodPlayers]);

  function selectCompositionView(next: CompositionViewId) {
    customRequestRef.current += 1;
    setCompositionView(next);
    setCustomError("");
    if (next !== "custom") setCustomComposition(null);
  }

  async function applyCustomComposition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestId = ++customRequestRef.current;
    setCustomLoading(true);
    setCustomError("");
    try {
      const result = await fetchCompositionRange(session, customStart, customEnd);
      if (requestId !== customRequestRef.current) return;
      setCustomComposition(result);
      setCompositionView("custom");
    } catch (error) {
      if (requestId !== customRequestRef.current) return;
      setCustomError(error instanceof Error ? error.message : "La sous-plage n'a pas pu être chargée.");
    } finally {
      if (requestId === customRequestRef.current) setCustomLoading(false);
    }
  }

  return (
    <section className={fieldMode ? "composition-page is-field-mode" : "composition-page"}>
      <header className="composition-header">
        <div>
          <p className="eyebrow">03 - Composition</p>
          <h2>Composition</h2>
          <span>{snapshot.agency.name} - Match du {formatDate(snapshot.match.lastOperation ?? snapshot.match.date)} - Plage active : {snapshot.match.timeRangeLabel}</span>
          <small className="composition-period-label" aria-live="polite">Vue affichée : {periodLabel}</small>
          <ActivePeriodBadge snapshot={snapshot} />
        </div>
        <div className="composition-header-actions">
          <div className="composition-period-controls">
            <div className="composition-control-group">
              <span>Périodes du match</span>
              <div className="composition-half-switch" role="group" aria-label="Périodes du match">
            {([
              ["full", "Match complet"],
              ["first", "1ère mi-temps"],
              ["second", "2ème mi-temps"],
            ] as const).map(([value, label]) => (
              <button
                className={compositionView === value ? "is-active" : ""}
                key={value}
                type="button"
                aria-pressed={compositionView === value}
                onClick={() => selectCompositionView(value)}
              >
                {label}
              </button>
            ))}
              </div>
            </div>
            <div className="composition-control-group">
              <span>Quarts-temps</span>
              <div className="composition-half-switch" role="group" aria-label="Quarts-temps">
                {([
                  ["q1", "1er quart"],
                  ["q2", "2e quart"],
                  ["q3", "3e quart"],
                  ["q4", "4e quart"],
                ] as const).map(([value, label]) => (
                  <button
                    className={compositionView === value ? "is-active" : ""}
                    key={value}
                    type="button"
                    aria-pressed={compositionView === value}
                    onClick={() => selectCompositionView(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <form className="composition-custom-range" onSubmit={applyCustomComposition}>
              <span>Vue personnalisée</span>
              <div className="composition-custom-fields">
                <label>
                  <span>Début</span>
                  <select aria-label="Début de la vue personnalisée" value={customStart} onChange={(event) => setCustomStart(event.target.value)}>
                    {customPeriodOptions.map((time) => <option key={`custom-start-${time}`} value={time}>{time}</option>)}
                  </select>
                </label>
                <b aria-hidden="true">à</b>
                <label>
                  <span>Fin</span>
                  <select aria-label="Fin de la vue personnalisée" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)}>
                    {customPeriodOptions.map((time) => <option key={`custom-end-${time}`} value={time}>{time}</option>)}
                  </select>
                </label>
                <button className="composition-range-apply" type="submit" disabled={customLoading}>
                  <RefreshCw size={14} className={customLoading ? "is-spinning" : ""} />
                  {customLoading ? "Chargement" : "Afficher"}
                </button>
              </div>
              <small>Dans la plage active · pas de 30 min · KPI globaux inchangés</small>
              {customError && <small className="composition-range-error" role="alert">{customError}</small>}
            </form>
          </div>
          <button className="secondary-on-dark" type="button" onClick={() => setFieldMode((current) => !current)}>
            {fieldMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            {fieldMode ? "Sortir du mode Terrain" : "Mode terrain"}
          </button>
        </div>
      </header>

      <div className="composition-arena">
        <div className="composition-stands top" aria-hidden="true">
          {Array.from({ length: 48 }).map((_, index) => <span key={`top-${index}`} />)}
        </div>
        <div className="composition-stands bottom" aria-hidden="true">
          {Array.from({ length: 48 }).map((_, index) => <span key={`bottom-${index}`} />)}
        </div>
        <div className="composition-led left" aria-hidden="true">STEF MATCH CENTER</div>
        <div className="composition-led right" aria-hidden="true">ENSEMBLE SUR LE TERRAIN</div>

        <div className="composition-scoreboard" aria-label="Résumé de la composition">
          <span>STEF MATCH CENTER</span>
          <strong>COMPOSITION</strong>
          <small>{compositionSummary} · {periodLabel}</small>
        </div>

        <div className="composition-layout">
          <div className="composition-stage">
            <div className="touchline-bench left" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="touchline-bench right" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>

            <div className="formation-pitch" aria-label="Terrain de composition">
              <div className="formation-goal left" aria-hidden="true" />
              <div className="formation-goal right" aria-hidden="true" />
              <div className="formation-box left" aria-hidden="true" />
              <div className="formation-box right" aria-hidden="true" />
              <div className="formation-half" aria-hidden="true" />
              <div className="formation-circle" aria-hidden="true" />

              {compositionLines.map((line, lineIndex) => {
                const players = groups[line.role];
                const rows = splitFormationRows(players);
                return (
                  <section className={`formation-zone ${line.zone}`} key={line.role} aria-label={`${line.title} - ${line.code}`}>
                    <div className="formation-zone-label">
                      <span>{operationLabel(line.code)}</span>
                      <strong>{line.title}</strong>
                      <small>{line.helper}</small>
                      <b>{players.length} joueur(s)</b>
                    </div>
                    <div className="formation-rows">
                      {rows.length === 0 ? (
                        <div className="formation-empty">Aucun joueur sur cette ligne</div>
                      ) : rows.map((row, rowIndex) => (
                        <div className="formation-row" key={`${line.role}-${rowIndex}`}>
                          {row.map((player, playerIndex) => {
                            const isSelected = selectedPlayer?.name === player.name;
                            const isDimmed = Boolean(selectedPlayer && !isSelected);
                            const isFeatured = categoryWinnerNames.has(player.name);
                            const className = [
                              "formation-player",
                              roleClass(player.role),
                              isSelected ? "is-selected" : "",
                              isDimmed ? "is-dimmed" : "",
                              isFeatured ? "is-featured" : "",
                            ].filter(Boolean).join(" ");
                            const style = {
                              animationDelay: `${lineIndex * 90 + (rowIndex * 8 + playerIndex) * 28}ms`,
                            } as CSSProperties;
                            return (
                              <button
                                className={className}
                                key={player.name}
                                type="button"
                                title={`${player.name} - ${displayRole(player.role)} - CHG ${player.byType.CHG} / ZONAGE ${player.byType.ZONAGE} / Réception ${player.byType.DECHG}`}
                                style={style}
                                onClick={() => setSelectedName(player.name)}
                              >
                                {isFeatured && <span className="formation-star" aria-label="Joueur clé par catégorie">★</span>}
                                <span className="formation-shirt" aria-hidden="true">
                                  <b>{formatJerseyNumber(jerseyNumbers.get(player.name) ?? 0)}</b>
                                  <em>{initials(player.name)}</em>
                                </span>
                                <span className="formation-player-copy">
                                  <strong>{player.name}</strong>
                                  <small>{operationLabel(roleCode(player.role))} - {formatNumber(player.operations)} ops</small>
                                  <i>{player.dominantShare}% sur ce poste</i>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>

          <aside className="composition-side-panel" aria-label="Lecture de la composition">
            {selectedPlayer ? (
              <div className="composition-player-panel">
                <button className="composition-panel-close" type="button" onClick={() => setSelectedName(null)} aria-label="Fermer la sélection">
                  ×
                </button>
                <span>Joueur sélectionné</span>
                <h3>{selectedPlayer.name}</h3>
                <p>{displayRole(selectedPlayer.role)} - {operationLabel(roleCode(selectedPlayer.role))}</p>
                <div className="composition-player-stats">
                  <div>
                    <strong>{formatNumber(selectedPlayer.operations)}</strong>
                    <small>opérations</small>
                  </div>
                  <div>
                    <strong>{selectedPlayer.dominantShare}%</strong>
                    <small>poste dominant</small>
                  </div>
                  <div>
                    <strong>{selectedPlayer.polyvalence}%</strong>
                    <small>polyvalence</small>
                  </div>
                </div>
                <div className="composition-mini-bars">
                  <StatLine label="Attaque - CHG" value={selectedPlayer.attackPercent} raw={selectedPlayer.byType.CHG} />
                  <StatLine label="Milieu - ZONAGE" value={selectedPlayer.midfieldPercent} raw={selectedPlayer.byType.ZONAGE} />
                  <StatLine label="Défense - Réception" value={selectedPlayer.defensePercent} raw={selectedPlayer.byType.DECHG} />
                </div>
                <button className="primary-button compact" type="button" onClick={() => onPlayer(selectedPlayer)}>
                  Voir la fiche joueur
                  <ArrowRight size={16} />
                </button>
              </div>
            ) : (
              <div className="composition-player-panel empty">
                <span>Lecture coach</span>
                <h3>Cliquer sur un maillot</h3>
                <p>Le terrain montre la répartition par catégorie : CHG en attaque, ZONAGE au milieu, Défense · Réception.</p>
              </div>
            )}

            <div className="composition-lineup-card">
              <span>Répartition terrain</span>
              {compositionLines.map((line) => {
                const volume = roleVolumes.get(line.role);
                return (
                  <div className={`lineup-row ${line.zone}`} key={line.role}>
                    <strong>{line.title}</strong>
                    <b>{groups[line.role].length} joueur(s)</b>
                    <small>{volume ? `${volume.percent}% des joueurs` : "Aucun joueur"}</small>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}

function Coach({
  snapshot,
  session,
  leagueConfig,
  liveScore,
  onPlayer,
  onComposition,
}: {
  snapshot: Snapshot;
  session: Session;
  leagueConfig: LeagueConfig;
  liveScore: ActiveScoreState | null;
  onPlayer: (player: Player) => void;
  onComposition: () => void;
}) {
  const [coachMode, setCoachMode] = useState(false);
  const [coachBoardMode, setCoachBoardMode] = useState<"view" | "edit">("view");
  const [mercatoMode, setMercatoMode] = useState<"view" | "edit">("view");
  const [redCardsMode, setRedCardsMode] = useState<"view" | "edit">("view");
  const [coachPlan, setCoachPlan] = useState<CauseriePlan>(() => buildEmptyCauseriePlan());
  const [coachDraft, setCoachDraft] = useState<CauseriePlan>(() => buildEmptyCauseriePlan());
  const [mercatoDraft, setMercatoDraft] = useState("");
  const [mercatoProfilesDraft, setMercatoProfilesDraft] = useState<MercatoProfiles>({});
  const [redCardsDraft, setRedCardsDraft] = useState("");
  const [savingCoachPlan, setSavingCoachPlan] = useState(false);
  const [savingMercato, setSavingMercato] = useState(false);
  const [savingRedCards, setSavingRedCards] = useState(false);
  const [coachBoardFeedback, setCoachBoardFeedback] = useState<CauserieToast>(null);
  const [conflictingCoachPlan, setConflictingCoachPlan] = useState<CauseriePlan | null>(null);
  const coachEditingRef = useRef(false);
  coachEditingRef.current = coachBoardMode === "edit" || mercatoMode === "edit" || redCardsMode === "edit";
  const [mercatoProfileFeedback, setMercatoProfileFeedback] = useState<{ tone: "success" | "error"; detail: string } | null>(null);
  const actions = coachDecisionActions(snapshot);
  const targetPercent = snapshot.performanceCriteria?.scoreTargetPercent ?? leagueConfig.scoreTargetPercent;
  const footballScore = buildFootballScore(snapshot, targetPercent, liveScore);
  const yellowCards = snapshot.yellowCards ?? [];
  const yellowCardAudit = snapshot.yellowCardAudit;
  const disciplineStatus = yellowCardStatus(yellowCardAudit);
  const redCardEntries = redCardsDraft.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
  const focusPlayers = uniquePlayers([
    ...snapshot.coach.progressPlayers,
    ...snapshot.coach.playersInForm,
    ...snapshot.coach.polyvalents,
    ...snapshot.coach.specialists,
  ]).slice(0, 4);
  const decisionTone = !footballScore.available ? "missing" : footballScore.goalsFor > footballScore.goalsAgainst ? "safe" : "watch";
  const decisionLabel = !footballScore.available ? "Données à compléter" : footballScore.goalsFor > footballScore.goalsAgainst ? "Collectif sous contrôle" : "Point d'attention prioritaire";
  const primaryAction = actions[0];
  const activeCoachPlan = coachBoardMode === "edit" ? coachDraft : coachPlan;
  const activeMercatoText = mercatoMode === "edit" ? mercatoDraft : coachPlan.mercato;
  const activeMercatoProfiles = mercatoMode === "edit" ? mercatoProfilesDraft : coachPlan.mercatoProfiles;
  const activeMercatoEntrants = parseMercatoEntrants(activeMercatoText);
  const missingMercatoProfiles = activeMercatoEntrants.filter((entrant) => !activeMercatoProfiles[entrant.key]);
  const coachActionFields = [
    { field: "tactic" as const, label: "Priorité terrain", placeholder: "Ex. Sécuriser les positions prioritaires avant le prochain départ." },
    { field: "priority" as const, label: "Zone à surveiller", placeholder: "Ex. Contrôler la zone ou le voyage à suivre en priorité." },
    { field: "arbitration" as const, label: "Équilibre d'équipe", placeholder: "Ex. Renforcer la ligne qui a besoin d'un appui immédiat." },
  ];

  useEffect(() => {
    document.body.classList.toggle("coach-room-active", coachMode);
    return () => document.body.classList.remove("coach-room-active");
  }, [coachMode]);

  useEffect(() => {
    let cancelled = false;
    const emptyPlan = buildEmptyCauseriePlan();
    if (coachEditingRef.current) return;
    setCoachPlan(emptyPlan);
    setCoachDraft(emptyPlan);
    setCoachBoardMode("view");
    setMercatoMode("view");
    setMercatoDraft("");
    setMercatoProfilesDraft({});
    setRedCardsMode("view");
    setRedCardsDraft("");
    setCoachBoardFeedback(null);
    setMercatoProfileFeedback(null);
    fetchCauseriePlan(session, snapshot)
      .then((remotePlan) => {
        if (cancelled || coachEditingRef.current) return;
        const nextPlan = remotePlan ? normalizeCauseriePlan(remotePlan) : emptyPlan;
        const visiblePlan = hasManualCauserieContent(nextPlan, snapshot) ? nextPlan : { ...emptyPlan, revision: nextPlan.revision };
        setCoachPlan(visiblePlan);
        setCoachDraft(visiblePlan);
        setMercatoDraft(visiblePlan.mercato);
        setMercatoProfilesDraft(visiblePlan.mercatoProfiles);
        setRedCardsDraft(visiblePlan.redCards);
      })
      .catch(() => {
        if (!cancelled) {
          setCoachBoardFeedback({
            title: "Plan non synchronisé",
            detail: "Le plan reste vide jusqu'à sa saisie.",
            tone: "warning",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [session, snapshot]);

  function startCoachBoardEdit() {
    setCoachDraft(coachPlan);
    setCoachBoardMode("edit");
    setCoachBoardFeedback(null);
  }

  function cancelCoachBoardEdit() {
    setCoachDraft(coachPlan);
    setCoachBoardMode("view");
    setCoachBoardFeedback(null);
  }

  function startRedCardsEdit() {
    setRedCardsDraft(coachPlan.redCards);
    setRedCardsMode("edit");
    setCoachBoardFeedback(null);
  }

  function cancelRedCardsEdit() {
    setRedCardsDraft(coachPlan.redCards);
    setRedCardsMode("view");
    setCoachBoardFeedback(null);
  }

  function updateCoachDraft(field: keyof CauseriePlan["coach"], value: string) {
    const maxLength = field === "review" ? 80 : 120;
    setCoachDraft((current) => ({
      ...current,
      coach: {
        ...current.coach,
        [field]: value.slice(0, maxLength),
      },
    }));
  }

  function updateMercato(value: string) {
    setMercatoProfileFeedback(null);
    setMercatoDraft(value.slice(0, 240));
  }

  function startMercatoEdit() {
    setMercatoDraft(coachPlan.mercato);
    setMercatoProfilesDraft(coachPlan.mercatoProfiles);
    setMercatoMode("edit");
    setMercatoProfileFeedback(null);
  }

  function cancelMercatoEdit() {
    setMercatoDraft(coachPlan.mercato);
    setMercatoProfilesDraft(coachPlan.mercatoProfiles);
    setMercatoMode("view");
    setMercatoProfileFeedback(null);
  }

  function updateMercatoProfile(key: string, profile: MercatoProfile) {
    if (savingMercato || savingCoachPlan) return;
    setMercatoProfilesDraft((current) => {
      return normalizeMercatoProfiles({ ...current, [key]: profile }, mercatoDraft);
    });
    setMercatoProfileFeedback(null);
  }

  async function saveMercato() {
    if (savingMercato || savingCoachPlan) return;
    const mercato = mercatoDraft.trim();
    const missingProfile = parseMercatoEntrants(mercato).find((entrant) => !mercatoProfilesDraft[entrant.key]);
    if (missingProfile) {
      const remaining = parseMercatoEntrants(mercato).filter((entrant) => !mercatoProfilesDraft[entrant.key]).length;
      setMercatoProfileFeedback({
        tone: "error",
        detail: `${remaining} profil${remaining > 1 ? "s" : ""} à choisir. Sélectionne Femme ou Homme pour chaque arrivant avant l'enregistrement.`,
      });
      return;
    }
    const nextPlan = normalizeCauseriePlan({
      ...coachPlan,
      mercato,
      mercatoProfiles: normalizeMercatoProfiles(mercatoProfilesDraft, mercato),
      updatedAt: new Date().toISOString(),
    });

    setSavingMercato(true);
    setMercatoProfileFeedback(null);
    try {
      const savedPlan = await saveCauseriePlan(session, snapshot, nextPlan);
      const normalizedPlan = normalizeCauseriePlan(savedPlan);
      setCoachPlan(normalizedPlan);
      setCoachDraft((current) => ({ ...current, mercato: normalizedPlan.mercato, mercatoProfiles: normalizedPlan.mercatoProfiles }));
      setMercatoDraft(normalizedPlan.mercato);
      setMercatoProfilesDraft(normalizedPlan.mercatoProfiles);
      setMercatoMode("view");
      setMercatoProfileFeedback({ tone: "success", detail: "Mercato enregistré et synchronisé avec la Feuille de match." });
    } catch (error) {
      if (error instanceof CauserieConflictError) setConflictingCoachPlan(error.serverPlan);
      setMercatoProfileFeedback({
        tone: "error",
        detail: error instanceof Error ? `Mercato non enregistré : ${error.message}` : "Mercato non enregistré. Vérifie la connexion puis réessaie.",
      });
    } finally {
      setSavingMercato(false);
    }
  }

  async function saveCoachBoard() {
    if (savingCoachPlan || savingMercato) return;
    const nextPlan = {
      ...coachDraft,
      redCards: redCardsDraft.trim(),
      attack: padPlanLines(coachDraft.attack),
      midfield: padPlanLines(coachDraft.midfield),
      defense: padPlanLines(coachDraft.defense),
      mercato: coachPlan.mercato,
      mercatoProfiles: coachPlan.mercatoProfiles,
      coach: {
        tactic: coachDraft.coach.tactic.trim(),
        priority: coachDraft.coach.priority.trim(),
        arbitration: coachDraft.coach.arbitration.trim(),
        review: coachDraft.coach.review.trim(),
      },
      updatedAt: new Date().toISOString(),
    };

    setSavingCoachPlan(true);
    try {
      const savedPlan = await saveCauseriePlan(session, snapshot, nextPlan);
      const normalizedPlan = normalizeCauseriePlan(savedPlan);
      setCoachPlan(normalizedPlan);
      setCoachDraft(normalizedPlan);
      setCoachBoardMode("view");
      setCoachBoardFeedback({
        title: "Plan d'action enregistré",
        detail: "Le tableau du coach est à jour pour l'équipe.",
        tone: "success",
      });
    } catch (error) {
      if (error instanceof CauserieConflictError) {
        setConflictingCoachPlan(error.serverPlan);
        setCoachBoardFeedback({ title: "Conflit de sauvegarde", detail: error.message, tone: "error" });
        return;
      }
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        setCoachBoardFeedback({ title: "Plan non enregistré", detail: error.message, tone: "error" });
        return;
      }
      setCoachPlan(nextPlan);
      setCoachDraft(nextPlan);
      setCoachBoardMode("view");
      writeLocalCauseriePlan(snapshot, nextPlan);
      setCoachBoardFeedback({
        title: "Sauvegarde locale uniquement",
        detail: "Le texte est conservé sur ce poste, mais il n'est pas encore partagé.",
        tone: "warning",
      });
    } finally {
      setSavingCoachPlan(false);
      window.setTimeout(() => setCoachBoardFeedback(current => current?.tone === "error" ? current : null), 3400);
    }
  }

  async function saveRedCards() {
    const nextPlan = normalizeCauseriePlan({ ...coachPlan, redCards: redCardsDraft.trim() });
    setSavingRedCards(true);
    try {
      const savedPlan = await saveCauseriePlan(session, snapshot, nextPlan);
      const normalizedPlan = normalizeCauseriePlan(savedPlan);
      setCoachPlan(normalizedPlan);
      setCoachDraft(normalizedPlan);
      setRedCardsDraft(normalizedPlan.redCards);
      setRedCardsMode("view");
      setCoachBoardFeedback({
        title: "Cartons rouges enregistrés",
        detail: "La saisie manuelle est enregistrée pour cette agence et cette journée.",
        tone: "success",
      });
    } catch (error) {
      if (error instanceof CauserieConflictError) {
        setConflictingCoachPlan(error.serverPlan);
        setCoachBoardFeedback({ title: "Conflit de sauvegarde", detail: error.message, tone: "error" });
        return;
      }
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        setCoachBoardFeedback({ title: "Saisie non enregistrée", detail: error.message, tone: "error" });
        return;
      }
      setCoachPlan(nextPlan);
      setCoachDraft(nextPlan);
      setRedCardsDraft(nextPlan.redCards);
      setRedCardsMode("view");
      writeLocalCauseriePlan(snapshot, nextPlan);
      setCoachBoardFeedback({
        title: "Sauvegarde locale uniquement",
        detail: "Les cartons rouges sont conservés sur ce poste, mais ne sont pas partagés.",
        tone: "warning",
      });
    } finally {
      setSavingRedCards(false);
      window.setTimeout(() => setCoachBoardFeedback(current => current?.tone === "error" ? current : null), 3400);
    }
  }

  return (
    <section className={coachMode ? "coach-page coach-room coach-decision-page is-coach-mode" : "coach-page coach-room coach-decision-page"}>
      <header className="coach-decision-header">
        <div>
          <p className="eyebrow">04 - Coach</p>
          <h2>Plan d'action du jour</h2>
          <p>{snapshot.agency.name} · Match du {formatDate(snapshot.match.lastOperation ?? snapshot.match.date)} · {snapshot.match.timeRangeLabel}</p>
          <ActivePeriodBadge snapshot={snapshot} />
        </div>
        <div className="coach-decision-header-actions">
          <div className={`coach-league-badge ${leagueConfig.tone}`}>
            <LeagueIcon leagueId={leagueConfig.id} />
            <span>Ligue active</span>
            <strong>{leagueConfig.label}</strong>
          </div>
          <button className="secondary-on-dark" type="button" onClick={() => setCoachMode((current) => !current)}>
            {coachMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            {coachMode ? "Quitter le mode plein écran" : "Mode briefing"}
          </button>
          <button className="secondary-on-dark" type="button" onClick={onComposition}><Shirt size={16} /> Composition</button>
        </div>
      </header>

      <main className="coach-decision-scene">
        <section className="coach-command-grid">
          <article className={`coach-command-card ${decisionTone}`}>
            <div className="coach-command-heading">
              <span>Décision du jour</span>
              <strong>{decisionLabel}</strong>
            </div>
            <div className="coach-score-context">
              <div>
                <small>{footballScore.customized?"Score personnalisé":"Score opérationnel"}</small>
                <b>{footballScore.available ? `${footballScore.goalsFor} - ${footballScore.goalsAgainst}` : "— - —"}</b>
                {footballScore.customized && footballScore.referenceScore?.status==="available" &&
                  <small>Référence : {footballScore.referenceScore.goalsFor} - {footballScore.referenceScore.goalsAgainst}</small>}
              </div>
              <div>
                <small>Objectif ligue</small>
                <b>{formatNumber(targetPercent)}%</b>
              </div>
            </div>
            <div className="coach-command-action">
              <span>Priorité immédiate</span>
              <strong>{primaryAction.title}</strong>
              <p>{primaryAction.next}</p>
            </div>
            <p className="coach-motivation">{teamMotivationMessage(footballScore)}</p>
          </article>

          <section className="coach-context-panel" aria-labelledby="coach-context-title">
            <div className="coach-panel-heading">
              <div><span>Cadre de décision</span><h3 id="coach-context-title">Les repères du jour</h3></div>
              <span className="coach-context-mark" aria-hidden="true">●</span>
            </div>
            <div className="coach-context-list">
              <div><span>Plage active</span><strong>{snapshot.match.timeRangeLabel}</strong></div>
              <div><span>Activité suivie</span><strong>{formatNumber(snapshot.summary.operations)} opérations</strong></div>
              <div><span>Référence</span><strong>{leagueConfig.label} · {formatNumber(targetPercent)}%</strong></div>
              <div><span>Source</span><strong>Import Excel validé</strong></div>
            </div>
            <p className="coach-context-note">La feuille de match détaille les indicateurs. Ici, on se concentre sur la décision et la transmission à l'équipe.</p>
          </section>
        </section>

        <section className="coach-focus-grid">
          <article className="coach-panel coach-discipline-panel">
            <div className="coach-panel-heading">
              <div><span>Discipline</span><h3>Cartons du match</h3></div>
              <CreditCard size={21} />
            </div>
            <div className="coach-discipline-grid">
              <section className="coach-card-list coach-yellow-list" aria-label="Cartons jaunes">
                <div className="coach-discipline-heading"><span>Cartons jaunes</span><strong>{yellowCards.length}</strong></div>
                {yellowCardAudit?.sourceAvailable && (
                  <p className="coach-yellow-matrix-source">
                    Température : {disciplineStatus.temperature} · Chargement à quai : {disciplineStatus.loading}
                    {yellowCardAudit.byReason.other > 0 ? ` · Autres : ${yellowCardAudit.byReason.other}` : ""}
                  </p>
                )}
                {yellowCardAudit?.matrix.unlistedCandidates.length ? (
                  <div className="coach-yellow-matrix-alert" role="status">
                    <strong>{yellowCardAudit.matrix.unlistedCandidates.length} cartons récupérés dans la matrice Excel</strong>
                    <p>Absents de la liste finale Excel, ils ont été réintégrés au décompte à partir de la matrice calculée, sans doublon.</p>
                    <details>
                      <summary>Consulter les cartons réintégrés</summary>
                      <ul>{yellowCardAudit.matrix.unlistedCandidates.map((entry, index) => (
                        <li key={`${entry.source}-${entry.travelCode}-${index}`}>
                          <b>{entry.playerName}</b>
                          <small>{entry.time} · {entry.travelCode} · {entry.category === "temperature" ? "Prise de température" : "Chargement à quai"}</small>
                        </li>
                      ))}</ul>
                    </details>
                  </div>
                ) : null}
                {yellowCards.length > 0 ? (
                  <ul>
                    {yellowCards.map((card, index) => (
                      <li key={`${card.playerName}-${card.time}-${index}`}>
                        <b>{card.playerName}</b>
                        <small>{card.time}{card.operationType ? ` · ${card.operationType}` : ""}{card.reason ? ` · ${card.reason}` : ""}{card.travelCode ? ` · ${card.travelCode}` : ""}</small>
                      </li>
                    ))}
                  </ul>
                ) : <p>{disciplineStatus.empty}</p>}
                {disciplineStatus.notice && <p>{disciplineStatus.notice}</p>}
              </section>
              <section className="coach-card-list coach-red-list" aria-label="Cartons rouges">
                <div className="coach-discipline-heading">
                  <span>Cartons rouges</span>
                  <strong>{redCardEntries.length}</strong>
                </div>
                {redCardsMode === "edit" ? (
                  <textarea aria-label="Cartons rouges manuels" value={redCardsDraft} onChange={(event) => setRedCardsDraft(event.target.value.slice(0, 1000))} placeholder="Nom Prénom · heure · motif SST" rows={6} />
                ) : (
                  redCardEntries.length > 0 ? <ul>{redCardEntries.map((entry, index) => <li key={`${entry}-${index}`}><b>{entry}</b></li>)}</ul> : <p>Aucun carton rouge saisi manuellement.</p>
                )}
                <div className="coach-discipline-actions">
                  {redCardsMode === "view" ? (
                    <button className="secondary-button compact" type="button" onClick={startRedCardsEdit}><Edit3 size={15} /> Saisir</button>
                  ) : (
                    <><button className="secondary-button compact" type="button" onClick={cancelRedCardsEdit} disabled={savingRedCards}><XCircle size={15} /> Annuler</button><button className="primary-button compact" type="button" onClick={saveRedCards} disabled={savingRedCards}><Save size={15} /> {savingRedCards ? "Enregistrement..." : "Enregistrer"}</button></>
                  )}
                </div>
              </section>
            </div>
          </article>

          <article className="coach-panel coach-mercato-panel">
            <div className="coach-panel-heading">
              <div><span>Mercato</span><h3>Nouvel arrivant</h3></div>
              {mercatoMode === "view" ? (
                <button className="secondary-button compact" type="button" aria-label="Écrire le Mercato" onClick={startMercatoEdit}><Edit3 size={15} /> Écrire le Mercato</button>
              ) : (
                <div className="coach-mercato-heading-actions">
                  <button className="secondary-button compact" type="button" aria-label="Annuler la modification du Mercato" onClick={cancelMercatoEdit} disabled={savingMercato}><XCircle size={15} /> Annuler</button>
                  <button className="primary-button compact" type="button" aria-label="Enregistrer le Mercato" onClick={() => void saveMercato()} disabled={savingMercato || savingCoachPlan}><Save size={15} /> {savingMercato ? "Enregistrement..." : "Enregistrer le Mercato"}</button>
                </div>
              )}
              <Users size={21} />
            </div>
            <p className="coach-mercato-note">Un joueur par ligne, ou plusieurs noms complets séparés par « et », « / » ou une virgule. Choisis Femme ou Homme pour chaque arrivant ; les photos du carrousel se mettent à jour après enregistrement.</p>
            {mercatoMode === "edit" ? (
              <>
                <label className="coach-mercato-input">
                  <span className="sr-only">Nouvel arrivant du mercato</span>
                  <textarea aria-label="Nouvel arrivant du mercato" value={mercatoDraft} onChange={(event) => updateMercato(event.target.value)} placeholder="Ex. Accueillir Prénom NOM, nouveau renfort de l'équipe.\nOu : Prénom NOM, Prénom NOM" rows={5} disabled={savingMercato || savingCoachPlan} />
                </label>
                {activeMercatoEntrants.length > 0 && (
                  <div className="coach-mercato-profiles" aria-label="Profil des joueurs pour le carrousel">
                    <span className="coach-mercato-profiles-heading">Profil du joueur pour sa photo</span>
                    {activeMercatoEntrants.map((entrant) => (
                      <div className="coach-mercato-profile-row" key={entrant.id}>
                        <strong>{entrant.name}</strong>
                        <div role="group" aria-label={`Profil de ${entrant.name}`}>
                          <button type="button" className={activeMercatoProfiles[entrant.key] === "female" ? "is-selected" : ""} aria-label={`Femme pour ${entrant.name}`} aria-pressed={activeMercatoProfiles[entrant.key] === "female"} onClick={() => updateMercatoProfile(entrant.key, "female")} disabled={savingMercato || savingCoachPlan}>Femme</button>
                          <button type="button" className={activeMercatoProfiles[entrant.key] === "male" ? "is-selected" : ""} aria-label={`Homme pour ${entrant.name}`} aria-pressed={activeMercatoProfiles[entrant.key] === "male"} onClick={() => updateMercatoProfile(entrant.key, "male")} disabled={savingMercato || savingCoachPlan}>Homme</button>
                        </div>
                      </div>
                    ))}
                    <p className={`coach-mercato-profile-feedback${mercatoProfileFeedback ? ` is-${mercatoProfileFeedback.tone}` : missingMercatoProfiles.length ? " is-required" : " is-ready"}`} role="status" aria-live="polite">
                      {savingMercato
                        ? "Enregistrement du Mercato…"
                        : mercatoProfileFeedback?.detail
                          ?? (missingMercatoProfiles.length
                            ? `Choisis Femme ou Homme pour ${missingMercatoProfiles.length === 1 ? "cet arrivant" : `${missingMercatoProfiles.length} arrivants`}, puis enregistre pour mettre à jour les photos.`
                            : "Tous les profils sont choisis. Enregistre pour actualiser les photos du carrousel.")}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <p className={`coach-mercato-entry ${coachPlan.mercato.trim() ? "" : "is-empty"}`}>{coachPlan.mercato.trim() || "À renseigner par le coach"}</p>
            )}
            {mercatoMode === "view" && missingMercatoProfiles.length > 0 && (
              <p className="coach-mercato-profile-feedback is-required" role="status">
                {`Choix Femme/Homme manquant pour ${missingMercatoProfiles.map((entrant) => entrant.name).join(", ")}. Modifie le Mercato pour afficher les photos adaptées.`}
              </p>
            )}
            {mercatoMode === "view" && mercatoProfileFeedback && (
              <p className={`coach-mercato-profile-feedback is-${mercatoProfileFeedback.tone}`} role="status" aria-live="polite">{mercatoProfileFeedback.detail}</p>
            )}
          </article>
        </section>

        <section className="coach-actions-section" aria-labelledby="coach-actions-title">
          <div className="coach-section-heading">
            <div><span>Plan de jeu</span><h3 id="coach-actions-title">Priorités du chef de quai</h3><p className="coach-section-note">Les titres sont proposés par l'analyse. La consigne de chaque bulle est à renseigner par le chef de quai.</p></div>
            {coachBoardMode === "view" ? (
              <button className="secondary-button compact" type="button" onClick={startCoachBoardEdit}><Edit3 size={15} /> Écrire</button>
            ) : (
              <div className="coach-writing-actions"><button className="secondary-button compact" type="button" onClick={cancelCoachBoardEdit} disabled={savingCoachPlan}><XCircle size={15} /> Annuler</button><button className="primary-button compact" type="button" onClick={saveCoachBoard} disabled={savingCoachPlan || savingMercato}><Save size={15} /> {savingCoachPlan ? "Enregistrement..." : "Enregistrer"}</button></div>
            )}
          </div>
          {coachBoardFeedback && <div className={`coach-board-feedback ${coachBoardFeedback.tone}`}><strong>{coachBoardFeedback.title}</strong><span>{coachBoardFeedback.detail}</span></div>}
          {conflictingCoachPlan && <div role="alert"><p>Une autre version du brief est enregistrée. Ta saisie locale n'a pas été remplacée.</p><button type="button" className="secondary-button" onClick={() => {
            setCoachPlan(conflictingCoachPlan); setCoachDraft(conflictingCoachPlan);
            setMercatoDraft(conflictingCoachPlan.mercato); setMercatoProfilesDraft(conflictingCoachPlan.mercatoProfiles); setRedCardsDraft(conflictingCoachPlan.redCards);
            setCoachBoardMode("view"); setMercatoMode("view"); setRedCardsMode("view"); setConflictingCoachPlan(null);
          }}>Abandonner ma saisie et charger la version serveur</button></div>}
          <div className="coach-actions-grid">
            {actions.map((action, index) => {
              const actionField = coachActionFields[index];
              const value = activeCoachPlan.coach[actionField.field];
              return (
                <article className={`coach-action-card ${action.level}`} key={action.title}>
                  <span>0{index + 1} · {actionField.label}</span>
                  {coachBoardMode === "edit" ? (
                    <label className="coach-action-input">
                      <span className="sr-only">{actionField.label}, consigne du chef de quai</span>
                      <textarea aria-label={`${actionField.label}, consigne du chef de quai`} value={value} onChange={(event) => updateCoachDraft(actionField.field, event.target.value)} placeholder={actionField.placeholder} rows={3} />
                    </label>
                  ) : (
                    <p className={`coach-action-entry ${value.trim() ? "" : "is-empty"}`}>{value.trim() || "À renseigner par le chef de quai"}</p>
                  )}
                </article>
              );
            })}
          </div>
          <div className="coach-review-line">
            <span>Prochaine revue</span>
            {coachBoardMode === "edit" ? <input aria-label="Prochaine revue du plan" value={activeCoachPlan.coach.review} onChange={(event) => updateCoachDraft("review", event.target.value)} placeholder="Ex. 18:30" /> : <strong>{activeCoachPlan.coach.review.trim() || "À planifier"}</strong>}
          </div>
        </section>

        <section className="coach-players-section" aria-labelledby="coach-players-title">
          <div className="coach-section-heading"><div><span>Effectif terrain</span><h3 id="coach-players-title">Joueurs à regarder</h3></div><small>Cliquez pour ouvrir la fiche complète</small></div>
          <div className="coach-players-grid">
            {focusPlayers.length > 0 ? focusPlayers.map((player) => {
              const metric = playerLockerMetric(player, snapshot);
              return (
                <button className={`coach-player-card ${roleClass(player.role)}`} type="button" key={player.name} onClick={() => onPlayer(player)}>
                  <span className="coach-player-avatar">{initials(player.name)}</span>
                  <span><strong>{player.name}</strong><small>{displayRole(player.role)} · {metric.label}</small></span>
                  <b>{metric.value}</b>
                  <ArrowRight size={17} />
                </button>
              );
            }) : <p className="coach-empty-state">Aucun joueur significatif à signaler sur le dernier import.</p>}
          </div>
        </section>

      </main>
    </section>
  );
}

function PlayerSheet({ snapshot, player, onBack, onSelect }: { snapshot: Snapshot; player: Player; onBack: () => void; onSelect: (player: Player) => void }) {
  const profile = playerProfile(player);

  return (
    <div className="player-page">
      <section className="player-hero">
        <button className="ghost-button" type="button" onClick={onBack}>
          <ChevronLeft size={18} />
          Retour terrain
        </button>
        <div className="player-identity">
          <div className="player-avatar">{initials(player.name)}</div>
          <div>
            <p className="eyebrow">Fiche joueur</p>
            <h2>{player.name}</h2>
          <span>{displayRole(player.role)} · {operationLabel(roleCode(player.role))}</span>
          </div>
        </div>
        <label className="player-select">
          Changer de joueur
          <select
            value={player.name}
            onChange={(event) => {
              const nextPlayer = snapshot.players.find((item) => item.name === event.target.value);
              if (nextPlayer) onSelect(nextPlayer);
            }}
          >
            {snapshot.players.map((item) => (
              <option key={item.name} value={item.name}>{item.name}</option>
            ))}
          </select>
        </label>
      </section>

      <section className="metric-row essential">
        <Metric icon={Target} label="Indice volume" value={`${player.volumeIndex}`} detail={`Contribution équipe ${player.contributionPercent}%`} tone="primary" />
        <Metric icon={Shirt}
          label={player.roleSource === "dated-assignment" ? "Poste attribué" : player.roleSource === "observed-activity" ? "Rôle observé" : "Rôle indiqué"}
          value={displayRole(player.role)}
          detail={player.roleSource === "observed-activity" ? `Déduit de l’activité dominante · ${player.dominantShare}%` : `${player.dominantShare}% de l’activité majoritaire`}
        />
        <Metric icon={Sparkles} label="Polyvalence" value={`${player.polyvalence}%`} detail={`${player.operationTypes} activité(s)`} />
        <Metric icon={Clock3} label="Activité" value={playerTimeRange(player)} detail="Première - dernière opération" />
      </section>

      <section className="section-card split-section">
        <div>
          <SectionTitle title="Répartition individuelle" subtitle="CHG, Réception et ZONAGE sur le match importé." />
          <div className="stat-bars">
            <StatLine label="Attaque · CHG" value={player.attackPercent} raw={player.byType.CHG} />
            <StatLine label="Milieu · ZONAGE" value={player.midfieldPercent} raw={player.byType.ZONAGE} />
            <StatLine label="Défense · Réception" value={player.defensePercent} raw={player.byType.DECHG} />
          </div>
        </div>
        <div className="player-reading">
          <span>Lecture coach</span>
          <strong>{profile.title}</strong>
          <p>{profile.detail}</p>
          <b>{profile.evolution}</b>
        </div>
      </section>
    </div>
  );
}

function TvMode({ snapshot, session, liveScore, causerieRevision, onExit }: { snapshot: Snapshot; session: Session; liveScore: ActiveScoreState | null; causerieRevision: string | null; onExit: () => void }) {
  const footballScore=buildFootballScore(snapshot,snapshot.performanceCriteria?.scoreTargetPercent ?? 50,liveScore);
  const [focusMode, setFocusMode] = useState(false);

  useEffect(() => {
    document.body.classList.toggle("tv-focus-active", focusMode);
    return () => document.body.classList.remove("tv-focus-active");
  }, [focusMode]);

  useEffect(() => {
    function syncFullscreenState() {
      if (document.fullscreenElement) setFocusMode(true);
      else if (document.fullscreenEnabled) setFocusMode(false);
    }
    document.addEventListener("fullscreenchange", syncFullscreenState);
    return () => document.removeEventListener("fullscreenchange", syncFullscreenState);
  }, []);

  async function toggleFocusMode() {
    if (focusMode) {
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => undefined);
      }
      setFocusMode(false);
      return;
    }
    setFocusMode(true);
    if (!document.fullscreenEnabled) return;
    const request = document.documentElement.requestFullscreen?.();
    if (request) await request.catch(() => undefined);
  }

  return (
    <section className={`${focusMode ? "tv-mode is-focus" : "tv-mode"}`}>
      <div className="tv-header">
        <div>
          <p>STEF MATCH CENTER</p>
          <h2>{snapshot.agency.name}</h2>
          <ActivePeriodBadge snapshot={snapshot} className="tv-period-badge" />
          <p className="tv-custom-score" aria-label="Score du MATCH">
            {footballScore.customized?"Score personnalisé":"Score de référence"} :
            <strong> {footballScore.available
              ? footballScore.goalsFor+" – "+footballScore.goalsAgainst : "— – —"}</strong>
            {footballScore.customized&&footballScore.referenceScore?.status==="available"&&
              <span> · Référence {footballScore.referenceScore.goalsFor} – {footballScore.referenceScore.goalsAgainst}</span>}
          </p>
        </div>
        <div className="tv-header-actions">
          <button className="secondary-on-dark" type="button" onClick={onExit}>
            <ArrowLeft size={16} />
            Quitter le brief équipe
          </button>
          <button className="secondary-on-dark" type="button" onClick={toggleFocusMode} aria-pressed={focusMode}>
            {focusMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            {focusMode ? "Quitter le plein écran" : "Mode plein écran"}
          </button>
        </div>
      </div>
      <BriefTeamPlan key={causerieStorageKey(snapshot)} snapshot={snapshot} session={session} causerieRevision={causerieRevision} />
    </section>
  );
}

function MatchCoachPlan({ plan, onCoach }: { plan: CauseriePlan | null; onCoach: () => void }) {
  const fields = [
    ["tactic", "Priorité terrain"],
    ["priority", "Zone à surveiller"],
    ["arbitration", "Équilibre d'équipe"],
  ] as const;
  return (
    <section className="match-coach-plan" aria-label="Plan de jeu du chef de quai">
      <header>
        <div><p className="eyebrow">Plan de jeu</p><h3>Priorités du chef de quai</h3></div>
        <button className="secondary-on-dark" type="button" onClick={onCoach} title="Modifier le plan de jeu dans Coach"><Edit3 size={16} /> Coach</button>
      </header>
      <div className="match-coach-plan-grid">
        {fields.map(([field, label], index) => (
          <article key={field}>
            <h4>0{index + 1} · {label}</h4>
            <p className={plan?.coach[field].trim() ? "" : "is-empty"}>{plan?.coach[field].trim() || "À renseigner dans Coach"}</p>
          </article>
        ))}
      </div>
      <p className="match-coach-plan-review"><span>Prochaine revue</span><strong>{plan?.coach.review.trim() || "À planifier"}</strong></p>
    </section>
  );
}

function BriefTeamPlan({ snapshot, session, sharedPlan, causerieRevision, onPlanSaved }: { snapshot: Snapshot; session: Session; sharedPlan?: { ready: boolean; plan: CauseriePlan | null }; causerieRevision?: string | null; onPlanSaved?: (plan: CauseriePlan) => void }) {
  const [planMode, setPlanMode] = useState<"view" | "edit">("view");
  const [plan, setPlan] = useState<CauseriePlan>(() => buildEmptyCauseriePlan());
  const [planDraft, setPlanDraft] = useState<CauseriePlan>(() => buildEmptyCauseriePlan());
  const [savingPlan, setSavingPlan] = useState(false);
  const [feedback, setFeedback] = useState<CauserieToast>(null);
  const [conflictingPlan, setConflictingPlan] = useState<CauseriePlan | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; label: string } | null>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const planModeRef = useRef(planMode);
  planModeRef.current = planMode;
  // An unconfirmed draft must never be treated as the server plan by Coach,
  // the PDF, another agency, or a read-only session.
  const draftKey = session.agency.canImport ? `stef-brief-draft:${session.agency.code}:${snapshot.match.date}` : null;
  const editing = useRef<{ key: string; stored: string | null; last: CauseriePlan } | null>(null);
  const [backupWarning, setBackupWarning] = useState(false);

  useLayoutEffect(() => {
    const current = editing.current;
    if (planMode !== "edit" || !draftKey || current?.key !== draftKey || planDraft === current.last) return;
    current.last = planDraft;
    const value = JSON.stringify(planDraft);
    // Do not silently overwrite a different tab's more recent local backup.
    if (readStorageValue("local", draftKey) === current.stored) {
      writeStorageValue("local", draftKey, value);
      if (readStorageValue("local", draftKey) === value) {
        current.stored = value;
        setBackupWarning(false);
        return;
      }
    }
    setBackupWarning(true);
  }, [planMode, draftKey, planDraft]);
  const sharedPlanReady = sharedPlan?.ready;
  const sharedPlanValue = sharedPlan?.plan;

  useLayoutEffect(() => {
    if (!lightboxImage) return;
    const dialog = lightboxRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const background = Array.from(document.body.children).filter((element): element is HTMLElement => element instanceof HTMLElement && !element.contains(dialog));
    const previousInert = background.map(element => element.inert);
    background.forEach(element => { element.inert = true; });
    const close = dialog.querySelector<HTMLButtonElement>("button");
    close?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault(); event.stopImmediatePropagation(); setLightboxImage(null);
      }
      if (event.key === "Tab") {
        event.preventDefault(); close?.focus();
      }
    };
    document.body.classList.add("tv-lightbox-open");
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.body.classList.remove("tv-lightbox-open");
      window.removeEventListener("keydown", onKeyDown, true);
      background.forEach((element, index) => { element.inert = previousInert[index]; });
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [lightboxImage]);

  useEffect(() => {
    let cancelled = false;
    const emptyPlan = buildEmptyCauseriePlan();
    if (planModeRef.current === "edit") return () => { cancelled = true; };
    if (sharedPlanReady === false) return () => { cancelled = true; };
    if (sharedPlanReady === true) {
      const nextPlan = sharedPlanValue ? normalizeCauseriePlan(sharedPlanValue) : emptyPlan;
      const visiblePlan = hasManualCauserieContent(nextPlan, snapshot) ? nextPlan : { ...emptyPlan, revision: nextPlan.revision };
      setPlan(visiblePlan);
      setPlanDraft(visiblePlan);
      return () => { cancelled = true; };
    }
    fetchCauseriePlan(session, snapshot)
      .then((remotePlan) => {
        if (cancelled) return;
        const nextPlan = remotePlan ? normalizeCauseriePlan(remotePlan) : emptyPlan;
        const visiblePlan = hasManualCauserieContent(nextPlan, snapshot) ? nextPlan : { ...emptyPlan, revision: nextPlan.revision };
        setPlan(visiblePlan);
        setPlanDraft(visiblePlan);
      })
      .catch(() => {
        if (!cancelled) setFeedback({ title: "Plan local", detail: "Le brief reste vide jusqu'à sa saisie.", tone: "warning" });
      });
    return () => {
      cancelled = true;
    };
  }, [session, snapshot, sharedPlanReady, sharedPlanValue, causerieRevision, planMode]);

  function startPlanEdit() {
    if (!draftKey) return;
    const stored = readStorageValue("local", draftKey);
    let restored: CauseriePlan | null = null;
    if (stored) {
      try {
        const raw = JSON.parse(stored);
        if (raw && Array.isArray(raw.attack) && Array.isArray(raw.midfield) && Array.isArray(raw.defense)) {
          restored = normalizeCauseriePlan(raw);
        }
      } catch {
        // An unreadable local copy cannot replace the shared plan.
      }
    }
    const draft = restored ?? plan;
    editing.current = { key: draftKey, stored, last: draft };
    setBackupWarning(false);
    setPlanDraft(draft);
    setPlanMode("edit");
    setFeedback(restored ? {
      title: "Brouillon récupéré",
      detail: restored.revision !== plan.revision
        ? "La version serveur a changé. Vérifie tes consignes avant d’enregistrer."
        : "Vérifie les consignes avant de les enregistrer. Annuler supprime cette copie locale.",
      tone: "warning",
    } : null);
  }

  function abandonLocalDraft() {
    const current = editing.current;
    if (current && readStorageValue("local", current.key) === current.stored) {
      removeStorageValue("local", current.key);
    }
    editing.current = null;
    setBackupWarning(false);
  }

  async function saveTvPlan() {
    if (!draftKey || editing.current?.key !== draftKey || savingPlan) return;
    let completionFeedback: CauserieToast = null;
    const nextPlan = {
      ...planDraft,
      attack: padPlanLines(planDraft.attack),
      midfield: padPlanLines(planDraft.midfield),
      defense: padPlanLines(planDraft.defense),
      updatedAt: new Date().toISOString(),
    };
    setSavingPlan(true);
    try {
      const savedPlan = await saveCauseriePlan(session, snapshot, nextPlan);
      const normalizedPlan = normalizeCauseriePlan(savedPlan);
      setPlan(normalizedPlan);
      onPlanSaved?.(normalizedPlan);
      if (editing.current?.last !== planDraft) {
        setPlanDraft(current => ({ ...current, revision: normalizedPlan.revision }));
        setFeedback({ title: "Saisie en cours", detail: "Enregistre aussi tes dernières modifications.", tone: "warning" });
        return;
      }
      abandonLocalDraft();
      setPlanDraft(normalizedPlan);
      setPlanMode("view");
      completionFeedback = { title: "Brief enregistré", detail: "Les consignes du brief équipe sont à jour.", tone: "success" };
      setFeedback(completionFeedback);
    } catch (error) {
      if (error instanceof CauserieConflictError) {
        setConflictingPlan(error.serverPlan);
        setFeedback({ title: "Conflit de sauvegarde", detail: error.message, tone: "error" });
        return;
      }
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        setFeedback({ title: "Brief non enregistré", detail: error.message, tone: "error" });
        return;
      }
      completionFeedback = backupWarning
        ? { title: "Brief non enregistré", detail: "Garde cet onglet ouvert et réessaie.", tone: "error" }
        : { title: "Sauvegarde locale uniquement", detail: "Rouvre Écrire sur ce navigateur ou réessaie dès que la connexion revient.", tone: "warning" };
      setFeedback(completionFeedback);
    } finally {
      setSavingPlan(false);
      // An older save must not dismiss a newer capture message or error.
      if (completionFeedback) {
        const expiredFeedback = completionFeedback;
        window.setTimeout(() => setFeedback(current => current === expiredFeedback ? null : current), 3400);
      }
    }
  }

  return (
    <>
      <div className={`tv-action ${planMode === "edit" ? "is-editing" : ""}`}>
        <div className="tv-action-heading">
          <div>
            <span>BRIEF ÉQUIPE</span>
            <strong>Consignes à transmettre</strong>
          </div>
          {planMode === "view" ? (
            <button className="tv-edit-button" type="button" onClick={startPlanEdit} disabled={!draftKey}>
              <Edit3 size={16} /> Écrire
            </button>
          ) : (
            <div className="tv-edit-actions">
              <button className="tv-edit-button" type="button" onClick={() => { abandonLocalDraft(); setPlanDraft(plan); setPlanMode("view"); setFeedback(null); setConflictingPlan(null); }} disabled={savingPlan}>Annuler</button>
              <button className="primary-button compact" type="button" onClick={saveTvPlan} disabled={savingPlan}>
                <Save size={15} /> {savingPlan ? "Enregistrement..." : "Enregistrer"}
              </button>
            </div>
          )}
        </div>

        <div className="tv-brief-display-settings" aria-label="Préparation des indicateurs du brief">
          <div>
            <strong>Indicateurs à afficher pendant le brief</strong>
            <small>Masquer une carte ne change ni les KPI calculés ni le score du match.</small>
          </div>
          {planMode === "edit" ? (
            <>
              <div className="tv-brief-indicator-options">
                {BRIEF_INDICATOR_OPTIONS.map(([id, label]) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={planDraft.visibleIndicators.includes(id)}
                      disabled={planDraft.visibleIndicators.length === 1 && planDraft.visibleIndicators.includes(id)}
                      onChange={(event) => setPlanDraft((current) => ({
                        ...current,
                        visibleIndicators: normalizeBriefIndicators(event.target.checked
                          ? [...current.visibleIndicators, id]
                          : current.visibleIndicators.filter((value) => value !== id)),
                      }))}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </>
          ) : (
            <small>{plan.visibleIndicators.length} indicateur(s) affiché(s) · les deux tonnages sont indépendants</small>
          )}
        </div>
        <div className="tv-plan-grid">
          {([
            ["attack", "Service client"],
            ["midfield", "EXPÉDITION / RAMASSE & EMBALLAGE"],
            ["defense", "SST"],
          ] as const).map(([zone, label]) => (
            <div className={`tv-plan-column ${zone}`} key={zone}>
              <b>{label}</b>
              {planMode === "edit" ? (
                <>
                  <textarea
                    value={planDraft[zone].filter(Boolean).join("\n")}
                    maxLength={Math.max(BRIEF_TEXT_LIMITS[zone], planDraft[zone].filter(Boolean).join("\n").length)}
                    aria-label={`${label}, contenu du brief`}
                    placeholder="Écris ici les consignes, points de vigilance ou éléments à afficher."
                    rows={10}
                    onChange={(event) => setPlanDraft((current) => ({ ...current, [zone]: [event.target.value] }))}
                  />
                  <label className="tv-plan-image-upload">
                    <Upload size={16} />
                    <span>{planDraft.attachments[zone].length ? "Ajouter des captures" : "Ajouter des captures d'écran"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      multiple
                      aria-label={`${label}, capture d'écran`}
                      onChange={async (event) => {
                        const files = Array.from(event.target.files ?? []);
                        if (!files.length) return;
                        const currentAttachments = planDraft.attachments[zone];
                        const remaining = Math.max(0, BRIEF_CAPTURE_LIMITS[zone] - currentAttachments.length);
                        if (!remaining) {
                          setFeedback({ title: "Limite de captures atteinte", detail: `La zone ${label} peut contenir jusqu'à ${BRIEF_CAPTURE_LIMITS[zone]} captures.`, tone: "warning" });
                          event.target.value = "";
                          return;
                        }
                        try {
                          const attachments = await Promise.all(files.slice(0, remaining).map((file) => prepareCauserieImage(file)));
                          setPlanDraft((current) => ({
                            ...current,
                            attachments: { ...current.attachments, [zone]: [...current.attachments[zone], ...attachments] },
                          }));
                          setFeedback({ title: `${attachments.length} capture(s) ajoutée(s)`, detail: `Elles seront enregistrées dans la zone ${label}.`, tone: "success" });
                        } catch (error) {
                          setFeedback({ title: "Capture non ajoutée", detail: error instanceof Error ? error.message : "Le fichier n'a pas pu être ajouté.", tone: "error" });
                        } finally {
                          event.target.value = "";
                        }
                      }}
                    />
                  </label>
                  {planDraft.attachments[zone].length > 0 && (
                    <div className="tv-plan-image-gallery" aria-label={`Captures du brief ${label}`}>
                      {planDraft.attachments[zone].map((src, index) => (
                        <div className="tv-plan-image-item" key={`${src.slice(-24)}-${index}`}>
                          <button
                            className="tv-plan-image-button"
                            type="button"
                            onClick={() => setLightboxImage({ src, label: `${label} · capture ${index + 1}` })}
                            aria-label={`Agrandir la capture ${label} ${index + 1}`}
                          >
                            <img className="tv-plan-image-preview" src={src} alt={`Capture du brief ${label} ${index + 1}`} />
                            <span className="tv-plan-image-hint">Cliquer pour agrandir</span>
                          </button>
                          <button
                            className="tv-plan-image-remove"
                            type="button"
                            onClick={() => setPlanDraft((current) => ({
                              ...current,
                              attachments: { ...current.attachments, [zone]: current.attachments[zone].filter((_, itemIndex) => itemIndex !== index) },
                            }))}
                            aria-label={`Supprimer la capture ${label} ${index + 1}`}
                          >
                            Supprimer
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {plan[zone].filter(Boolean).join("\n").trim() ? (
                    <span className="tv-plan-content">{plan[zone].filter(Boolean).join("\n")}</span>
                  ) : (
                    <div className="tv-plan-empty-state" aria-label={`${label}, zone vide`}>
                      <ClipboardList size={26} aria-hidden="true" />
                      <strong>Brief à renseigner</strong>
                      <span>Écris le brief ou dépose les captures ici.</span>
                    </div>
                  )}
                  {plan.attachments[zone].length > 0 && (
                    <div className="tv-plan-image-gallery" aria-label={`Captures du brief ${label}`}>
                      {plan.attachments[zone].map((src, index) => (
                        <button
                          className="tv-plan-image-button"
                          type="button"
                          key={`${src.slice(-24)}-${index}`}
                          onClick={() => setLightboxImage({ src, label: `${label} · capture ${index + 1}` })}
                          aria-label={`Agrandir la capture ${label} ${index + 1}`}
                        >
                          <img className="tv-plan-image" src={src} alt={`Capture du brief ${label} ${index + 1}`} />
                          <span className="tv-plan-image-hint">Cliquer pour agrandir</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
        {backupWarning && <p className="tv-plan-feedback warning" role="alert">Copie locale indisponible ou modifiée ailleurs. Garde cet onglet ouvert et enregistre tes consignes sur le serveur.</p>}
        {feedback && <p className={`tv-plan-feedback ${feedback.tone}`} role={feedback.tone === "error" && !conflictingPlan ? "alert" : "status"}>{feedback.title} · {feedback.detail}</p>}
        {conflictingPlan && <div role="alert"><p>Ta saisie locale est conservée. La version serveur contient une autre modification.</p><button className="secondary-button" type="button" onClick={() => {
          abandonLocalDraft();
          setPlan(conflictingPlan); setPlanDraft(conflictingPlan); setPlanMode("view"); onPlanSaved?.(conflictingPlan); setConflictingPlan(null);
        }}>Abandonner ma saisie et charger la version serveur</button></div>}
      </div>
      {lightboxImage && createPortal(
        <div
          ref={lightboxRef}
          className="tv-image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`Capture agrandie ${lightboxImage.label}`}
          onClick={() => setLightboxImage(null)}
        >
          <div className="tv-image-lightbox-panel" onClick={(event) => event.stopPropagation()}>
            <button
              className="tv-image-lightbox-close"
              type="button"
              onClick={() => setLightboxImage(null)}
              aria-label="Fermer la capture agrandie"
            >
              <XCircle size={22} />
            </button>
            <p>{lightboxImage.label}</p>
            <img src={lightboxImage.src} alt={`Capture agrandie du brief ${lightboxImage.label}`} />
          </div>
        </div>, document.body
      )}
    </>
  );
}

function AdministratorView({ agencyCode, accessCode, canEdit, activeLeague, leagueConfigs: initialLeagueConfigs, leagueConfigRevision, onLeagueConfigsChange, onLeagueConfigsReload, onActiveLeagueChange, onScoreRulesSaved }: { agencyCode: string; accessCode: string; canEdit: boolean; activeLeague: LeagueId; leagueConfigs: LeagueConfig[]; leagueConfigRevision: string | null; onLeagueConfigsChange: (configs: LeagueConfig[], expectedRevision: string | null) => Promise<SharedLeagueConfigState>; onLeagueConfigsReload: () => Promise<SharedLeagueConfigState>; onActiveLeagueChange: (league: LeagueId, config?: LeagueConfig) => void; onScoreRulesSaved: () => void }) {
  const leagueConfigStorageKey = `stef-match-league-configs-${agencyCode}`;
  const [leagueConfigs, setLeagueConfigs] = useState(initialLeagueConfigs);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [configSaveError, setConfigSaveError] = useState("");
  const leagueConfigsRef = useRef(initialLeagueConfigs);
  const configSaveQueueRef = useRef(Promise.resolve());
  const draftRevisionRef = useRef(leagueConfigRevision);
  const hasUnsavedConfigsRef = useRef(false);
  const conflictRef = useRef(false);
  const saveGenerationRef = useRef(0);
  const activeLeagueRef = useRef(activeLeague);
  const leagueNavigationRef = useRef(0);
  useEffect(() => { activeLeagueRef.current = activeLeague; }, [activeLeague]);
  const selectedLeague = leagueConfigs.find((league) => league.id === activeLeague) ?? leagueConfigs[1];

  useEffect(() => {
    // Polling must not replace a draft whose save failed or is still pending.
    if (hasUnsavedConfigsRef.current) return;
    setLeagueConfigs(initialLeagueConfigs);
    leagueConfigsRef.current = initialLeagueConfigs;
    draftRevisionRef.current = leagueConfigRevision;
  }, [initialLeagueConfigs, leagueConfigRevision]);

  async function reloadLeagueConfigs() {
    try {
      await configSaveQueueRef.current;
      const state = await onLeagueConfigsReload();
      hasUnsavedConfigsRef.current = false;
      conflictRef.current = false;
      draftRevisionRef.current = state.leagueConfigRevision;
      leagueConfigsRef.current = state.configs;
      setLeagueConfigs(state.configs);
      setDraftValues({});
      setConfigSaveError("");
      writeStorageValue("local", leagueConfigStorageKey, JSON.stringify(state.configs));
    } catch (error) {
      setConfigSaveError(error instanceof Error ? error.message : "Les paramètres n'ont pas pu être rechargés.");
    }
  }

  function selectLeague(id: LeagueId) {
    activeLeagueRef.current = id;
    leagueNavigationRef.current += 1;
    const selected = leagueConfigs.find((league) => league.id === id);
    onActiveLeagueChange(id, selected);
  }

  type LeagueEditableField = "zonageMinutes" | "loadingSeconds" | "unloadingSeconds" | "scoreTargetPercent";

  function leagueDraftKey(id: LeagueId, field: LeagueEditableField) {
    return `${id}-${field}`;
  }

  function setLeagueDraft(id: LeagueId, field: LeagueEditableField, value: string) {
    setDraftValues((current) => ({ ...current, [leagueDraftKey(id, field)]: value }));
  }

  function commitLeague(id: LeagueId, field: LeagueEditableField, value: string | number) {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue) || numericValue < 1 || (field === "scoreTargetPercent" && numericValue > 100)) {
      setDraftValues((current) => {
        const nextDrafts = { ...current };
        delete nextDrafts[leagueDraftKey(id, field)];
        return nextDrafts;
      });
      return;
    }
    const normalizedValue = field === "scoreTargetPercent" ? Math.min(100, Math.max(1, Math.round(numericValue))) : Math.round(numericValue);
    const next = leagueConfigsRef.current.map((league) => league.id === id ? { ...league, [field]: normalizedValue } : league);
    leagueConfigsRef.current = next;
    hasUnsavedConfigsRef.current = true;
    const generation = ++saveGenerationRef.current;
    const navigation = leagueNavigationRef.current;
    setLeagueConfigs(next);
    writeStorageValue("local", leagueConfigStorageKey, JSON.stringify(next));
    setConfigSaveError("");
    const save = configSaveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        if (conflictRef.current) throw new Error("Ta saisie est conservée. Recharge la version serveur avant de réappliquer tes changements.");
        try {
          const saved = await onLeagueConfigsChange(next, draftRevisionRef.current);
          draftRevisionRef.current = saved.leagueConfigRevision;
          if (generation === saveGenerationRef.current) hasUnsavedConfigsRef.current = false;
          // A completed save must not supersede navigation or a newer draft.
          if (activeLeagueRef.current === id && navigation === leagueNavigationRef.current && generation === saveGenerationRef.current) {
            const updatedLeague = saved.configs.find((league) => league.id === id);
            if (updatedLeague) onActiveLeagueChange(id, updatedLeague);
          }
        } catch (error) {
          if (error instanceof ApiError && (error.status === 409 || error.status === 428)) conflictRef.current = true;
          throw error;
        }
      });
    configSaveQueueRef.current = save.then(() => undefined, () => undefined);
    void save.catch((error) => {
      setConfigSaveError(error instanceof Error ? error.message : "Les paramètres de la ligue n'ont pas pu être partagés.");
    });
    setDraftValues((current) => {
      const nextDrafts = { ...current };
      delete nextDrafts[leagueDraftKey(id, field)];
      return nextDrafts;
    });
  }

  function leagueInputValue(id: LeagueId, field: LeagueEditableField, value: number) {
    return draftValues[leagueDraftKey(id, field)] ?? (field === "loadingSeconds" ? formatTimeInput(value) : String(value));
  }

  return (
    <section className="administrator-page">
      <header className="administrator-header">
        <div>
          <p className="eyebrow">ADM · Configuration</p>
          <h2>Centre de pilotage des ligues</h2>
          <p>Choisir un niveau de référence pour comparer les objectifs opérationnels du match.</p>
        </div>
        <div className={`administrator-active-badge ${selectedLeague.tone}`}>
          <LeagueIcon leagueId={selectedLeague.id} />
          <span>Ligue active</span>
          <strong>{selectedLeague.label}</strong>
        </div>
      </header>

      <div className="administrator-scene">
        <div className="administrator-scene-backdrop" aria-hidden="true">
          <span className="administrator-scene-tag">BUREAU DU COACH · VUE STADE</span>
          <span className="administrator-window-label">PILOTAGE EN DIRECT</span>
        </div>

        <div className="administrator-desk">
          <div className="administrator-desk-top" aria-hidden="true"><span /><span /><span /></div>
          <div className="administrator-desk-content">
            <div className="administrator-console-heading">
              <div><span>Tableau des standards</span><strong>Paramètres de performance</strong></div>
              <Settings2 size={22} />
            </div>
            <div className="administrator-rule-strip">
              <label><Target size={18} /><span>Zonage · cible en minutes</span><select aria-label={`Cible zonage ${selectedLeague.label}`} value={String(selectedLeague.zonageMinutes)} onChange={(event) => commitLeague(selectedLeague.id, "zonageMinutes", event.target.value)}>{selectOptions(zonageMinuteOptions, selectedLeague.zonageMinutes).map((minutes) => <option key={minutes} value={minutes}>{minutes} min</option>)}</select></label>
              <label><Clock3 size={18} /><span>Chargement · temps maximum</span><select aria-label={`Temps chargement ${selectedLeague.label}`} value={formatTimeInput(selectedLeague.loadingSeconds)} onChange={(event) => commitLeague(selectedLeague.id, "loadingSeconds", parseTimeInput(event.target.value))}>{selectOptions(loadingTimeOptions, selectedLeague.loadingSeconds).map((seconds) => <option key={seconds} value={formatTimeInput(seconds)}>{formatTimeInput(seconds)}</option>)}</select></label>
              <label><Clock3 size={18} /><span>Réception · temps maximum</span><select aria-label={`Temps réception ${selectedLeague.label}`} value={formatTimeInput(selectedLeague.unloadingSeconds)} onChange={(event) => commitLeague(selectedLeague.id, "unloadingSeconds", parseTimeInput(event.target.value))}>{selectOptions(unloadingTimeOptions, selectedLeague.unloadingSeconds).map((seconds) => <option key={seconds} value={formatTimeInput(seconds)}>{formatTimeInput(seconds)}</option>)}</select></label>
              <label><CheckCircle2 size={18} /><span>Score · objectif par indicateur</span><input aria-label={`Objectif score ${selectedLeague.label}`} type="number" min="1" max="100" step="1" value={leagueInputValue(selectedLeague.id, "scoreTargetPercent", selectedLeague.scoreTargetPercent)} onChange={(event) => setLeagueDraft(selectedLeague.id, "scoreTargetPercent", event.target.value)} onBlur={(event) => commitLeague(selectedLeague.id, "scoreTargetPercent", event.target.value)} /></label>
            </div>
            <p className="administrator-note"><Sparkles size={17} /> Les critères sont partagés pour l’agence. La ligue active recalcule les indicateurs dépendants des seuils : duels, chargements, temps de réception et score. Le taux de passes et la possession restent calculés sur la plage Excel.</p>
            {configSaveError && <div role="alert"><p className="form-error">{configSaveError}</p><button type="button" className="secondary-button compact" onClick={() => void reloadLeagueConfigs()}><RefreshCw size={16} /> Recharger la version serveur (remplacer ma saisie)</button></div>}
          </div>
        </div>
      </div>

      <ScoreRulesPanel agencyCode={agencyCode} accessCode={accessCode} canEdit={canEdit}
        leagueId={selectedLeague.id} leagueTargetPercent={selectedLeague.scoreTargetPercent} onSaved={onScoreRulesSaved} />

      <section className="administrator-leagues" aria-labelledby="league-comparison-title">
        <div className="administrator-section-heading"><div><span className="eyebrow">Référentiel</span><h3 id="league-comparison-title">Comparer les niveaux</h3></div><span className="administrator-validation-state"><AlertTriangle size={16} /> À valider avant déploiement</span></div>
        <div className="league-grid">
          {leagueConfigs.map((league) => (
            <article key={league.id} className={`league-card ${league.tone} ${activeLeague === league.id ? "is-selected" : ""}`}>
              <span className="league-medal"><LeagueIcon leagueId={league.id} /></span>
              <button className="league-select-button" type="button" onClick={() => selectLeague(league.id)} aria-pressed={activeLeague === league.id}>{activeLeague === league.id ? "Sélectionnée" : "Activer"}</button>
              <div className="league-card-top"><strong>{league.label}</strong></div>
              <span className="league-description">{league.description}</span>
              <div className="league-values"><label><small>Zonage · min</small><select aria-label={`Modifier zonage ${league.label}`} value={String(league.zonageMinutes)} onChange={(event) => commitLeague(league.id, "zonageMinutes", event.target.value)}>{selectOptions(zonageMinuteOptions, league.zonageMinutes).map((minutes) => <option key={minutes} value={minutes}>{minutes} min</option>)}</select></label><label><small>Chargement · HH:MM:SS</small><select aria-label={`Modifier chargement ${league.label}`} value={formatTimeInput(league.loadingSeconds)} onChange={(event) => commitLeague(league.id, "loadingSeconds", parseTimeInput(event.target.value))}>{selectOptions(loadingTimeOptions, league.loadingSeconds).map((seconds) => <option key={seconds} value={formatTimeInput(seconds)}>{formatTimeInput(seconds)}</option>)}</select></label><label><small>Réception · HH:MM:SS</small><select aria-label={`Modifier réception ${league.label}`} value={formatTimeInput(league.unloadingSeconds)} onChange={(event) => commitLeague(league.id, "unloadingSeconds", parseTimeInput(event.target.value))}>{selectOptions(unloadingTimeOptions, league.unloadingSeconds).map((seconds) => <option key={seconds} value={formatTimeInput(seconds)}>{formatTimeInput(seconds)}</option>)}</select></label><label><small>Objectif score · %</small><input aria-label={`Objectif score ${league.label}`} type="number" min="1" max="100" step="1" value={leagueInputValue(league.id, "scoreTargetPercent", league.scoreTargetPercent)} onChange={(event) => setLeagueDraft(league.id, "scoreTargetPercent", event.target.value)} onBlur={(event) => commitLeague(league.id, "scoreTargetPercent", event.target.value)} /></label></div>
              <LeagueTargetMeter league={league} />
            </article>
          ))}
        </div>
      </section>
    </section>
  );
}

function formatTimeInput(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600).toString().padStart(2, "0");
  const minutes = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, "0");
  const seconds = Math.round(totalSeconds % 60).toString().padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

function buildClockOptions(start?: string, end?: string) {
  const startMinutes = start ? parseClockMinutes(start) : 0;
  const endMinutes = end ? parseClockMinutes(end) : 23 * 60 + 30;
  if (startMinutes === null || endMinutes === null) {
    return Array.from({ length: 48 }, (_, index) => formatClockMinutes(index * 30));
  }
  let normalizedEnd = endMinutes;
  if (normalizedEnd < startMinutes) normalizedEnd += 24 * 60;
  const options: string[] = [];
  for (let current = startMinutes; current <= normalizedEnd; current += 30) {
    options.push(formatClockMinutes(current));
  }
  return [...new Set(options)];
}

function parseClockMinutes(value: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function formatClockMinutes(totalMinutes: number) {
  const normalized = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const hours = Math.floor(normalized / 60).toString().padStart(2, "0");
  const minutes = Math.round(normalized % 60).toString().padStart(2, "0");
  return `${hours}:${minutes}`;
}

function formatReadableDuration(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds} s`;
}

function selectOptions(options: number[], currentValue: number) {
  return Array.from(new Set([...options, currentValue])).sort((left, right) => left - right);
}

function parseTimeInput(value: string) {
  const [hours, minutes, seconds] = value.split(":").map(Number);
  return (hours || 0) * 3600 + (minutes || 0) * 60 + (seconds || 0);
}

function LeagueIcon({ leagueId, size = 20, className = "administrator-trophy" }: { leagueId: LeagueId; size?: number; className?: string }) {
  const Icon = leagueId === "bronze" ? Medal : leagueId === "argent" ? Award : leagueId === "or" ? Trophy : Crown;
  return <Icon className={className} size={size} aria-hidden="true" />;
}

function LeagueTargetMeter({ league }: { league: LeagueConfig }) {
  return (
    <div className="league-target-meter" aria-label={`Objectif du score ${league.label} : ${league.scoreTargetPercent}%`}>
      <div className="league-target-meter-heading"><span>Objectif du score</span><strong>{league.scoreTargetPercent}%</strong></div>
      <div className="league-target-meter-track"><span /><b style={{ left: `${Math.max(0, Math.min(100, league.scoreTargetPercent))}%` }} aria-hidden="true" /></div>
      <div className="league-target-meter-scale" aria-hidden="true"><span>0%</span><span>100%</span></div>
    </div>
  );
}

type GuideSection = "start" | "excel" | "import" | "read" | "anomalies" | "edit" | "admin" | "score" | "pdf" | "help";

function GuideView({ snapshot, leagueConfigs, onNavigate }: { snapshot: Snapshot | null; leagueConfigs: LeagueConfig[]; onNavigate: (screen: Screen) => void }) {
  const [section, setSection] = useState<GuideSection>("start");
  const guideLeagues = leagueConfigs;
  const guideContentRef = useRef<HTMLDivElement>(null);
  function showSection(next: GuideSection) {
    setSection(next);
    requestAnimationFrame(() => {
      const content = guideContentRef.current;
      if (!content) return;
      const navigation = document.querySelector<HTMLElement>(".sidebar");
      const area = content.getBoundingClientRect();
      const nav = navigation?.getBoundingClientRect();
      const overlapsNavigation = navigation && nav && ["fixed", "sticky"].includes(getComputedStyle(navigation).position) && nav.right > area.left && nav.left < area.right;
      // Use the navigation height, not its transient position during scrolling.
      const inset = overlapsNavigation ? navigation.offsetHeight + 12 : 18;
      window.scrollTo({ top: window.scrollY + area.top - inset, behavior: "instant" });
    });
  }

  const sections: Array<{ id: GuideSection; number: string; label: string }> = [
    { id: "start", number: "01", label: "Démarrer" },
    { id: "excel", number: "02", label: "Préparer Excel" },
    { id: "import", number: "03", label: "Importer et actualiser" },
    { id: "read", number: "04", label: "Lire les écrans" },
    { id: "anomalies", number: "05", label: "Analyser les anomalies" },
    { id: "edit", number: "06", label: "Modifier le plan" },
    { id: "admin", number: "07", label: "Administrateur" },
    { id: "score", number: "08", label: "Personnaliser le score" },
    { id: "pdf", number: "09", label: "Exporter le PDF" },
    { id: "help", number: "10", label: "Points d’attention" },
  ];
  const activeIndex = sections.findIndex((item) => item.id === section);
  const previousSection = sections[Math.max(0, activeIndex - 1)]?.id ?? "start";
  const nextSection = sections[Math.min(sections.length - 1, activeIndex + 1)]?.id ?? "help";

  return (
    <section className="guide-page">
      <header className="guide-hero">
        <div>
          <p className="eyebrow">Guide intégré</p>
          <h2>Utiliser STEF Match Center de A à Z</h2>
          <p>Importer → Contrôler → Personnaliser → Préparer le brief → Exporter.</p>
        </div>
        <div className="guide-hero-status">
          <BookOpen size={26} />
          <strong>{snapshot ? "Match disponible" : "Excel à importer"}</strong>
          <span>{snapshot ? `Dernière base : ${formatDateTime(snapshot.importedAt)}` : "Commencez par préparer le fichier source."}</span>
        </div>
      </header>

      <div className="guide-layout">
        <nav className="guide-nav" aria-label="Sommaire du guide">
          <span className="guide-nav-title">Sommaire</span>
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              className={section === item.id ? "guide-nav-item active" : "guide-nav-item"}
              aria-current={section === item.id ? "step" : undefined}
              onClick={() => showSection(item.id)}
            >
              <b>{item.number}</b>
              <span>{item.label}</span>
              <ArrowRight size={15} />
            </button>
          ))}
          <div className="guide-nav-tip">
            <CircleHelp size={18} />
            <span>Vous pouvez revenir ici à tout moment sans perdre le match importé.</span>
          </div>
        </nav>

        <div className="guide-content" ref={guideContentRef}>
          <div className="guide-progress" role="progressbar" aria-valuemin={1} aria-valuemax={sections.length} aria-valuenow={activeIndex + 1} aria-label={`Progression du guide : étape ${activeIndex + 1} sur ${sections.length}`}>
            <div className="guide-progress-copy"><span>Progression</span><strong>Étape {activeIndex + 1} sur {sections.length} · {sections[activeIndex]?.label}</strong></div>
            <div className="guide-progress-track"><span style={{ width: `${((activeIndex + 1) / sections.length) * 100}%` }} /></div>
          </div>
          {section === "start" && (
            <GuidePanel eyebrow="01 · Démarrer" title="Le fonctionnement en une minute" icon={MousePointerClick}>
              <p>Le site transforme un fichier Excel actualisé en une lecture opérationnelle du match. Le fichier reste la source de données ; le site sert à contrôler, comprendre et agir.</p>
              <p><strong>Un pilotage adapté à toutes les équipes</strong><br />STEF Match Center analyse les opérations réalisées en journée comme de nuit. Sélectionnez la plage horaire correspondant à votre activité pour adapter le périmètre du match et des analyses concernées.</p>
              <div className="guide-flow">
                <GuideFlowStep number="1" title="Importer" detail="Chargez votre classeur complet, puis le PDF 106J si disponible." tone="blue" />
                <GuideFlowStep number="2" title="Contrôler" detail="Vérifiez le fichier, la plage active et les indicateurs disponibles." tone="green" />
                <GuideFlowStep number="3" title="Analyser" detail="Repérez les retards et les délais inconnus dans le Diagnostic opérationnel." tone="orange" />
                <GuideFlowStep number="4" title="Préparer le brief" detail="Renseignez les priorités dans Coach et les consignes dans BRIEF ÉQUIPE." tone="red" />
              </div>
              <div className="guide-callout success"><CheckCircle2 size={20} /><span><strong>Règle simple :</strong> chaque fois que la base Excel change, il faut refaire un import. Le bouton Actualiser sert ensuite à relire le dernier import enregistré.</span></div>
              <div className="guide-callout info"><Shield size={20} /><span><strong>Un espace séparé par agence :</strong> les espaces configurés comprennent notamment Agen, Montpellier, Toulouse, Bordeaux, Lyon et Brive. Les autres agences ajoutées disposent également de leurs propres données et réglages. À la connexion, choisissez votre agence et utilisez le code d’accès qui vous a été transmis séparément ; il n’est jamais affiché dans le guide. Vérifiez ensuite la date du dernier Excel importé.</span></div>
              <p>Quatre KPI servent de référence. Le score personnalisé peut en sélectionner 2 à 6 avec des objectifs et pondérations propres. Consultez les étapes 08 et 09 pour configurer le score et son PDF.</p>
              <div className="guide-actions">
                <button className="primary-button" type="button" onClick={() => onNavigate("import")}><Upload size={17} /> Ouvrir l’import</button>
                <button className="secondary-button" type="button" onClick={() => showSection("excel")}><ArrowRight size={17} /> Préparer Excel</button>
              </div>
            </GuidePanel>
          )}

          {section === "excel" && (
            <GuidePanel eyebrow="02 · Préparer Excel" title="La bonne méthode, même sans connaître Excel" icon={FileSpreadsheet}>
              <p>Avant de toucher au fichier, faites une copie. Le classeur original reste votre référence et ne doit pas être écrasé par une manipulation.</p>
              <ol className="guide-steps">
                <li><b>Ouvrez la dernière version fiable du classeur.</b><span>Utilisez la base qui contient les données opérationnelles les plus récentes.</span></li>
                <li><b>Faites une copie du fichier.</b><span>Dans Excel : Fichier → Enregistrer sous, puis donnez un nom clair à la copie, par exemple <code>HM_58_match_2026-09-07.xlsx</code>.</span></li>
                <li><b>Actualisez les données source dans la copie.</b><span>Le nom de l’onglet est libre. La V2 reconnaît les en-têtes <strong>A:H</strong> sur la première ligne. Les colonnes calculées et les TCD ne sont pas nécessaires à la V2.</span></li>
                <li><b>Conservez la structure A:H.</b><span>Les sept premières colonnes décrivent les opérations. H contient la température lorsqu’elle est disponible ; les anciens fichiers A:G restent acceptés, avec le contrôle température indisponible.</span></li>
              <li><b>Enregistrez au format .xlsx.</b><span>Le site accepte le classeur Excel <strong>.xlsx</strong> dans la zone Excel. Le rapport PDF 106J se dépose séparément dans la zone dédiée.</span></li>
              </ol>
              <div className="guide-excel-howto">
                <div><span className="guide-subtitle">Méthode simple pour remplacer les données</span><strong>Copier la base actualisée dans l’onglet source</strong></div>
                <ol className="guide-steps compact">
                  <li><b>Repérez les colonnes source par leur en-tête.</b><span>Comparez l’extrait et le modèle de votre agence. Respectez l’ordre A:H et les en-têtes indiqués ci-dessous.</span></li>
                  <li><b>Effacez seulement les anciennes valeurs source, sous les en-têtes.</b><span>Incluez les anciennes lignes au-delà de la taille du nouvel extrait. Conservez les sept colonnes opérationnelles et la température disponible.</span></li>
                  <li><b>Collez les nouvelles valeurs dans les colonnes correspondantes.</b><span>Commencez sous les en-têtes, sans coller une feuille entière. Gardez les dates lisibles et les Code Voyage inchangés.</span></li>
                  <li><b>Contrôlez la source avant d’enregistrer.</b><span>Vérifiez les dates/heures Excel, les types d’opération, les positions et les codes voyages. La V2 calcule les indicateurs à partir de ces opérations et des paramètres actifs.</span></li>
                </ol>
              </div>
              <div className="guide-clear-warning"><AlertTriangle size={21} /><div><strong>Ne mélangez pas ancien et nouvel extrait</strong><span>Les anciennes lignes restantes peuvent fausser les indicateurs. Effacez leurs valeurs dans la copie avant de coller la nouvelle extraction A:H. Conservez toujours votre fichier original.</span></div></div>
              <div className="guide-formula-note"><FileCheck2 size={20} /><div><strong>La V2 lit les colonnes A à H</strong><span>Les dates doivent être de vraies dates/heures Excel, pas du texte. La V2 recalcule les indicateurs sans utiliser les formules ni les TCD. H manquant rend le contrôle température indisponible ; une température numérique zéro reste une mesure valide.</span></div></div>
              <div className="guide-field-block"><span className="guide-subtitle">En-têtes à conserver sur la première ligne</span><div className="guide-field-list">{["Opérateur", "Date/Heure de début d’opération", "Type d’opération", "N° Position", "Code Voyage", "Agence Segment", "Type Segment", "Température saisie (H, si disponible)"].map((field) => <span key={field}>{field}</span>)}</div><small>Conservez A:G dans cet ordre et H pour la température lorsqu’elle existe. Les colonnes supplémentaires ne pilotent pas le calcul.</small></div>
              <figure className="guide-excel-figure">
                <img src="/excel-donnees-exemple.png" alt="Exemple synthétique des colonnes A:H pour la V2" />
                <figcaption>Exemple entièrement fictif : A:G décrit les opérations et H contient les températures disponibles. Aucune donnée opérationnelle réelle n’est présentée.</figcaption>
              </figure>
              <div className="guide-shortcut-grid">
                <GuideShortcut keys={["Ctrl", "F"]} title="Rechercher" text="Trouver rapidement un code voyage ou un nom." />
                <GuideShortcut keys={["Ctrl", "S"]} title="Enregistrer" text="Sauvegarder la copie avant l’import." />
                <GuideShortcut keys={["Ctrl", "Z"]} title="Annuler" text="Revenir en arrière après une mauvaise manipulation." />
              </div>
              <div className="guide-warning"><AlertTriangle size={20} /><div><strong>Plusieurs onglets compatibles</strong><span>La V2 privilégie l’onglet <strong>Données</strong> si ses en-têtes sont conformes. En cas d’ambiguïté, gardez uniquement l’extraction à importer dans votre copie.</span></div></div>
              <div className="guide-mini-grid">
                <GuideMiniCard icon={FileCheck2} title="À vérifier" text="Le fichier se termine par .xlsx" />
                <GuideMiniCard icon={CheckCircle2} title="Nom libre" text="Les en-têtes commencent en A1" />
                <GuideMiniCard icon={CircleHelp} title="En cas de doute" text="Conservez l’original et importez une copie" />
              </div>
            </GuidePanel>
          )}

          {section === "import" && (
            <GuidePanel eyebrow="03 · Importer et actualiser" title="Ce que fait chaque bouton" icon={RefreshCw}>
              <div className="guide-action-list">
                <GuideAction icon={Upload} title="Contrôler et importer Excel" tone="green" detail="Chargez un nouveau classeur .xlsx complet : opérations, positions, voyages et analyses. Chaque modification du fichier nécessite un nouvel import." />
                <GuideAction icon={FileCheck2} title="Importer le PDF 106J" tone="blue" detail="Après l’Excel, chargez un rapport SIE.106J pour afficher ses taux journaliers et les tonnages Distribution et Expédition. Un rapport d’une autre date est accepté. Vérifiez la date et le site source avant diffusion : une origine différente n’empêche pas nécessairement d’utiliser le rapport dans l’espace de l’agence connectée." />
                <GuideAction icon={RefreshCw} title="Actualiser" tone="blue" detail="À utiliser pour relire le dernier import déjà enregistré. Ce bouton ne va pas chercher un fichier sur votre ordinateur et ne remplace pas un nouvel import." />
                <GuideAction icon={Clock3} title="Appliquer la plage" tone="orange" detail="À utiliser après avoir choisi le début et la fin du créneau. Les heures sont limitées aux pas de 30 minutes, par exemple 08:00 ou 08:30." />
              </div>
              <h3>Procédure complète</h3>
              <ol className="guide-steps compact">
                <li><b>Allez dans Import.</b><span>Le bouton se trouve dans le menu à gauche.</span></li>
                <li><b>Sélectionnez ou déposez votre fichier .xlsx.</b><span>Vérifiez le nom affiché avant de continuer.</span></li>
                <li><b>Cliquez sur Contrôler et importer Excel.</b><span>Attendez <strong>MATCH ACTUALISÉ</strong> ou <strong>IMPORT PARTIEL</strong>. Le résultat se met à jour après l’import ; Actualiser permet ensuite de le relire.</span></li>
                <li><b>Lisez les contrôles.</b><span>Un import partiel peut laisser certains indicateurs indisponibles. Vérifiez les sources manquantes et les alertes avant toute décision ; indisponible ne signifie pas zéro.</span></li>
                <li><b>Choisissez la plage horaire.</b><span>Renseignez le début et la fin, puis cliquez sur <strong>Appliquer</strong>. Une fin plus tôt que le début traverse minuit. Contrôlez toujours les dates affichées par l’analyse : certaines sources gardent leur propre périmètre.</span></li>
              </ol>
              <p>L’import Excel et PDF nécessite les droits d’import. Avec un accès de consultation, demandez à la personne autorisée de charger les fichiers.</p>
              <div className="guide-callout info"><FileCheck2 size={20} /><span><strong>Deux sources, deux dates possibles :</strong> le 106J peut alimenter le score personnalisé même si sa date diffère de l’Excel. Vérifiez la provenance affichée ; un taux manquant reste indisponible, sans but encaissé fictif.</span></div>
              <div className="guide-callout info"><EyeOff size={20} /><span><strong>Exclure un voyage atypique :</strong> dans Feuille de match → Statistiques du match → Lecture opérationnelle, ouvrez le détail des <strong>Duels gagnés</strong> (réception) ou des <strong>Tirs cadrés</strong> (chargement). Utilisez l’œil barré et renseignez le <strong>motif obligatoire</strong>. Seul l’indicateur concerné est recalculé. Retrouvez ensuite le voyage dans <strong>Voyages exclus de l'analyse</strong> pour le <strong>Réintégrer</strong>. L’Excel n’est pas modifié ; ces actions nécessitent les droits d’import.</span></div>
              <div className="guide-actions"><button className="primary-button" type="button" onClick={() => onNavigate("import")}><Upload size={17} /> Aller à Import</button></div>
            </GuidePanel>
          )}

          {section === "read" && (
            <GuidePanel eyebrow="04 · Lire les écrans" title="Quel écran utiliser, et pour quoi faire ?" icon={LayoutDashboard}>
              <div className="guide-screen-grid">
                <GuideScreenCard step="01" title="Coup d’envoi" detail="Lancez la réunion depuis cet accueil. Vérifiez la date et la plage du match, puis ouvrez la Feuille de match ou le brief. Contrôlez les alertes avant de présenter les résultats." />
                <GuideScreenCard step="02" title="Feuille de match" detail="La feuille de match se parcourt en quatre slides : Coup de sifflet final et collectif en chiffres, Cérémonie des performances, Statistiques du match, puis Brief équipe. Le score affiche les 2 à 6 KPI sélectionnés dans Administrateur pour cette agence et cette ligue, avec leurs objectifs et leurs pondérations." />
              <GuideScreenCard step="03" title="Composition" detail="Lecture de la composition par Attaque, Milieu et Défense. Le Mode terrain affiche la formation et les cages. Comparez le match complet, les deux mi-temps ou les quatre quarts calculés depuis la plage active. Une vue personnalisée permet aussi d’isoler une sous-plage, par exemple 1 heure, sans modifier les indicateurs du match." />
                <GuideScreenCard step="04" title="Coach" detail="Repérez les alertes, distinctions et joueurs à regarder. Ouvrez une fiche pour examiner son activité. Renseignez les Priorités du chef de quai, les nouveaux joueurs du Mercato et les cartons rouges si nécessaire ; les analyses proposent des pistes, pas une cause certaine." />
                <GuideScreenCard step="05" title="Brief équipe" detail="Vue dédiée aux consignes : Service client, EXPÉDITION / RAMASSE & EMBALLAGE et SST. La zone centrale réunit les textes et captures des deux anciens périmètres. SST est une zone indépendante, vide jusqu’à sa saisie. Chaque zone accepte du texte et des captures, avec affichage plein écran." />
              </div>
              <section className="guide-topic"><h4>Les quatre KPI historiques du score de référence</h4><ul className="guide-reading-list">
                <li><strong>Passes réussies.</strong> Lisez le taux de réussite issu des données horaires du classeur. Le repère Objectif zonage affiche la cible active ; il ne remplace pas la source Excel du taux.</li>
                <li><strong>Tirs cadrés.</strong> Repérez la part des voyages de chargement éligibles dans le temps cible par position.</li>
                <li><strong>Duels gagnés.</strong> Repérez la part des voyages de réception éligibles dans le temps cible par position ; les duels perdus donnent les voyages à examiner.</li>
                <li><strong>Possession.</strong> Lisez la part des positions réceptionnées retrouvées en zonage sur le périmètre actif.</li>
              </ul></section>
              <section className="guide-topic"><h4>Feuille de match : trois carrousels à ne pas confondre</h4>
                <p>Le carrousel principal comporte quatre sections : Coup de sifflet final, Cérémonie des performances, Statistiques du match et Brief équipe. Utilisez les flèches ou les repères de navigation.</p>
                <p><strong>Le collectif en chiffres</strong> est un carrousel distinct : ses cartes présentent les volumes Excel, les données PDF journalières et les compléments manuels selon leur source affichée. Le carrousel distingue notamment le <strong>tonnage Distribution</strong>, le <strong>tonnage Expédition</strong>, les positions Excel, les accidents et le nombre de jours sans A.T calculé à partir de la date saisie. Une ponctualité 106J sélectionnée pour le score quitte le carrousel et rejoint les <strong>bulles sous Célébration activée</strong>. Elle revient après désélection si sa préférence d’affichage le permet ; la commande <strong>Personnaliser les indicateurs</strong> conserve cette préférence.</p>
                <p><strong>Lecture opérationnelle</strong>, dans Statistiques du match, comporte quatre slides :</p>
                <ol className="guide-reading-list">
                  <li><strong>Déchargements par heure.</strong> Comparez les taux horaires. Les voyages arrivés indiquent les codes dont la première opération connue se situe dans l’heure ; cliquez pour les consulter. Agrandir ouvre le graphique sans déplacer la carte ; X ou Échap le ferme.</li>
                  <li><strong>Duels gagnés et analyse horaire.</strong> Repérez les voyages hors cible et comparez les temps moyens de réception par créneau.</li>
                  <li><strong>Tirs cadrés.</strong> Consultez la part des voyages de chargement dans le temps cible et le détail des voyages hors cible.</li>
                  <li><strong>Diagnostic opérationnel.</strong> Lisez les retards confirmés, le voyage prioritaire et les positions à vérifier. Ouvrez les détails seulement si nécessaire.</li>
                </ol>
              </section>
              <div className="guide-legend"><span className="legend-dot green" /> Vert = acquis ou action positive <span className="legend-dot orange" /> Orange = à surveiller <span className="legend-dot red" /> Rouge = action prioritaire</div>
              <div className="guide-callout info"><Shield size={20} /><span>L’activité Réception correspond au scan de la palette. Dans Composition, choisissez Match complet, une mi-temps, un quart-temps ou une plage personnalisée, puis ouvrez une fiche joueur. La plage personnalisée ne change que cette vue, pas les KPI du match.</span></div>
              <div className="guide-actions"><button className="primary-button" type="button" onClick={() => onNavigate("match")}><LayoutDashboard size={17} /> Ouvrir la Feuille de match</button><button className="secondary-button" type="button" onClick={() => onNavigate("composition")}><Users size={17} /> Ouvrir Composition</button><button className="secondary-button" type="button" onClick={() => onNavigate("coach")}><Dumbbell size={17} /> Ouvrir Coach</button><button className="secondary-button" type="button" onClick={() => onNavigate("tv")}><Eye size={17} /> Ouvrir le brief équipe</button></div>
            </GuidePanel>
          )}

          {section === "anomalies" && (
            <GuidePanel eyebrow="05 · Analyser les anomalies" title="Repérer les retards, puis vérifier les faits" icon={ListFilter}>
              <p>Dans Feuille de match → Statistiques du match → Lecture opérationnelle, ouvrez la quatrième vignette : <strong>Diagnostic opérationnel</strong>. Vous voyez immédiatement les retards confirmés et le voyage à contrôler en premier. Vérifiez la période indiquée.</p>
              <dl className="guide-diagnostic-definitions">
                <div><dt>Positions en retard</dt><dd>Nombre de positions dont le zonage dépasse l'objectif, parmi celles dont le délai est vérifiable.</dd></div>
                <div><dt>À contrôler en premier</dt><dd>Voyage avec le plus grand nombre de retards confirmés. Cliquez sur « Voir les positions » pour vérifier les faits.</dd></div>
                <div><dt>Positions à vérifier</dt><dd>Positions dont le délai est inconnu. Elles ne sont jamais comptées comme des retards confirmés.</dd></div>
              </dl>
              <section className="guide-topic"><h4>Voir les détails (facultatif)</h4>
                <p>Le lien « Voir les détails » ouvre la liste des voyages en retard, les chiffres complémentaires et les explications. Le classement des cinq voyages est établi par <strong>nombre de retards</strong>, jamais par pourcentage.</p>
              </section>
              <div className="guide-callout info"><CircleHelp size={20} /><span><strong>Délai impossible à calculer avec les données disponibles. Ces positions ne sont pas comptées comme des retards.</strong> Une opération de zonage peut être introuvable ou son association à la réception incertaine. Non vérifiable ne veut donc pas automatiquement dire non zoné.</span></div>
              <details className="guide-topic guide-disclosure"><summary>Comprendre les motifs « Non qualifiable »</summary>
                <p>Une position non qualifiable est une position dont le délai de zonage ne peut pas être vérifié de manière fiable avec les données disponibles. Elle n'est pas automatiquement considérée comme un retard.</p>
                <dl className="guide-diagnostic-definitions guide-qualification-glossary">{Object.entries(qualificationReasons).map(([code, reason]) => <div key={code}><dt>{reason.label}</dt><dd>{reason.summary}</dd></div>)}</dl>
              </details>
              <section className="guide-topic"><h4>Du constat au brief</h4>
                <ol className="guide-steps compact">
                  <li><b>Lisez les retards confirmés.</b><span>Le grand chiffre indique les positions ayant réellement dépassé le délai autorisé.</span></li>
                  <li><b>Contrôlez le voyage prioritaire.</b><span>Utilisez « Voir les positions » pour examiner les retards et les délais inconnus, sans en déduire automatiquement une cause.</span></li>
                  <li><b>Vérifiez si nécessaire les autres voyages.</b><span>Ouvrez « Voir les détails » puis la liste des voyages. « Problèmes de données » affiche les avertissements. Préparez la consigne après vérification terrain, pas sur une cause supposée.</span></li>
                </ol>
              </section>
              <details className="guide-topic guide-disclosure"><summary>Réception par créneau horaire : que mesure le graphique ?</summary>
                <p>Ce graphique indique le temps moyen par position des voyages ayant commencé pendant chaque créneau horaire. Ouvrez Duels gagnés et sélectionnez un créneau pour consulter le temps, le nombre de voyages et l’objectif.</p>
                <p>La cible dépend de la ligue. L’analyse porte sur la période d’exploitation principale identifiée à partir de la plage horaire sélectionnée. Cette période peut se situer en journée ou traverser minuit. Lorsque plusieurs périodes datées sont présentes, celle comprenant le plus d’opérations éligibles est retenue ; la date la plus récente départage les égalités. Un créneau sans données n’est pas un temps à zéro. Ce graphique ne mesure pas directement le temps travaillé pendant l’heure.</p>
              </details>
              <details className="guide-topic guide-disclosure"><summary>Réception et chargement : des périmètres différents</summary>
                <p>Le compteur des réceptions hors cible porte sur les voyages de la période d’exploitation analysée. Le compteur des chargements hors cible est recalculé depuis A:H sur le périmètre de référence configuré, qui n’est pas nécessairement limité à cette période.</p>
                <p>Ne mélangez pas ces deux périmètres. N’additionnez jamais positions et voyages pour obtenir un total global d’anomalies. Les quatre KPI de référence restent calculés séparément du barème personnalisé à 2–6 KPI.</p>
              </details>
              <div className="guide-actions"><button className="primary-button" type="button" onClick={() => onNavigate("match")}><LayoutDashboard size={17} /> Ouvrir la Feuille de match</button><button className="secondary-button" type="button" onClick={() => onNavigate("coach")}><Dumbbell size={17} /> Préparer les priorités dans Coach</button></div>
            </GuidePanel>
          )}

          {section === "edit" && (
            <GuidePanel eyebrow="06 · Modifier le plan" title="Écrire des consignes sans casser les données" icon={Edit3}>
              <p>Les données Excel alimentent les indicateurs. Les textes du plan de jeu sont des consignes opérationnelles que vous pouvez adapter à la situation du jour.</p>
              <p>Un accès en consultation ne permet pas d’enregistrer des consignes partagées. Si l’enregistrement est refusé, demandez un accès autorisé ; ne confondez pas une copie locale et une sauvegarde partagée.</p>
              <div className="guide-edit-grid">
                <GuideEditCard title="Dans Feuille de match" detail="Modifier les chiffres permet de renseigner les blessures A.T et l’effectif prévu. La date du dernier A.T est renseignée manuellement pour calculer les jours sans accident. Le collectif distingue les tonnages Distribution et Expédition du 106J, les positions de l’Excel filtré et les taux de ponctualité du PDF ; un rapport absent reste signalé comme indisponible." />
                <GuideEditCard title="Dans Coach" detail="Dans Priorités du chef de quai, cliquez sur Écrire. Renseignez Priorité terrain, Zone à surveiller et Équilibre d'équipe, puis Enregistrer. Ces consignes apparaissent séparément sous le brief dans la Feuille de match. Le Mercato et les cartons rouges ont leurs propres commandes d’enregistrement." />
              <GuideEditCard title="Dans le brief équipe" detail="Cliquez sur Écrire. Saisissez les consignes dans Service client, EXPÉDITION / RAMASSE & EMBALLAGE ou SST, ajoutez des captures si nécessaire, puis enregistrez. Les anciens textes et captures Expédition et Ramasse & Emballage sont réunis dans la zone centrale ; SST reste indépendant." />
              </div>
              <div className="guide-callout success"><CheckCircle2 size={20} /><span><strong>À retenir :</strong> les chiffres manuels sont mémorisés pour l’agence et le match affichés sur ce poste. Ils complètent la lecture opérationnelle sans modifier le fichier source importé.</span></div>
              <div className="guide-callout info"><Upload size={20} /><span><strong>Ajouter des captures d’écran :</strong> après Écrire, utilisez <strong>Ajouter des captures d'écran</strong> ou <strong>Ajouter des captures</strong> dans la zone choisie. Sélectionnez des images PNG, JPG ou WebP. Les aperçus restent sous le texte et défilent dans leur propre zone. Supprimer retire une capture du brouillon ; Enregistrer valide textes et images ; Annuler abandonne les changements. En consultation, cliquez sur une image pour l’agrandir, puis fermez avec X ou Échap.</span></div>
              <section className="guide-topic"><h4>Ce qui est partagé, ce qui reste sur ce poste</h4><p>La Causerie regroupe les consignes du brief, les priorités du Coach, le Mercato et les cartons rouges pour l’agence et la date du match. Après confirmation de sauvegarde serveur, les autres utilisateurs peuvent récupérer cette version. Les chiffres manuels de la Feuille de match restent sur ce navigateur et ne sont pas des résultats Excel.</p></section>
              <div className="guide-callout warning"><AlertTriangle size={20} /><span><strong>Important :</strong> si un message indique une sauvegarde locale uniquement, le texte est conservé sur ce poste mais peut ne pas être partagé avec les autres utilisateurs.</span></div>
              <div className="guide-callout warning"><AlertTriangle size={20} /><span><strong>Conflit de sauvegarde :</strong> un autre utilisateur a enregistré une version plus récente. Votre saisie reste dans le formulaire. Copiez les consignes à conserver avant de choisir <strong>Abandonner ma saisie et charger la version serveur</strong>, puis relisez et enregistrez à nouveau. Ne considérez pas une saisie comme partagée sans confirmation.</span></div>
              <div className="guide-actions"><button className="secondary-button" type="button" onClick={() => onNavigate("coach")}><Dumbbell size={17} /> Ouvrir Coach</button><button className="primary-button" type="button" onClick={() => onNavigate("tv")}><Eye size={17} /> Ouvrir le brief équipe</button></div>
            </GuidePanel>
          )}

          {section === "admin" && (
            <GuidePanel eyebrow="07 · Administrateur" title="Régler les ligues et leurs standards" icon={Settings2}>
              <p>L’onglet Administrateur sert à choisir une ligue et à ajuster ses cibles de zonage, de chargement et de réception. Il permet également de personnaliser les KPI, objectifs et pondérations du score de cette ligue.</p>
              <div className="guide-action-list">
                <GuideAction icon={Trophy} title="Choisir une ligue" tone="blue" detail="Activez LIGUE 2, LIGUE 1, LDC (Ligue des champions) ou CDM (Coupe du monde). Le niveau sélectionné devient la référence affichée dans le centre de pilotage." />
                <GuideAction icon={Target} title="Régler le zonage" tone="green" detail="Modifiez la cible en minutes directement dans le panneau de la ligue. Une valeur plus basse correspond à un standard plus exigeant." />
                <GuideAction icon={Clock3} title="Régler le chargement" tone="orange" detail="Modifiez le temps maximum par position au format HH:MM:SS. Une durée plus courte rend la cible plus exigeante." />
              <GuideAction icon={Clock3} title="Régler le temps de réception" tone="blue" detail="Modifiez le temps maximum par position au format HH:MM:SS. Ce seuil sert à qualifier les voyages de réception selon le périmètre de chaque indicateur." />
              <GuideAction icon={CheckCircle2} title="Régler l'objectif du score" tone="green" detail="L’objectif de la ligue sert de cible par défaut au score. Chaque KPI sélectionné peut conserver ce seuil ou avoir sa propre cible ; il rapporte ou coûte de 1 à 3 buts." />
              </div>
              <h3>Paramètres actuels des quatre ligues</h3>
              <div className="guide-league-grid" aria-label="Référentiel visuel des ligues">
                {guideLeagues.map((league) => (
                  <article key={league.id} className={`guide-league-card ${league.tone}`}>
                    <span className="guide-league-medal"><LeagueIcon leagueId={league.id} className="" /></span>
                    <div className="guide-league-card-top"><strong>{league.label}</strong><span>{league.id === "argent" ? "Référence" : "Niveau"}</span></div>
                    <p>{league.description}</p>
                    <div className="guide-league-values"><div><small>Zonage</small><strong>{league.zonageMinutes} min</strong></div><div><small>Chargement</small><strong>{formatTimeInput(league.loadingSeconds)}</strong></div><div><small>Réception</small><strong>{formatTimeInput(league.unloadingSeconds)}</strong></div><div><small>Objectif score</small><strong>{league.scoreTargetPercent}%</strong></div></div>
                    <LeagueTargetMeter league={league} />
                  </article>
                ))}
              </div>
              <div className="guide-callout warning"><AlertTriangle size={20} /><span><strong>Avant validation :</strong> les cibles de ligue et le barème du score sont enregistrés séparément par agence ; le barème est également propre à chaque ligue. La ligue active est mémorisée sur ce poste. Un changement de configuration peut modifier le résultat du MATCH actif, mais ne modifie jamais le score de référence à quatre KPI ni les données sources.</span></div>
              <p><strong>Changer de ligue peut modifier les résultats du diagnostic, puisque les objectifs changent.</strong> Après recalcul, le classement, le nombre de retards et les proportions des barres peuvent évoluer. Cela ne modifie jamais le fichier Excel importé.</p>
              <p>Les paramètres sont enregistrés par agence sur le serveur, avec une copie sur ce navigateur. Leur modification nécessite les droits d’import. En cas d’erreur d’enregistrement, vérifiez le message affiché avant de considérer les nouvelles cibles comme partagées.</p>
              <div className="guide-callout info"><Settings2 size={20} /><span><strong>Bon réflexe :</strong> choisissez la ligue, vérifiez les quatre seuils, puis ouvrez <strong>Personnaliser le score du MATCH</strong>. Simulez, enregistrez et contrôlez les bulles et le PDF avant diffusion. La rubrique suivante détaille ces étapes.</span></div>
              <div className="guide-actions"><button className="primary-button" type="button" onClick={() => onNavigate("admin")}><Settings2 size={17} /> Ouvrir Administrateur</button></div>
            </GuidePanel>
          )}

          {section === "score" && (
            <GuidePanel eyebrow="08 · Personnaliser le score" title="Choisir les KPI qui marquent ou encaissent des buts" icon={Target}>
              <p>Dans <strong>Administrateur → Personnaliser le score du MATCH</strong>, réglez le barème de la ligue sélectionnée pour votre agence. Les quatre KPI historiques restent disponibles comme <strong>score de référence</strong>, indépendant du score personnalisé.</p>
              <div className="guide-action-list">
                <GuideAction icon={CheckCircle2} title="Choisir 2 à 6 KPI" tone="green" detail="Sélectionnez les indicateurs actifs parmi Passes réussies, Tirs cadrés, Duels gagnés, Possession et les quatre taux 106J : ponctualité arrivage, départ, destination et température retour ramasse." />
                <GuideAction icon={Target} title="Fixer l’objectif de chaque KPI" tone="blue" detail="Utilisez l’objectif de la ligue ou un pourcentage personnalisé de 1 à 100 %. Pour atteindre l’objectif, le taux doit être strictement supérieur à la cible : une égalité ne suffit pas." />
                <GuideAction icon={Trophy} title="Pondérer les buts" tone="orange" detail="Pour chaque KPI, choisissez indépendamment de 1 à 3 buts marqués si le taux dépasse sa cible et de 1 à 3 buts encaissés s’il est inférieur ou égal à la cible." />
                <GuideAction icon={Eye} title="Prévisualiser et enregistrer" tone="blue" detail="Prévisualiser simule le score sur le dernier MATCH, sans sauvegarder. Cliquez sur Enregistrer le barème pour l’appliquer. Si une autre personne a modifié la configuration, rechargez les règles avant d’enregistrer." />
              </div>
              <section className="guide-topic"><h4>Comment lire le nouveau score ?</h4>
                <ul className="guide-reading-list">
                  <li><strong>Buts ≠ nombre de KPI.</strong> Un seul indicateur peut rapporter ou coûter plusieurs buts selon la pondération retenue.</li>
                  <li><strong>Score personnalisé.</strong> Le résultat tient compte exclusivement des 2 à 6 KPI enregistrés, de leurs objectifs et des poids attribués.</li>
                  <li><strong>Score de référence.</strong> Les quatre KPI historiques restent comparables entre agences, même si les barèmes personnalisés diffèrent.</li>
                  <li><strong>Score incomplet.</strong> Un KPI sélectionné sans valeur exploitable rend le résultat indisponible : l’absence ne crée pas un but encaissé fictif.</li>
                </ul>
              </section>
              <div className="guide-callout info"><FileCheck2 size={20} /><span><strong>Excel et 106J :</strong> les dates des deux fichiers peuvent différer. Les valeurs 106J associées au MATCH restent utilisables ; la date et le site source sont indiqués dans les bulles. Vérifiez leur pertinence avant diffusion.</span></div>
              <div className="guide-callout success"><CheckCircle2 size={20} /><span><strong>Transfert des vignettes :</strong> lorsqu’une ponctualité 106J est choisie pour le score, elle quitte <strong>Le collectif en chiffres</strong> et rejoint les bulles de <strong>Célébration activée</strong>. Elle revient après désélection si sa préférence de visibilité le permet.</span></div>
              <div className="guide-callout warning"><AlertTriangle size={20} /><span><strong>Attention à la portée :</strong> chaque agence et chaque ligue ont leurs propres règles. Modifier un barème peut modifier le score affiché du MATCH encore actif. Ce réglage ne fige pas à lui seul le résultat des journées passées et ne change jamais les fichiers sources.</span></div>
              <div className="guide-actions">
                <button className="primary-button" type="button" onClick={() => onNavigate("admin")}><Settings2 size={17} /> Personnaliser le score</button>
                <button className="secondary-button" type="button" onClick={() => onNavigate("match")}><LayoutDashboard size={17} /> Vérifier le MATCH</button>
              </div>
            </GuidePanel>
          )}

          {section === "pdf" && (
            <GuidePanel eyebrow="09 · Exporter le PDF" title="Diffuser un MATCH complet sur deux pages" icon={FileCheck2}>
              <p>Depuis <strong>Feuille de match</strong>, utilisez <strong>Personnaliser le PDF</strong> puis <strong>Exporter le MATCH en PDF</strong>. Le document reprend l’agence, la ligue, le score appliqué, les indicateurs sélectionnés, un graphique et les consignes enregistrées.</p>
              <div className="guide-action-list">
                <GuideAction icon={Settings2} title="Personnaliser la version papier" tone="blue" detail="Sélectionnez les KPI complémentaires et le graphique prioritaire, puis renseignez si nécessaire les synthèses papier du brief. Ces choix sont indépendants des 2 à 6 KPI qui composent le score." />
                <GuideAction icon={FileCheck2} title="Vérifier les deux pages" tone="green" detail="Page 1 : résultat et indicateurs réellement utilisés pour marquer ou encaisser des buts, avec leurs objectifs et pondérations. Page 2 : les informations complémentaires, le graphique et le brief. Le format reste limité à deux pages A4 paysage." />
                <GuideAction icon={CheckCircle2} title="Enregistrer puis exporter" tone="orange" detail="Enregistrez les réglages du PDF et les consignes modifiées avant le téléchargement. Contrôlez l’agence, la date, la ligue, les sources et les deux pages du document final." />
              </div>
              <section className="guide-topic"><h4>Ne confondez pas score et KPI complémentaires</h4>
                <ul className="guide-reading-list">
                  <li><strong>Score : 2 à 6 KPI.</strong> Ils sont choisis dans Administrateur. Les valeurs, objectifs et pondérations du score s’adaptent automatiquement au barème enregistré.</li>
                  <li><strong>Compléments : généralement 4 à 6 cartes.</strong> Ils sont choisis dans la personnalisation du PDF parmi les vignettes visibles du collectif. Si moins de quatre cartes sont disponibles, le nombre est adapté.</li>
                  <li><strong>Une valeur 106J ne s’imprime pas deux fois.</strong> Un taux déjà utilisé dans le score est écarté des cartes complémentaires, même s’il demeure coché dans les réglages PDF. Le nombre de cartes effectivement imprimées peut donc être inférieur au nombre sélectionné : relisez le document.</li>
                  <li><strong>Valeur manquante.</strong> Le PDF affiche « Indisponible » ou « N/D » avec une légende quand l’espace est réduit ; aucun pourcentage ni but fictif n’est ajouté.</li>
                </ul>
              </section>
              <div className="guide-callout info"><Shield size={20} /><span><strong>Versions synchronisées :</strong> le site compare le MATCH, la ligue, le barème, le profil PDF et le brief enregistrés. Si un élément a changé entre l’affichage et l’export, actualisez le MATCH, vérifiez les données, puis relancez le téléchargement.</span></div>
              <div className="guide-callout warning"><AlertTriangle size={20} /><span><strong>Images du brief :</strong> les captures restent visibles sur le site mais ne sont pas reproduites automatiquement dans le PDF. Si une rubrique ne contient que des captures, saisissez une synthèse écrite dans le configurateur PDF avant d’exporter.</span></div>
              <div className="guide-actions">
                <button className="primary-button" type="button" onClick={() => onNavigate("match")}><FileCheck2 size={17} /> Préparer le PDF</button>
                <button className="secondary-button" type="button" onClick={() => showSection("help")}><ArrowRight size={17} /> Vérifier avant diffusion</button>
              </div>
            </GuidePanel>
          )}

          {section === "help" && (
            <GuidePanel eyebrow="10 · Points d’attention" title="Les vérifications à faire avant de partager le résultat" icon={CircleHelp}>
              <div className="guide-checklist">
                <GuideCheck title="Le bon fichier a été importé" detail="Vérifiez le nom du fichier et la date de dernière donnée affichée après l’import." />
                <GuideCheck title="La plage horaire est la bonne" detail="Le badge Plage active doit correspondre au créneau que vous voulez analyser." />
                <GuideCheck title="Les contrôles sont compris" detail="Les lignes critiques, dates non lisibles et doublons potentiels sont des signaux de qualité à vérifier dans Excel." />
                <GuideCheck title="Les valeurs sont cohérentes" detail="Comparez opérations, positions, joueurs et duels avec la base Excel source avant une diffusion officielle." />
                <GuideCheck title="Le score reprend la bonne configuration" detail="Contrôlez la ligue, les 2 à 6 KPI retenus, les objectifs et pondérations. Distinguez le score personnalisé du score de référence." />
                <GuideCheck title="Le PDF correspond au MATCH" detail="Vérifiez le nombre de pages, le score, les sources Excel/106J et les consignes réellement enregistrées avant diffusion." />
                <GuideCheck title="Le résultat est validé humainement" detail="Le site aide à décider ; il ne remplace pas la vérification terrain ni la validation du responsable." />
              </div>
              <h3>Si quelque chose ne fonctionne pas</h3>
              <div className="guide-trouble-grid">
                <GuideTrouble title="FICHIER NON IMPORTÉ" detail="Vérifiez le format .xlsx et l’ordre des colonnes à partir de la cellule A1. Le nom de l’onglet est libre." />
                <GuideTrouble title="MATCH ACTUALISÉ avec alertes" detail="L’import a fonctionné. Ouvrez Excel, utilisez Ctrl + F ou les filtres pour retrouver les lignes signalées, puis décidez si elles doivent être corrigées." />
                <GuideTrouble title="Aucun match après Actualiser" detail="Actualiser ne lit pas votre ordinateur. Retournez dans Import et réimportez le dernier fichier Excel complet." />
                <GuideTrouble title="Plusieurs onglets compatibles" detail="Nommez l’onglet du match « Données » ou gardez uniquement l’extraction à importer dans une copie du classeur." />
                <GuideTrouble title="Mauvaise plage horaire" detail="Après avoir appliqué la plage horaire, vérifiez la date d’exploitation et le créneau affichés. Une plage dont l’heure de fin est antérieure à l’heure de début traverse minuit." />
                <GuideTrouble title="Indicateur indisponible" detail="Vérifiez la valeur issue de l’Excel ou du 106J associé. Une donnée manquante rend le score incomplet ; elle ne compte ni comme 0 % ni comme un but encaissé." />
                <GuideTrouble title="KPI sélectionné absent des bulles" detail="Vérifiez la ligue choisie, l’enregistrement du barème dans Administrateur et l’actualisation du MATCH. La simulation seule ne modifie pas le score." />
                <GuideTrouble title="Une vignette 106J a disparu" detail="Elle a peut-être été intégrée au score. Consultez les bulles sous Célébration activée, ou retirez-la du barème pour la retrouver dans le carrousel si elle y était autorisée." />
                <GuideTrouble title="Export PDF refusé" detail="Actualisez le MATCH et vérifiez les versions du score, du brief et du profil PDF. Enregistrez toute synthèse papier requise avant de télécharger." />
                <GuideTrouble title="Positions non qualifiables" detail="Ouvrez le détail du diagnostic. Vérifiez la réception et le zonage dans Excel : un délai inconnu n’est pas un retard confirmé." />
                <GuideTrouble title="Voyage exclu par erreur" detail="Dans Lecture opérationnelle, ouvrez Voyages exclus de l'analyse et utilisez Réintégrer sur le code concerné, si vos droits le permettent." />
                <GuideTrouble title="PDF 106J non importé" detail="Importez d'abord l'Excel, puis un rapport SIE.106J. Une autre date ou agence ne bloque pas l'import : la provenance des chiffres PDF reste affichée." />
                <GuideTrouble title="Résultat différent après une ligue" detail="Vérifiez les objectifs actifs. Un changement de cible peut modifier les retards et les résultats sans changer les opérations du fichier source." />
                <GuideTrouble title="Consignes non confirmées" detail="Vérifiez le message d’enregistrement. Sauvegarde locale uniquement ne garantit pas le partage ; un conflit exige de relire la version serveur avant de ressaisir." />
              </div>
              <div className="guide-limit-card"><strong>Aucune donnée après un redémarrage · Render Free</strong><p>Après une mise à jour ou un redémarrage du site, les imports, les barèmes personnalisés et les consignes du serveur peuvent disparaître. Réimportez votre Excel et votre PDF 106J, puis revérifiez le score, les ligues, le brief et le profil PDF.</p><p>L’hébergement actuel ne garantit pas de stockage persistant. Aucune sauvegarde ni restauration automatique n’est promise ; conservez les fichiers sources et les consignes importantes en dehors du site.</p></div>
              <div className="guide-callout info"><CircleHelp size={20} /><span>En cas de blocage, revenez à la règle de base : conserver l’original Excel, préparer une copie avec une seule extraction actualisée, puis refaire un import complet.</span></div>
            </GuidePanel>
          )}
          <div className="guide-step-footer">
            <button className="secondary-button compact" type="button" onClick={() => showSection("start")} disabled={activeIndex === 0}><ArrowRight size={16} className="guide-back-icon" /> Retour au début</button>
            <div>
              <button className="secondary-button compact" type="button" onClick={() => showSection(previousSection)} disabled={activeIndex === 0}>Étape précédente</button>
              <button className="primary-button compact" type="button" onClick={() => showSection(nextSection)} disabled={activeIndex === sections.length - 1}>Étape suivante <ArrowRight size={16} /></button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function GuidePanel({ eyebrow, title, icon: Icon, children }: { eyebrow: string; title: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <article className="guide-panel">
      <div className="guide-panel-heading"><div><p className="eyebrow">{eyebrow}</p><h3>{title}</h3></div><span className="guide-panel-icon"><Icon size={24} /></span></div>
      <div className="guide-panel-body">{children}</div>
    </article>
  );
}

function GuideFlowStep({ number, title, detail, tone }: { number: string; title: string; detail: string; tone: "blue" | "green" | "orange" | "red" }) {
  return <article className={`guide-flow-step ${tone}`}><b>{number}</b><strong>{title}</strong><span>{detail}</span></article>;
}

function GuideMiniCard({ icon: Icon, title, text }: { icon: LucideIcon; title: string; text: string }) {
  return <article className="guide-mini-card"><Icon size={18} /><strong>{title}</strong><span>{text}</span></article>;
}

function GuideShortcut({ keys, title, text }: { keys: string[]; title: string; text: string }) {
  return <article className="guide-shortcut"><div>{keys.map((key) => <kbd key={key}>{key}</kbd>)}</div><strong>{title}</strong><span>{text}</span></article>;
}

function GuideAction({ icon: Icon, title, tone, detail }: { icon: LucideIcon; title: string; tone: "blue" | "green" | "orange"; detail: string }) {
  return <article className={`guide-action ${tone}`}><Icon size={21} /><div><strong>{title}</strong><p>{detail}</p></div></article>;
}

function GuideScreenCard({ step, title, detail }: { step: string; title: string; detail: string }) {
  return <article className="guide-screen-card"><b>{step}</b><strong>{title}</strong><p>{detail}</p></article>;
}

function GuideEditCard({ title, detail }: { title: string; detail: string }) {
  return <article className="guide-edit-card"><Edit3 size={19} /><strong>{title}</strong><p>{detail}</p></article>;
}

function GuideCheck({ title, detail }: { title: string; detail: string }) {
  return <article className="guide-check"><CheckCircle2 size={20} /><div><strong>{title}</strong><p>{detail}</p></div></article>;
}

function GuideTrouble({ title, detail }: { title: string; detail: string }) {
  return <article className="guide-trouble"><strong>{title}</strong><p>{detail}</p></article>;
}

function ImportView({ session, onImported, onOpenMatch }: { session: Session; onImported: (snapshot: Snapshot) => void; onOpenMatch: () => void }) {
  const pendingImports = useRef(new WeakMap<File, string>());
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [state, setState] = useState<"idle" | "uploading" | "success" | "error">("idle");
  const [message, setMessage] = useState<string>("");
  const [details, setDetails] = useState<string[]>([]);
  const [importedSnapshot, setImportedSnapshot] = useState<Snapshot | null>(null);
  const [lastImportKind, setLastImportKind] = useState<"excel" | "pdf" | null>(null);
  const [agencyConfirmation, setAgencyConfirmation] = useState<{ file: File; token: string; detected: string } | null>(null);

  async function importFile(file: File | null, kind: "excel" | "pdf", confirmationToken?: string) {
    if (!file) {
      setState("error");
      setMessage(kind === "excel" ? "Sélectionne un fichier Excel .xlsx." : "Sélectionne un rapport PDF 106J.");
      setDetails([kind === "excel" ? "Choisis un classeur .xlsx avec les en-têtes en première ligne, à partir de A1." : "Le PDF doit contenir les indicateurs journaliers SIE.106J."]);
      return;
    }
    if (state === "uploading") return;
    const formData = new FormData();
    formData.append("file", file);
    if (confirmationToken && kind === "excel") formData.append("agencyConfirmation", confirmationToken);
    if (!confirmationToken) setAgencyConfirmation(null);
    setState("uploading");
      setMessage(kind === "excel" ? "Contrôle du fichier Excel en cours..." : "Lecture du rapport PDF 106J en cours...");
    setDetails([]);
    setImportedSnapshot(null);
    try {
      const expected = pendingImports.current.get(file)
        ?? (await fetchAgencySyncState(session)).snapshotRevision ?? "empty";
      pendingImports.current.set(file, expected);
      const response = await fetch(`/api/agencies/${encodeURIComponent(session.agency.code)}/import`, {
        method: "POST",
        headers: { "x-access-code": session.accessCode, "x-expected-snapshot-revision": expected },
        body: formData,
      });
      let payload: { message?: string; action?: string; snapshot?: Snapshot; agencyConfirmation?: string; detectedAgency?: string; pdfAssociation?: { status: string; message: string } };
      try {
        payload = await response.json();
      } catch {
        throw new Error("Confirmation illisible");
      }
      if (response.status === 409 && payload.agencyConfirmation && kind === "excel") {
        setAgencyConfirmation({ file, token: payload.agencyConfirmation, detected: payload.detectedAgency ?? "non identifiée" });
        setState("error");
        setMessage(payload.message ?? "Vérifie l’agence d’origine du fichier.");
        setDetails([payload.action ?? "Confirme seulement si ce classeur appartient à ton agence."]);
        return;
      }
      if (!response.ok || !payload.snapshot) {
        setState("error");
        setMessage(payload.message ?? "Le fichier n'a pas été importé.");
        setDetails([payload.action].filter((detail): detail is string => Boolean(detail)));
        return;
      }
      pendingImports.current.delete(file);
      setAgencyConfirmation(null);
      setState("success");
      setLastImportKind(kind);
      setMessage(kind === "excel" ? (payload.snapshot.validation.importReadiness?.status === "partial" ? "Fichier exploitable partiellement : le score opérationnel ne peut pas être calculé. Consulte les sources manquantes ci-dessous." : "Le match est prêt.") : "Les indicateurs 106J sont prêts.");
      setDetails([...(payload.snapshot.validation.warnings ?? []), ...(payload.pdfAssociation?.status && payload.pdfAssociation.status !== "matched" ? [payload.pdfAssociation.message] : [])]);
      setImportedSnapshot(payload.snapshot);
      onImported(payload.snapshot);
    } catch {
      setState("error");
      setMessage("Confirmation de l’import indisponible. Aucun réessai automatique.");
      setDetails(["Vérifie la connexion et le match actuel, puis réessaie avec le même fichier si nécessaire."]);
    }
  }

  return (
    <section className="import-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Import</p>
          <h2>Déposer le fichier, actualiser le match</h2>
          <p>Importe séparément l’Excel du match et le PDF 106J de ton choix, même d'une autre date ou agence. La provenance du PDF restera affichée.</p>
        </div>
      </div>
      <div className="import-sources">
        <ImportSourceDropZone file={excelFile} accept=".xlsx" icon={FileSpreadsheet} title="1. Excel du match" emptyLabel="Déposer ou sélectionner le fichier .xlsx" detail="Nom d’onglet libre · En-têtes en A1:H1 ou A1:G1 pour les anciens fichiers." inputRef={excelInputRef} onFile={(next) => { setExcelFile(next); setAgencyConfirmation(null); setState("idle"); setMessage(""); }} />
        <ImportSourceDropZone file={pdfFile} accept=".pdf" icon={FileCheck2} title="2. PDF 106J" emptyLabel="Déposer ou sélectionner le rapport PDF 106J" detail="Taux journaliers et tonnages Distribution / Expédition." inputRef={pdfInputRef} onFile={(next) => { setPdfFile(next); setState("idle"); setMessage(""); }} />
      </div>
      <div className="import-actions import-source-actions">
        <button className="primary-button" type="button" onClick={() => importFile(excelFile, "excel")} disabled={state === "uploading"}><Upload size={18} /> {state === "uploading" ? "Import en cours..." : "Contrôler et importer Excel"}</button>
        <button className="secondary-button" type="button" onClick={() => importFile(pdfFile, "pdf")} disabled={state === "uploading"}><FileCheck2 size={18} /> Importer le PDF 106J</button>
      </div>
      {message && (
        <div className={`import-result ${state}`}>
          {state === "error" ? <XCircle size={24} /> : state === "success" ? <CheckCircle2 size={24} /> : <RefreshCw size={24} />}
          <div>
            <strong>{state === "error" ? "IMPORT À VÉRIFIER" : state === "success" ? (lastImportKind === "pdf" ? "PDF 106J ACTUALISÉ" : importedSnapshot?.validation.importReadiness?.status === "partial" ? "IMPORT PARTIEL" : "MATCH ACTUALISÉ") : "CONTRÔLE EN COURS"}</strong>
            <p>{message}</p>
            {details.map((detail) => <span key={detail}>{detail}</span>)}
          </div>
        </div>
      )}
      {agencyConfirmation && <section className="import-result error" role="alert" aria-label="Confirmation d’agence requise">
        <AlertTriangle size={24} />
        <div>
          <strong>VÉRIFICATION D’AGENCE</strong>
          <p>Agence connectée : {session.agency.name}. Agence segment majoritaire détectée : {agencyConfirmation.detected}.</p>
          <p>Un segment majoritaire ne prouve pas l’agence propriétaire. Vérifie le classeur avant de confirmer.</p>
          <button className="primary-button compact" type="button" onClick={() => void importFile(agencyConfirmation.file, "excel", agencyConfirmation.token)}>Je confirme que ce fichier appartient à mon agence</button>
          <button className="secondary-button compact" type="button" onClick={() => { setAgencyConfirmation(null); setState("idle"); setMessage(""); }}>Annuler</button>
        </div>
      </section>}
      {importedSnapshot && (
        <div className="import-summary">
          <Fact label="Opérations" value={formatNumber(importedSnapshot.summary.operations)} />
          <Fact label="Joueurs" value={String(importedSnapshot.summary.players)} />
          <Fact label="Positions" value={formatNumber(importedSnapshot.summary.positions)} />
          <Fact label="Dernière donnée" value={formatDateTime(importedSnapshot.match.lastOperation ?? importedSnapshot.importedAt)} />
          <button className="primary-button" type="button" onClick={onOpenMatch}>
            Voir le match
            <ArrowRight size={18} />
          </button>
        </div>
      )}
    </section>
  );
}

function ImportSourceDropZone({ file, accept, icon: Icon, title, emptyLabel, detail, inputRef, onFile }: { file: File | null; accept: string; icon: LucideIcon; title: string; emptyLabel: string; detail: string; inputRef: MutableRefObject<HTMLInputElement | null>; onFile: (file: File | null) => void }) {
  return (
    <div className={`drop-zone import-source-drop-zone ${file ? "has-file" : ""}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); onFile(event.dataTransfer.files[0] ?? null); }} onClick={() => inputRef.current?.click()}>
      <Icon size={34} />
      <strong>{title}</strong>
      <span>{file ? file.name : emptyLabel}</span>
      <small>{detail}</small>
      <input ref={inputRef} type="file" accept={accept} onChange={(event) => onFile(event.target.files?.[0] ?? null)} hidden />
    </div>
  );
}

function Metric({ icon: Icon, label, value, detail, tone = "neutral" }: { icon: LucideIcon; label: string; value: string; detail: string; tone?: "neutral" | "primary" | "danger" | "safe" }) {
  return (
    <article className={`metric-card ${tone}`}>
      <Icon size={22} />
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function Fact({ label, value, emphasis = false }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div className={`fact-card ${emphasis ? "emphasis" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="section-title">
      <h3>{title}</h3>
      <p>{subtitle}</p>
    </div>
  );
}

function kickoffState(snapshot: Snapshot): {
  tone: "ready" | "live" | "finished";
  title: string;
  statusLabel: string;
  detail: string;
  cta: string;
} {
  const lastOperation = snapshot.match.lastOperation ? new Date(snapshot.match.lastOperation) : null;

  return {
    tone: "ready",
    title: "Match prêt",
    statusLabel: "Coup d'envoi prêt",
    detail: `Dernière donnée : ${formatDateTime(lastOperation?.toISOString() ?? snapshot.importedAt)}.`,
    cta: "Donner le coup d'envoi",
  };
}

type FootballScore = {
  goalsFor: number;
  goalsAgainst: number;
  targetPercent: number;
  reachedIndicators: number;
  indicatorCount: number;
  indicatorDetails: Array<{ id: string; label: string; reached: boolean | null }>;
  customized: boolean;
  referenceScore: WeightedScorePreview["referenceScore"] | null;
  available: boolean;
  loading: boolean;
  missingLabels: string[];
};

function buildFootballScore(snapshot: Snapshot, targetPercent: number, liveScore: ActiveScoreState | null): FootballScore {
  const scored=liveScore?.preview;
  const available=scored?.status==="available"
    && Number.isInteger(scored.goalsFor)
    && Number.isInteger(scored.goalsAgainst);
  const details=scored?.indicators.map(item=>({
    id:item.id,label:item.label,reached:item.reached,
  }))??[
    {id:"passRate",label:"Passes réussies",reached:null},
    {id:"loadingPercent",label:"Tirs cadrés",reached:null},
    {id:"unloadingPercent",label:"Duels gagnés",reached:null},
    {id:"possessionPercent",label:"Possession",reached:null},
  ];
  return {
    goalsFor:available?Number(scored?.goalsFor):0,
    goalsAgainst:available?Number(scored?.goalsAgainst):0,
    targetPercent,
    reachedIndicators:details.filter(item=>item.reached===true).length,
    indicatorCount:details.length,
    indicatorDetails:details,
    customized:Boolean(liveScore?.customized),
    referenceScore:scored?.referenceScore??(snapshot.operationalScore??null),
    available,
    loading:!liveScore,
    missingLabels:scored?.missingIndicators.map(item=>item.label)??[],
  };
}

function matchCeremonyOutcome(footballScore: FootballScore): {
  tone: MatchCeremonyTone;
  title: string;
  verdict: string;
  message: string;
  collectiveTitle: string;
  celebration: boolean;
} {
  if (!footballScore.available) {
    return {
      tone: "rework",
      title: "Match à compléter",
      verdict: "SCORE INCOMPLET",
      message: footballScore.loading
        ? "Synchronisation du score avec le barème enregistré en cours."
        : "Score opérationnel incomplet : "+(footballScore.missingLabels.join(", ") || "données manquantes")+" ; aucun but fictif comptabilisé.",
      collectiveTitle: "Performance à compléter",
      celebration: false,
    };
  }

  const scoreLabel = `${footballScore.goalsFor} - ${footballScore.goalsAgainst}`;
  const scoreDetail = `${footballScore.reachedIndicators} indicateur(s) sur ${footballScore.indicatorCount} dépassent leur objectif`+
    (footballScore.customized?" (barème personnalisé)":
      " de "+formatNumber(footballScore.targetPercent)+"%");

  if (footballScore.goalsFor > footballScore.goalsAgainst) {
    return {
      tone: "victory",
      title: "Coup de sifflet final",
      verdict: "Célébration activée",
      message: `Score opérationnel : ${scoreLabel}. ${scoreDetail}.`,
      collectiveTitle: "Performance d'équipe validée",
      celebration: true,
    };
  }

  if (footballScore.goalsFor === footballScore.goalsAgainst) {
    return {
      tone: "controlled",
      title: "Match terminé",
      verdict: "Match à l'équilibre",
      message: `Score opérationnel : ${scoreLabel}. ${scoreDetail}. Les indicateurs sont partagés.`,
      collectiveTitle: "Collectif en maîtrise",
      celebration: false,
    };
  }

  return {
    tone: "rework",
    title: "Coup de sifflet final",
    verdict: "ACTION NÉCESSAIRE",
    message: `Score opérationnel : ${scoreLabel}. ${scoreDetail}. La priorité est de sécuriser les indicateurs manquants.`,
    collectiveTitle: "Reconnaissance et reprise terrain",
    celebration: false,
  };
}

function FootballScoreDisplay({ footballScore }: { footballScore: FootballScore }) {
  const scoreLabel=footballScore.available
    ? footballScore.goalsFor+" - "+footballScore.goalsAgainst : "— - —";
  const detail=footballScore.available
    ? footballScore.reachedIndicators+" KPI atteints / "+footballScore.indicatorCount
      +" · "+(footballScore.customized?"barème pondéré":"objectif "+footballScore.targetPercent+"%")
    :footballScore.loading?"Synchronisation du score en cours."
      :"Score incomplet · "+(footballScore.missingLabels.join(", ")||"données manquantes");
  return (
    <div className={`football-score-panel${footballScore.available?"":" is-unavailable"}`}
      aria-label={`Score opérationnel : ${scoreLabel}`}>
      <div className="football-score-heading">
        <span>{footballScore.customized?"Score personnalisé":"Score opérationnel"}</span>
        <small>{footballScore.indicatorCount} indicateurs</small>
      </div>
      <div className="football-score-line">
        <div className="football-score-side football-score-side-for">
          <span>Buts marqués</span>
          <strong>{footballScore.available?footballScore.goalsFor:"—"}</strong>
          <small>objectifs atteints (pondérés)</small>
        </div>
        <span className="football-score-separator" aria-hidden="true">-</span>
        <div className="football-score-side football-score-side-against">
          <span>Buts encaissés</span>
          <strong>{footballScore.available?footballScore.goalsAgainst:"—"}</strong>
          <small>objectifs non atteints (pondérés)</small>
        </div>
      </div>
      <p>{detail}</p>
      <div className="football-score-meter" aria-label={`Barème : ${footballScore.available
        ?footballScore.reachedIndicators+" indicateur(s) atteints sur "+footballScore.indicatorCount
        :"indisponible"}`}>
        {footballScore.indicatorDetails.map(item=>(
          <span key={item.id} className={!footballScore.available?"is-unavailable"
            :item.reached===true?"is-reached":"is-below"} aria-hidden="true" />
        ))}
      </div>
      <div className="football-score-integrated" aria-label="KPI intégrés au score">
        <span>Intègre :</span>
        {footballScore.indicatorDetails.map(item=><b key={item.id}>{item.label}</b>)}
      </div>
      {footballScore.customized && footballScore.referenceScore?.status==="available" && (
        <p className="football-score-reference">
          Référence inter-agences (4 KPI) : {footballScore.referenceScore.goalsFor} - {footballScore.referenceScore.goalsAgainst}
        </p>
      )}
    </div>
  );
}

function YellowCardsPanel({ snapshot, redCards }: { snapshot: Snapshot; redCards: string }) {
  const cards = snapshot.yellowCards ?? [];
  const audit = snapshot.yellowCardAudit;
  const disciplineStatus = yellowCardStatus(audit);
  const redCardEntries = redCards.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
  return (
    <div className={`yellow-cards-panel${redCardEntries.length > 0 ? " has-red-cards" : ""}`}>
      <section className="yellow-cards-content" aria-label="Cartons jaunes">
        {cards.length === 0 ? (
          <div className="yellow-cards-heading">
            <span><CreditCard size={16} /> Cartons jaunes</span>
            <strong>{cards.length}</strong>
          </div>
        ) : (
            <details className="yellow-cards-disclosure" name="match-discipline">
              <summary title="Afficher le détail des cartons jaunes" aria-label="Afficher le détail des cartons jaunes">
                <div className="yellow-cards-heading">
                  <span><CreditCard size={16} /> Cartons jaunes</span>
                  <strong>{cards.length}</strong>
                </div>
              </summary>
              <ul>
                {cards.map((card, index) => (
                  <li key={`${card.playerName}-${card.time}-${index}`}>
                    <b>{card.playerName}</b>
                    <small>{card.time}{card.operationType ? ` · ${card.operationType}` : ""}{card.reason ? ` · ${card.reason}` : ""}{card.travelCode ? ` · ${card.travelCode}` : ""}</small>
                  </li>
                ))}
              </ul>
            </details>
        )}
        {cards.length === 0 && redCardEntries.length === 0 && <p>{disciplineStatus.empty}</p>}
        {disciplineStatus.notice && <p>{disciplineStatus.notice}</p>}
        {audit?.sourceAvailable && <small className="yellow-cards-summary">Température : {disciplineStatus.temperature} · Chargement à quai : {disciplineStatus.loading}{audit.byReason.other > 0 ? ` · Autres : ${audit.byReason.other}` : ""}</small>}
        {audit?.matrix.unlistedCandidates.length ? (
          <p className="yellow-cards-matrix-warning" role="status">
            {audit.matrix.unlistedCandidates.length} cartons réintégrés depuis la matrice Excel.
          </p>
        ) : null}
      </section>
      {redCardEntries.length > 0 && (
        <section className="red-cards-panel" aria-label="Cartons rouges">
            <details className="red-cards-disclosure" name="match-discipline">
              <summary title="Afficher le détail des cartons rouges" aria-label="Afficher le détail des cartons rouges">
                <div className="red-cards-heading">
                  <span><CreditCard size={16} /> Cartons rouges</span>
                  <strong>{redCardEntries.length}</strong>
                </div>
              </summary>
              <ul>{redCardEntries.map((entry, index) => <li key={`${index}-${entry}`}><b>{entry}</b></li>)}</ul>
            </details>
        </section>
      )}
    </div>
  );
}

const TEAM_MOTIVATION_MESSAGES = [
  { minimumIndicators: 3, text: "Excellente dynamique. On garde l'intensité jusqu'au bout." },
  { minimumIndicators: 2, text: "Le collectif est lancé. On garde le rythme et on finit fort." },
  { minimumIndicators: 1, text: "La base est là. On se resserre et on transforme chaque action." },
  { minimumIndicators: 0, text: "Chaque action compte. On reste soudés et on repart ensemble." },
] as const;

function teamMotivationMessage(footballScore: FootballScore): string {
  return TEAM_MOTIVATION_MESSAGES.find(({ minimumIndicators }) => footballScore.available && footballScore.goalsFor >= minimumIndicators)?.text ?? TEAM_MOTIVATION_MESSAGES.at(-1)!.text;
}

function buildAwardItems(snapshot: Snapshot): MatchAward[] {
  const winners = [snapshot.highlights.bestScorer, snapshot.highlights.defensiveWall, snapshot.highlights.bestPasser]
    .flatMap((highlight) => highlight ? [highlight.name] : []);
  const polyvalent = ceremonyPolyvalents(snapshot.players, winners)[0];
  return [
    {
      kind: "attack",
      label: "Meilleur buteur",
      symbol: "ATQ",
      podiumLabel: "Attaque",
      highlight: snapshot.highlights.bestScorer,
    },
    {
      kind: "midfield",
      label: "Meilleur passeur",
      symbol: "MIL",
      podiumLabel: "Milieu",
      highlight: snapshot.highlights.bestPasser,
    },
    {
      kind: "defense",
      label: "Meilleur défenseur",
      symbol: "DEF",
      podiumLabel: "Défense",
      highlight: snapshot.highlights.defensiveWall,
    },
    {
      kind: "polyvalent",
      label: "Meilleur polyvalent",
      symbol: "ALL",
      podiumLabel: "Polyvalence",
      highlight: playerHighlight(polyvalent, "Polyvalence", "Joueur le plus polyvalent non déjà récompensé"),
    },
  ].filter((award): award is MatchAward => Boolean(award.highlight));
}

function reorderMatchSheetAwards(awards: MatchAward[]) {
  const reordered = [...awards];
  const midfieldIndex = reordered.findIndex((award) => award.kind === "midfield");
  const defenseIndex = reordered.findIndex((award) => award.kind === "defense");
  if (midfieldIndex !== -1 && defenseIndex !== -1) {
    [reordered[midfieldIndex], reordered[defenseIndex]] = [reordered[defenseIndex], reordered[midfieldIndex]];
  }
  return reordered;
}

function playerHighlight(player: Player | undefined, label: string, detail: string): NonNullable<Highlight> | null {
  if (!player) return null;
  return { label, detail, name: player.name, role: player.role, operations: player.operations, value: player.polyvalence, valueLabel: "polyvalence", score: player.score };
}

function awardReferenceScore(award: MatchAward, player: Player | undefined) {
  if (award.kind === "polyvalent") return { value: award.highlight.value, label: "polyvalence", suffix: "%" };
  const operationType = award.kind === "attack" ? "CHG" : award.kind === "midfield" ? "ZONAGE" : "DECHG";
  const label = operationType === "DECHG" ? "positions RECEPTION" : `positions ${operationType}`;
  return { value: player?.positionsByType?.[operationType] ?? 0, label, suffix: "" };
}

function buildAwardChallengers(players: Player[], award: MatchAward) {
  const operationType = award.kind === "attack" ? "CHG" : award.kind === "midfield" ? "ZONAGE" : award.kind === "defense" ? "DECHG" : null;
  const operationCount = (player: Player) => {
    if (!operationType) return player.polyvalence;
    return player.byType[operationType] ?? 0;
  };
  const positionCount = (player: Player) => operationType ? player.positionsByType?.[operationType] ?? 0 : player.positions;
  const ranked = players
    .filter((player) => player.name !== award.highlight.name && (operationType ? operationCount(player) > 0 : player.operationTypes >= 2))
    .sort((a, b) => {
      return (operationType ? positionCount(b) - positionCount(a) : 0) || operationCount(b) - operationCount(a) || b.operations - a.operations || a.name.localeCompare(b.name, "fr");
    })
    .slice(0, 2);
  const leader = players.find((player) => player.name === award.highlight.name);
  const leaderOperationCount = leader ? operationCount(leader) : 0;
  const leaderPositionCount = leader ? positionCount(leader) : 0;
  return ranked.map((player) => ({
    player,
    operations: operationCount(player),
    delta: leaderOperationCount - operationCount(player),
    positions: positionCount(player),
    positionDelta: leaderPositionCount - positionCount(player),
    score: player.polyvalence,
    scoreDelta: (leader?.polyvalence ?? 0) - player.polyvalence,
  }));
}

function awardHoverTitle(player: Player | undefined, highlight: NonNullable<Highlight>) {
  if (!player) return `${highlight.name} - ${highlight.role} - ${formatHighlightValue(highlight)}`;
  return `${player.name} - ${displayRole(player.role)} - CHG ${player.byType.CHG} / ZONAGE ${player.byType.ZONAGE} / Réception ${player.byType.DECHG}`;
}

function formatHighlightValue(highlight: NonNullable<Highlight>) {
  const value = highlight.value ?? highlight.operations;
  const label = humanizeOperationLabel(highlight.valueLabel ?? "opérations");
  return `${formatNumber(value)}${label === "polyvalence" ? "%" : " " + label}`;
}

function humanizeOperationLabel(label: string) {
  return label.replace(/\bDECHG?\b/g, "Réception");
}

function buildCompositionGroups(players: Player[]): Record<CompositionRole, Player[]> {
  const sortPlayers = (items: Player[]) => [...items].sort((a, b) => b.operations - a.operations || a.name.localeCompare(b.name, "fr"));
  return {
    Attaquant: sortPlayers(players.filter((player) => player.role === "Attaquant")),
    Milieu: sortPlayers(players.filter((player) => player.role === "Milieu")),
    Défenseur: sortPlayers(players.filter((player) => player.role === "Défenseur")),
  };
}

function percentValue(value: number, total: number) {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

function splitFormationRows(players: Player[]) {
  if (players.length === 0) return [];
  const rowCount = players.length <= 5 ? 1 : players.length <= 12 ? 2 : 3;
  const rows = Array.from({ length: rowCount }, () => [] as Player[]);
  players.forEach((player, index) => rows[index % rowCount].push(player));
  return rows.filter((row) => row.length > 0);
}

function buildJerseyNumbers(players: Player[]) {
  return new Map(
    [...players]
      .sort((a, b) => b.operations - a.operations || a.name.localeCompare(b.name, "fr"))
      .map((player, index) => [player.name, index + 1])
  );
}

function formatJerseyNumber(value: number) {
  return String(value).padStart(2, "0").slice(-2);
}

function StatLine({ label, value, raw }: { label: string; value: number; raw: number }) {
  return (
    <div className="stat-line">
      <div>
        <span>{label}</span>
        <strong>{raw} opérations</strong>
      </div>
      <div className="bar-track">
        <div className="bar-fill" style={{ width: `${Math.min(100, value)}%` }} />
      </div>
      <b>{value}%</b>
    </div>
  );
}

function delayedPositions(snapshot: Snapshot) {
  return Math.max(0, snapshot.summary.duelTotal - snapshot.summary.duelWon);
}

function causerieStorageKey(snapshot: Snapshot) {
  return `stef-causerie:${snapshot.agency.code}:${snapshot.match.date}`;
}

function readLocalCauseriePlan(snapshot: Snapshot): CauseriePlan | null {
  try {
    const saved = readStorageValue("local", causerieStorageKey(snapshot)) ??
      (snapshot.match.legacyDate && snapshot.match.legacyDate !== snapshot.match.date
        ? readStorageValue("local", `stef-causerie:${snapshot.agency.code}:${snapshot.match.legacyDate}`)
        : null);
    if (!saved) return null;
    const stored = JSON.parse(saved);
    const normalized = normalizeCauseriePlan(stored);
    if (!(Number(stored?.briefLayoutVersion) >= BRIEF_LAYOUT_VERSION)) {
      writeLocalCauseriePlan(snapshot, normalized);
    }
    return normalized;
  } catch {
    return null;
  }
}

function writeLocalCauseriePlan(snapshot: Snapshot, plan: CauseriePlan) {
  writeStorageValue("local", causerieStorageKey(snapshot), JSON.stringify(plan));
}

function matchKpiStorageKey(snapshot: Snapshot) {
  return `stef-match-kpis-v3:${snapshot.agency.code}:${snapshot.match.date}`;
}

function legacyMatchKpiStorageKey(snapshot: Snapshot) {
  return `stef-match-kpis-v2:${snapshot.agency.code}:${snapshot.match.date}`;
}

function loadMatchKpiCopy(snapshot: Snapshot): MatchKpiCopy {
  const defaults = defaultMatchKpiCopy();
  const saved = readStorageValue("local", matchKpiStorageKey(snapshot)) ?? readStorageValue("local", legacyMatchKpiStorageKey(snapshot));
  if (!saved) return defaults;
  try {
    const parsed = JSON.parse(saved) as Partial<MatchKpiCopy>;
    return normalizeMatchKpiCopy({
      injuriesValue: parsed.injuriesValue ?? defaults.injuriesValue,
      expectedPlayersValue: parsed.expectedPlayersValue ?? defaults.expectedPlayersValue,
    });
  } catch {
    return defaults;
  }
}

function defaultMatchKpiCopy(): MatchKpiCopy {
  return {
    injuriesValue: "",
    expectedPlayersValue: "",
  };
}

function normalizeMatchKpiCopy(copy: Partial<MatchKpiCopy> | null | undefined): MatchKpiCopy {
  const injuriesValue = typeof copy?.injuriesValue === "string" ? copy.injuriesValue : "";
  const expectedPlayersValue = typeof copy?.expectedPlayersValue === "string" ? copy.expectedPlayersValue : "";
  return {
    injuriesValue: injuriesValue.trim() === "" ? "" : String(clampEditableKpi(injuriesValue, 0, 0, 99)),
    expectedPlayersValue: expectedPlayersValue.trim() === "" ? "" : String(clampEditableKpi(expectedPlayersValue, 1, 1)),
  };
}

function clampEditableKpi(value: string, fallback: number, min: number, max?: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const bounded = Math.max(min, parsed);
  return max === undefined ? bounded : Math.min(max, bounded);
}

function formatRealStaffPercent(snapshot: Snapshot, expectedValue: string) {
  const expected = Number(expectedValue);
  if (!Number.isFinite(expected) || expected < 1) return "À renseigner";
  const percent = Math.round((snapshot.summary.players / expected) * 1000) / 10;
  return `${formatNumber(percent)}%`;
}

function formatRealStaffDetail(snapshot: Snapshot, expectedValue: string) {
  const expected = Number(expectedValue);
  if (!Number.isFinite(expected) || expected < 1) {
    return `${formatNumber(snapshot.summary.players)} joueur(s) présent(s) · effectif prévu à renseigner`;
  }
  return `${formatNumber(snapshot.summary.players)} joueur(s) présent(s) / ${formatNumber(expected)} prévu(s)`;
}

function buildDefaultCauseriePlan(snapshot: Snapshot): CauseriePlan {
  const priority = findCauserieValue(snapshot, "Priorité");
  const risk = findCauserieValue(snapshot, "Risque");
  const objective = findCauserieValue(snapshot, "Objectif") || snapshot.match.objective;
  const arbitration = findCauserieValue(snapshot, "Arbitrage");
  const review = findCauserieValue(snapshot, "Heure");
  const weakRole = snapshot.summary.roleDistribution.reduce((min, current) => current.percent < min.percent ? current : min, snapshot.summary.roleDistribution[0]);
  const late = delayedPositions(snapshot);
  const action = matchAction(snapshot);

  return {
    team: "",
    manager: "",
    updatedAt: null,
    briefLayoutVersion: BRIEF_LAYOUT_VERSION,
    attack: padPlanLines([
      priority,
      objective,
      snapshot.summary.operationCounts.CHG ? `${formatNumber(snapshot.summary.operationCounts.CHG)} opérations CHG à piloter.` : "",
    ]),
    midfield: padPlanLines([
      arbitration,
      weakRole ? `Équilibre terrain : ${displayRole(weakRole.role)} à ${Math.round(weakRole.percent)}% des joueurs.` : "",
      snapshot.summary.operationCounts.ZONAGE ? `${formatNumber(snapshot.summary.operationCounts.ZONAGE)} opérations ZONAGE.` : "",
      risk,
      late > 0 ? `${late} position(s) à sécuriser.` : "Risque principal maîtrisé sur le dernier import.",
      snapshot.summary.operationCounts.DECHG ? `${formatNumber(snapshot.summary.operationCounts.DECHG)} opérations de réception.` : "",
    ]),
    defense: padPlanLines([]),
    attachments: {
      attack: [],
      midfield: [],
      defense: [],
    },
    mercato: "",
    mercatoProfiles: {},
    redCards: "",
    visibleIndicators: [...BRIEF_INDICATOR_IDS],
    visibleIndicatorsVersion: BRIEF_INDICATOR_SELECTION_VERSION,
    coach: {
      tactic: action.title,
      priority: priority || action.detail,
      arbitration: arbitration || "À préciser pendant la causerie.",
      review: review || "À planifier.",
    },
  };
}

function buildEmptyCauseriePlan(): CauseriePlan {
  return {
    revision: undefined,
    briefLayoutVersion: BRIEF_LAYOUT_VERSION,
    team: "",
    manager: "",
    updatedAt: null,
    attack: ["", "", ""],
    midfield: ["", "", ""],
    defense: ["", "", ""],
    attachments: {
      attack: [],
      midfield: [],
      defense: [],
    },
    mercato: "",
    mercatoProfiles: {},
    redCards: "",
    visibleIndicators: [...BRIEF_INDICATOR_IDS],
    visibleIndicatorsVersion: BRIEF_INDICATOR_SELECTION_VERSION,
    coach: {
      tactic: "",
      priority: "",
      arbitration: "",
      review: "",
    },
  };
}

function normalizeCauseriePlan(plan: Partial<CauseriePlan> | null | undefined): CauseriePlan {
  const fallback = buildEmptyCauseriePlan();
  const input = plan && typeof plan === "object" ? plan : fallback;
  const layout = migrateBriefLayout(input);
  const text = (value: unknown, fallbackValue = "") => typeof value === "string" ? value : fallbackValue;
  const planLines = (value: unknown) => padPlanLines(Array.isArray(value) ? value.filter((line): line is string => typeof line === "string") : []);
  const updatedAt = typeof input.updatedAt === "string" ? input.updatedAt : null;
  const mercato = text(input.mercato);
  return {
    revision: input.revision,
    briefLayoutVersion: BRIEF_LAYOUT_VERSION,
    team: text(input.team, fallback.team),
    manager: text(input.manager, fallback.manager),
    updatedAt,
    attack: planLines(layout.attack),
    midfield: planLines(layout.midfield),
    defense: planLines(layout.defense),
    attachments: {
      attack: layout.attachments.attack,
      midfield: layout.attachments.midfield,
      defense: layout.attachments.defense,
    },
    mercato,
    mercatoProfiles: normalizeMercatoProfiles(input.mercatoProfiles, mercato),
    redCards: text(input.redCards),
    visibleIndicators: normalizeBriefIndicators(input.visibleIndicators, input.visibleIndicatorsVersion ?? 1),
    visibleIndicatorsVersion: BRIEF_INDICATOR_SELECTION_VERSION,
    coach: {
      tactic: text(input.coach?.tactic),
      priority: text(input.coach?.priority),
      arbitration: text(input.coach?.arbitration),
      review: text(input.coach?.review),
    },
  };
}

function normalizeMercatoProfiles(value: unknown, mercato: string): MercatoProfiles {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entrantKeys = new Set(parseMercatoEntrants(mercato).map((entrant) => entrant.key));
  const profiles: MercatoProfiles = {};
  for (const [rawKey, rawProfile] of Object.entries(value)) {
    const key = rawKey.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("fr-FR").slice(0, 240);
    if (!entrantKeys.has(key)) continue;
    if (rawProfile === "female" || rawProfile === "male") profiles[key] = rawProfile;
  }
  return profiles;
}

function hasManualCauserieContent(plan: CauseriePlan, snapshot: Snapshot) {
  const hasZoneContent = [...plan.attack, ...plan.midfield, ...plan.defense].some((item) => item.trim().length > 0);
  const hasAttachment = Object.values(plan.attachments).some((items) => items.length > 0);
  const hasMetadata = plan.team.trim().length > 0 || plan.manager.trim().length > 0;
  if (hasZoneContent || hasAttachment || hasMetadata || plan.mercato.trim().length > 0 || plan.redCards.trim().length > 0 || plan.visibleIndicators.length !== BRIEF_INDICATOR_IDS.length) return true;

  const generated = buildDefaultCauseriePlan(snapshot).coach;
  const legacyGenerated = new Set([
    "Reprendre les duels ouverts",
    "Reprendre les positions hors délai cible.",
    "Reprendre les duels hors délai cible.",
    "Surveiller l'équilibre milieu.",
    "À préciser pendant la causerie.",
    "Après correction de l'import.",
    "À planifier.",
  ]);
  return Object.entries(plan.coach).some(([field, value]) => {
    const trimmed = value.trim();
    return trimmed.length > 0 && trimmed !== generated[field as keyof typeof generated].trim() && !legacyGenerated.has(trimmed);
  });
}

function findCauserieValue(snapshot: Snapshot, label: string) {
  const normalizedLabel = label.toLowerCase();
  return snapshot.causerie.find((item) => item.label.toLowerCase().includes(normalizedLabel))?.value ?? "";
}

function cleanPlanLines(lines: string[]) {
  return lines.filter((line) => line.trim());
}

function padPlanLines(lines: string[]) {
  const cleaned = cleanPlanLines(lines);
  while (cleaned.length < 3) cleaned.push("");
  return cleaned;
}

function matchAction(snapshot: Snapshot) {
  const late = delayedPositions(snapshot);
  if (late > 0) {
    const risk = snapshot.coach.travelRisks[0];
    return {
      title: "Sécuriser les positions prioritaires",
      detail: risk
        ? `${late} position(s) hors délai dans le score Excel. Zone prioritaire : ${travelRiskTitle(risk.travelCode)} (${formatNumber(risk.delayedPositions)} position(s)).`
        : `${late} position(s) hors délai dans le score Excel.`,
    };
  }
  return {
    title: "Maintenir le rythme",
    detail: "Aucune position à sécuriser sur le dernier import. Conserver le délai cible au prochain contrôle.",
  };
}

function uniquePlayers(players: Player[]) {
  const map = new Map<string, Player>();
  for (const player of players) {
    if (!map.has(player.name)) map.set(player.name, player);
  }
  return Array.from(map.values());
}

function playerLockerMetric(player: Player, snapshot: Snapshot) {
  if (snapshot.highlights.bestScorer?.name === player.name) {
    return { label: "Attaque · CHG", value: formatNumber(player.byType.CHG), detail: "opérations" };
  }
  if (snapshot.highlights.bestPasser?.name === player.name) {
    return { label: "Milieu · ZONAGE", value: formatNumber(player.byType.ZONAGE), detail: "opérations" };
  }
  if (snapshot.highlights.defensiveWall?.name === player.name) {
    return { label: "Défense · Réception", value: formatNumber(player.byType.DECHG), detail: "opérations" };
  }
  if (snapshot.coach.polyvalents.some((item) => item.name === player.name)) {
    return { label: "Polyvalence", value: `${player.polyvalence}%`, detail: `${player.operationTypes} types d'activité` };
  }
  return { label: "Activité totale", value: formatNumber(player.operations), detail: "opérations" };
}

function coachDecisionActions(snapshot: Snapshot) {
  const late = delayedPositions(snapshot);
  const risk = snapshot.coach.travelRisks[0];
  const weakRole = snapshot.summary.roleDistribution.reduce((min, current) => (current.percent < min.percent ? current : min), snapshot.summary.roleDistribution[0]);
  return [
    {
      kicker: "Priorité terrain",
      title: late > 0 ? "Positions à sécuriser" : "Match maîtrisé",
      detail: late > 0 ? `${late} position(s) hors délai cible dans le score Excel filtré.` : "Aucun écart de délai détecté dans le dernier import.",
      next: late > 0 ? "Action : vérifier les positions concernées avant le prochain brief." : "Action : maintenir le contrôle au prochain import.",
      level: late > 0 ? "danger" : "safe",
    },
    {
      kicker: "Zone à surveiller",
      title: risk ? travelRiskTitle(risk.travelCode) : "Aucun voyage critique",
      detail: risk ? `${formatNumber(risk.delayedPositions)} position(s) à revoir sur cette zone.` : "Pas de concentration de retard détectée.",
      next: risk ? travelRiskAction(risk.travelCode) : "Action : conserver le suivi standard.",
      level: risk ? "watch" : "safe",
    },
    {
      kicker: "Équilibre d'équipe",
      title: `${displayRole(weakRole.role)} à ${Math.round(weakRole.percent)}%`,
      detail: "Répartition calculée à partir des postes Excel des joueurs retenus.",
      next: "Action : contrôler si cette répartition correspond au besoin du quai.",
      level: "watch",
    },
  ];
}

function travelRiskTitle(travelCode: string) {
  return travelCode === "Non renseigné" ? "Code voyage manquant" : `Voyage ${travelCode}`;
}

function travelRiskAction(travelCode: string) {
  return travelCode === "Non renseigné"
    ? "Action : compléter le code voyage dans le fichier source avant la prochaine revue."
    : `Action : prioriser le voyage ${travelCode} dans la revue terrain.`;
}

function playerProfile(player: Player) {
  const entries = [
    { label: "CHG", value: player.byType.CHG, role: "attaque" },
    { label: "ZONAGE", value: player.byType.ZONAGE, role: "milieu" },
    { label: "Réception", value: player.byType.DECHG, role: "réception" },
  ].sort((a, b) => b.value - a.value);
  const leader = entries[0];
  const title = player.operationTypes >= 2 ? `Profil ${displayRole(player.role).toLowerCase()} avec appui polyvalent` : `Spécialiste ${leader.label}`;
  const detail =
    player.operationTypes >= 2
      ? `${player.name} intervient sur ${player.operationTypes} activités. Point fort : ${leader.label} avec ${leader.value} opération(s).`
      : `${player.name} est surtout mobilisé en ${leader.role}. Lecture utile pour stabiliser ce poste.`;
  return {
    title,
    detail,
    evolution: "Évolution : historique non disponible dans ce fichier importé.",
  };
}

function playerTimeRange(player: Player) {
  if (!player.firstOperation || !player.lastOperation) return "Non dispo.";
  return `${formatTime(player.firstOperation)} - ${formatTime(player.lastOperation)}`;
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("fr-FR").format(value);
}

function formatPercent(value: number | null | undefined) {
  return Number.isFinite(value) ? `${formatNumber(value as number)}%` : "À renseigner";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Paris" }).format(new Date(value));
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }).format(new Date(value));
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }).format(new Date(value));
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function roleClass(role: string) {
  if (role === "Attaquant") return "attack";
  if (role === "Milieu") return "midfield";
  return "defense";
}

function displayRole(role: string) {
  return role;
}

function roleCode(role: string) {
  if (role === "Attaquant") return "CHG";
  if (role === "Milieu") return "ZONAGE";
  return "DECHG";
}

function operationLabel(code: string) {
  return code === "DECHG" ? "Réception" : code;
}
