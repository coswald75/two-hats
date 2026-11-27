// Draft for the pastor intake. It lives in localStorage on this browser.
// File inputs keep a name and a size only. The bytes are not stored and nothing is uploaded.

import type { CrmMatchBatch, CrmPerson } from "./crm";
import { emptyMapping, type ColumnMapping } from "./spreadsheet";

export const STORAGE_KEY = "two-hats.onboarding";

export const ONBOARDING_STEPS = [
  { id: "church", path: "/onboarding", label: "Church", title: "About your church" },
  { id: "team", path: "/onboarding/team", label: "Team", title: "Your team" },
  { id: "matches", path: "/onboarding/matches", label: "Matches", title: "Check the matches" },
  { id: "elders", path: "/onboarding/elders", label: "Elders", title: "How each man uses tools" },
  { id: "season", path: "/onboarding/season", label: "Season", title: "Are there any major decisions currently facing your team?" },
  { id: "review", path: "/onboarding/review", label: "Review", title: "Review and finish" },
] as const;

/** What may be in front of the team. Notes are optional and stay on this browser. */
export const SEASON_ITEMS = [
  { id: "capital", label: "A capital campaign or building project" },
  { id: "discipline", label: "A church discipline matter on the horizon" },
  { id: "elder", label: "Adding a new elder (or deacon)" },
  { id: "tension", label: "Tension on the team that needs relational care" },
  { id: "theology", label: "A theological issue your men need help growing in" },
  { id: "succession", label: "A pastoral transition or succession" },
  { id: "budget", label: "Budget or financial strain" },
  { id: "plant", label: "A church plant, merger, or partnership" },
  { id: "worship", label: "Changes to worship services or ministry structure" },
  { id: "loss", label: "A season of loss, illness, or burnout on the team" },
] as const;

export type SeasonId = (typeof SEASON_ITEMS)[number]["id"];

export interface SeasonDraft {
  checked: SeasonId[];
  notes: Partial<Record<SeasonId, string>>;
  other: string;
}

export type StepId = (typeof ONBOARDING_STEPS)[number]["id"];

export const SIZE_RANGES = [
  { value: "under-50", label: "Under 50" },
  { value: "50-150", label: "50 to 150" },
  { value: "150-400", label: "150 to 400" },
  { value: "400-800", label: "400 to 800" },
  { value: "over-800", label: "More than 800" },
] as const;

export type SizeRange = (typeof SIZE_RANGES)[number]["value"];

export interface FileStub {
  name: string;
  size: number;
  type: string;
}

export interface ChurchIntake {
  name: string;
  website: string;
  handbook: FileStub[];
  extraFiles: FileStub[];
  extraLinks: string[];
  faithMode: "paste" | "upload" | "link";
  faithFile: FileStub | null;
  faithText: string;
  faithUrl: string;
  network: string;
  serviceTimes: string;
  sizeRange: SizeRange | "";
}

export interface TeamMemberDraft {
  id: string;
  name: string;
}

/** A fact from the database: confirm the shown value, pick another record, or set it aside. */
export interface FactChoice {
  sourceId: string | null;
  confirmed: boolean;
  declined: boolean;
}

export interface ManReview {
  localId: string;
  query: string;
  guySourceId: string | null;
  guyConfirmed: boolean;
  guyDeclined: boolean;
  birthday: FactChoice;
  anniversary: FactChoice;
  wife: FactChoice;
  kids: FactChoice;
}

export interface ElderAnswers {
  localId: string;
  /** 1 is not comfortable. 5 is very comfortable. Null until they choose. */
  tech: number | null;
  app: "" | "yes" | "maybe" | "assume-not";
  podcasts: "" | "yes" | "no" | "unsure";
  contact: "" | "text" | "email" | "phone";
}

export type AssumeNot = "unanswered" | "no" | "yes";

export type DatabaseKind = "sample" | "planning-center" | "pco-csv" | "spreadsheet" | "other-csv";

/** Which church list the team lookup should use. Parsed people stay on this browser. */
export interface DatabaseConnection {
  kind: DatabaseKind;
  status: "idle" | "coming-soon" | "connected" | "needs-mapping";
  fileName: string;
  sheetUrl: string;
  headers: string[];
  rows: string[][];
  mapping: ColumnMapping;
  directory: CrmPerson[];
  label: string;
}

export interface OnboardingDraft {
  version: 1;
  updatedAt: string;
  /** Furthest step they have opened by moving forward. Used to resume. */
  furthest: StepId;
  finishedAt: string | null;
  church: ChurchIntake;
  database: DatabaseConnection;
  team: TeamMemberDraft[];
  /** Normalized names from the last lookup. Null until the first pull. */
  pulledKey: string | null;
  crm: CrmMatchBatch | null;
  reviews: ManReview[];
  assumeNot: AssumeNot;
  assumeNotIds: string[];
  elders: ElderAnswers[];
  season: SeasonDraft;
}

export function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

export function isOnboardingPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  return path === "/onboarding" || path.startsWith("/onboarding/");
}

export function isKnownOnboardingPath(pathname: string): boolean {
  return ONBOARDING_STEPS.some((step) => step.path === normalizePath(pathname));
}

export function stepFromPath(pathname: string): StepId {
  const path = normalizePath(pathname);
  return ONBOARDING_STEPS.find((step) => step.path === path)?.id ?? "church";
}

export function stepIndex(id: StepId): number {
  return ONBOARDING_STEPS.findIndex((step) => step.id === id);
}

export function onboardingTitle(pathname: string): string {
  return ONBOARDING_STEPS.find((step) => step.id === stepFromPath(pathname))?.title ?? "Onboarding";
}

function blankChurch(): ChurchIntake {
  return {
    name: "",
    website: "",
    handbook: [],
    extraFiles: [],
    extraLinks: [""],
    faithMode: "paste",
    faithFile: null,
    faithText: "",
    faithUrl: "",
    network: "",
    serviceTimes: "",
    sizeRange: "",
  };
}

export function emptyDraft(): OnboardingDraft {
  return {
    version: 1,
    updatedAt: "",
    furthest: "church",
    finishedAt: null,
    church: blankChurch(),
    database: emptyDatabase(),
    team: [
      { id: "man-1", name: "" },
      { id: "man-2", name: "" },
      { id: "man-3", name: "" },
    ],
    pulledKey: null,
    crm: null,
    reviews: [],
    assumeNot: "unanswered",
    assumeNotIds: [],
    elders: [],
    season: emptySeason(),
  };
}

export function emptySeason(): SeasonDraft {
  return { checked: [], notes: {}, other: "" };
}

export function namedTeam(team: TeamMemberDraft[]): TeamMemberDraft[] {
  return team.filter((man) => man.name.trim());
}

export function teamKey(team: TeamMemberDraft[]): string {
  return namedTeam(team).map((man) => man.name.trim().toLowerCase().replace(/\s+/g, " ")).join("\n");
}

export function openFact(sourceId: string | null): FactChoice {
  return { sourceId, confirmed: false, declined: false };
}

export function factResolved(choice: FactChoice): boolean {
  return choice.confirmed || choice.declined;
}

export function reviewResolved(review: ManReview): boolean {
  if (review.guyDeclined) return true;
  if (!review.guyConfirmed || !review.guySourceId) return false;
  return [review.birthday, review.anniversary, review.wife, review.kids].every(factResolved);
}

export function freshReview(localId: string, query: string, record: CrmPerson | null): ManReview {
  const sourceId = record?.id ?? null;
  return {
    localId,
    query,
    guySourceId: sourceId,
    guyConfirmed: false,
    guyDeclined: false,
    birthday: openFact(sourceId),
    anniversary: openFact(sourceId),
    wife: openFact(sourceId),
    kids: openFact(sourceId),
  };
}

export function selectGuy(review: ManReview, personId: string): ManReview {
  return {
    ...review,
    guySourceId: personId,
    guyConfirmed: false,
    guyDeclined: false,
    birthday: openFact(personId),
    anniversary: openFact(personId),
    wife: openFact(personId),
    kids: openFact(personId),
  };
}

export function declineGuy(review: ManReview): ManReview {
  const aside: FactChoice = { sourceId: null, confirmed: false, declined: true };
  return {
    ...review,
    guySourceId: null,
    guyConfirmed: false,
    guyDeclined: true,
    birthday: aside,
    anniversary: aside,
    wife: aside,
    kids: aside,
  };
}

export function blankElder(localId: string): ElderAnswers {
  return { localId, tech: null, app: "", podcasts: "", contact: "" };
}

export function elderFor(draft: OnboardingDraft, localId: string): ElderAnswers {
  return draft.elders.find((elder) => elder.localId === localId) ?? blankElder(localId);
}

export function eldersReady(draft: OnboardingDraft): boolean {
  const men = namedTeam(draft.team);
  if (men.length === 0 || draft.assumeNot === "unanswered") return false;
  if (draft.assumeNot === "yes" && !draft.assumeNotIds.some((id) => men.some((man) => man.id === id))) return false;
  return men.every((man) => {
    const elder = draft.elders.find((row) => row.localId === man.id);
    return !!elder && elder.tech !== null && elder.app !== "" && elder.podcasts !== "" && elder.contact !== "";
  });
}

export function matchesReady(draft: OnboardingDraft): boolean {
  const men = namedTeam(draft.team);
  if (men.length === 0 || !draft.crm || draft.pulledKey !== teamKey(draft.team)) return false;
  return men.every((man) => {
    const review = draft.reviews.find((row) => row.localId === man.id);
    return !!review && reviewResolved(review);
  });
}

export function hasProgress(draft: OnboardingDraft): boolean {
  return Boolean(draft.church.name.trim() || namedTeam(draft.team).length || draft.finishedAt);
}

export function sizeLabel(value: SizeRange | ""): string {
  return SIZE_RANGES.find((range) => range.value === value)?.label ?? "Not given";
}

export function emptyDatabase(): DatabaseConnection {
  return { kind: "sample", status: "idle", fileName: "", sheetUrl: "", headers: [], rows: [], mapping: emptyMapping(), directory: [], label: "Made-up sample church list" };
}

export function databaseLabel(kind: DatabaseKind): string {
  if (kind === "planning-center") return "Planning Center";
  if (kind === "pco-csv") return "Planning Center export";
  if (kind === "spreadsheet") return "Church spreadsheet";
  if (kind === "other-csv") return "Uploaded church list";
  return "Made-up sample church list";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

function isPerson(value: unknown): boolean {
  return isRecord(value) && typeof value.id === "string" && typeof value.firstName === "string" && typeof value.lastName === "string" && Array.isArray(value.kids);
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value as string[] : [];
}

function asRows(value: unknown): string[][] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => Array.isArray(row) && row.every((cell) => typeof cell === "string") ? [row as string[]] : []);
}

function asMapping(value: unknown): ColumnMapping {
  const blank = emptyMapping();
  if (!isRecord(value)) return blank;
  const mapping = { ...blank };
  for (const key of Object.keys(blank) as (keyof ColumnMapping)[]) {
    if (typeof value[key] === "string") mapping[key] = value[key];
  }
  return mapping;
}

function asDirectory(value: unknown): CrmPerson[] {
  if (!Array.isArray(value) || !value.every(isPerson)) return [];
  return value as CrmPerson[];
}

function asDatabase(value: unknown): DatabaseConnection {
  const blank = emptyDatabase();
  if (!isRecord(value)) return blank;
  const kinds: DatabaseKind[] = ["sample", "planning-center", "pco-csv", "spreadsheet", "other-csv"];
  const kind = kinds.includes(value.kind as DatabaseKind) ? value.kind as DatabaseKind : "sample";
  const statuses = ["idle", "coming-soon", "connected", "needs-mapping"] as const;
  const status = statuses.includes(value.status as (typeof statuses)[number]) ? value.status as DatabaseConnection["status"] : "idle";
  return {
    kind,
    status,
    fileName: typeof value.fileName === "string" ? value.fileName : "",
    sheetUrl: typeof value.sheetUrl === "string" ? value.sheetUrl : "",
    headers: asStringList(value.headers),
    rows: asRows(value.rows),
    mapping: asMapping(value.mapping),
    directory: asDirectory(value.directory),
    label: typeof value.label === "string" && value.label ? value.label : databaseLabel(kind),
  };
}

function asCrm(value: unknown): CrmMatchBatch | null {
  if (!isRecord(value) || typeof value.label !== "string" || typeof value.source !== "string") return null;
  if (!Array.isArray(value.directory) || !value.directory.every(isPerson)) return null;
  if (!Array.isArray(value.matches)) return null;
  return value as unknown as CrmMatchBatch;
}

function asFile(value: unknown): FileStub | null {
  if (!isRecord(value) || typeof value.name !== "string") return null;
  return { name: value.name, size: typeof value.size === "number" ? value.size : 0, type: typeof value.type === "string" ? value.type : "" };
}

function asFiles(value: unknown): FileStub[] {
  return Array.isArray(value) ? value.flatMap((item) => { const file = asFile(item); return file ? [file] : []; }) : [];
}

function asFact(value: unknown, fallback: string | null): FactChoice {
  if (!isRecord(value)) return openFact(fallback);
  const sourceId = typeof value.sourceId === "string" ? value.sourceId : null;
  return {
    sourceId: value.declined === true ? null : sourceId,
    confirmed: value.confirmed === true && value.declined !== true,
    declined: value.declined === true,
  };
}

function asReview(value: unknown): ManReview | null {
  if (!isRecord(value) || typeof value.localId !== "string" || typeof value.query !== "string") return null;
  const guySourceId = typeof value.guySourceId === "string" ? value.guySourceId : null;
  return {
    localId: value.localId,
    query: value.query,
    guySourceId: value.guyDeclined === true ? null : guySourceId,
    guyConfirmed: value.guyConfirmed === true && value.guyDeclined !== true,
    guyDeclined: value.guyDeclined === true,
    birthday: asFact(value.birthday, guySourceId),
    anniversary: asFact(value.anniversary, guySourceId),
    wife: asFact(value.wife, guySourceId),
    kids: asFact(value.kids, guySourceId),
  };
}

function asSeason(value: unknown): SeasonDraft {
  const blank = emptySeason();
  if (!isRecord(value)) return blank;
  const ids = new Set<string>(SEASON_ITEMS.map((item) => item.id));
  const checked = Array.isArray(value.checked)
    ? value.checked.filter((id): id is SeasonId => typeof id === "string" && ids.has(id))
    : [];
  const notes: SeasonDraft["notes"] = {};
  if (isRecord(value.notes)) {
    for (const item of SEASON_ITEMS) {
      const note = value.notes[item.id];
      if (typeof note === "string" && note) notes[item.id] = note.slice(0, 280);
    }
  }
  return { checked, notes, other: typeof value.other === "string" ? value.other.slice(0, 1000) : "" };
}

function asStep(value: unknown): StepId {
  return ONBOARDING_STEPS.some((step) => step.id === value) ? value as StepId : "church";
}

/** Restore a draft, or start clean when the saved value is missing or unreadable. */
export function parseDraft(raw: string | null): OnboardingDraft {
  if (!raw) return emptyDraft();
  try {
    const value = JSON.parse(raw) as unknown;
    if (!isRecord(value) || value.version !== 1 || !isRecord(value.church)) return emptyDraft();
    const base = emptyDraft();
    const church = value.church;
    const size = SIZE_RANGES.some((range) => range.value === church.sizeRange) ? church.sizeRange as SizeRange : "";
    const team = Array.isArray(value.team)
      ? value.team.flatMap((item) => isRecord(item) && typeof item.id === "string" && typeof item.name === "string" ? [{ id: item.id, name: item.name }] : [])
      : base.team;
    return {
      version: 1,
      updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "",
      furthest: asStep(value.furthest),
      finishedAt: typeof value.finishedAt === "string" ? value.finishedAt : null,
      church: {
        name: typeof church.name === "string" ? church.name : "",
        website: typeof church.website === "string" ? church.website : "",
        handbook: asFiles(church.handbook),
        extraFiles: asFiles(church.extraFiles),
        extraLinks: Array.isArray(church.extraLinks) && church.extraLinks.every((link) => typeof link === "string") ? church.extraLinks as string[] : [""],
        faithMode: church.faithMode === "upload" ? "upload" : church.faithMode === "link" ? "link" : "paste",
        faithFile: asFile(church.faithFile),
        faithText: typeof church.faithText === "string" ? church.faithText : "",
        faithUrl: typeof church.faithUrl === "string" ? church.faithUrl : "",
        network: typeof church.network === "string" ? church.network : "",
        serviceTimes: typeof church.serviceTimes === "string" ? church.serviceTimes : "",
        sizeRange: size,
      },
      database: asDatabase(value.database),
      team: team.length ? team : base.team,
      pulledKey: typeof value.pulledKey === "string" ? value.pulledKey : null,
      crm: asCrm(value.crm),
      reviews: Array.isArray(value.reviews) ? value.reviews.flatMap((item) => { const review = asReview(item); return review ? [review] : []; }) : [],
      assumeNot: value.assumeNot === "yes" || value.assumeNot === "no" ? value.assumeNot : "unanswered",
      assumeNotIds: Array.isArray(value.assumeNotIds) ? value.assumeNotIds.filter((id) => typeof id === "string") as string[] : [],
      elders: Array.isArray(value.elders) ? value.elders.flatMap((item) => {
        if (!isRecord(item) || typeof item.localId !== "string") return [];
        const tech = typeof item.tech === "number" && item.tech >= 1 && item.tech <= 5 ? item.tech : null;
        const app = item.app === "yes" || item.app === "maybe" || item.app === "assume-not" ? item.app : "";
        const podcasts = item.podcasts === "yes" || item.podcasts === "no" || item.podcasts === "unsure" ? item.podcasts : "";
        const contact = item.contact === "text" || item.contact === "email" || item.contact === "phone" ? item.contact : "";
        return [{ localId: item.localId, tech, app, podcasts, contact }];
      }) : [],
      season: asSeason(value.season),
    };
  } catch {
    return emptyDraft();
  }
}

export function loadDraft(): OnboardingDraft {
  try {
    return parseDraft(localStorage.getItem(STORAGE_KEY));
  } catch {
    return emptyDraft();
  }
}

export function saveDraft(draft: OnboardingDraft) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // The intake still works for this visit if the browser refuses the write.
  }
}

export function clearStoredDraft() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore. The in-memory draft is cleared by the caller either way.
  }
}
