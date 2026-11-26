import type { CallerLine } from "../../../packages/shared/src/bot-settings.ts";
export interface CallerRecord {
  known: boolean;
  /** The judge demo line: Demo Community Church, all made up. Never set for a real church's man. */
  demo?: boolean;
  /** The demo caller's own number, kept only to count daily demo caps. */
  phone?: string | null;
  personId: string | null;
  churchId: string | null;
  churchName: string;
  name: string;
  firstName: string;
  email: string | null;
  pinHash: string | null;
  upcoming: string | null;
  /** Set after the first-text welcome is sent. Null means it has not been sent yet. */
  smsWelcomeSentAt: string | null;
  /** This church's AA Bot settings with his own call and text switches. Missing means today's defaults. */
  line?: CallerLine;
}

export interface PersonBrief {
  name: string;
  /** Other people on file who also match the name asked for. When set, ask which one he means. */
  alsoMatches?: string[];
  role: string | null;
  teams: string[];
  family: string | null;
  birthday: string | null;
  anniversary: string | null;
  kids: string | null;
  lastContact: string | null;
  nextFollowUp: string | null;
  prayerNeed: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  homePhone?: string | null;
}

export interface TeachingHit {
  kind: "sermon" | "book" | "sample";
  title: string;
  author: string | null;
  date: string | null;
  excerpt: string;
}

export interface TeachingSearchOpts {
  /** How many unique hits to keep. Voice stays at the default of 3. Source reports ask for more. */
  limit?: number;
  /** Excerpt length in characters. Voice stays at the default of 160. */
  excerpt?: number;
}

export interface PrayerNeed {
  name: string;
  need: string;
}

export interface CallRecordInput {
  churchId: string | null;
  personId: string | null;
  phone: string | null;
  summary: string;
}

/** The pastoral reads. Swap the implementation without changing the tools. */
export interface PastoralData {
  configured(): boolean;
  findCaller(phone: string): Promise<CallerRecord | null>;
  /** Every people read is scoped to the caller's church. The agent key bypasses row-level security. */
  hasPeople(churchId: string | null): Promise<boolean>;
  lookupPerson(name: string, churchId: string | null): Promise<PersonBrief | null>;
  prayerNeeds(churchId: string | null): Promise<PrayerNeed[]>;
  searchTeaching(query: string, opts?: TeachingSearchOpts): Promise<TeachingHit[]>;
  recordCall(record: CallRecordInput): Promise<void>;
}

export type ToolName =
  | "search_teaching"
  | "church_info"
  | "church_schedule"
  | "recent_sermons"
  | "teaching_topic"
  | "pastor_availability"
  | "lookup_person"
  | "contact_info"
  | "meeting_prep"
  | "upcoming_dates"
  | "team_prayer_needs"
  | "driver_plan"
  | "email_report"
  | "send_summary"
  | "exam_question"
  | "save_exam_attempt";

export type ToolAccess = "public" | "member" | "pin";

export const TOOL_ACCESS: Record<ToolName, ToolAccess> = {
  search_teaching: "public",
  church_info: "public",
  church_schedule: "public",
  recent_sermons: "public",
  teaching_topic: "public",
  pastor_availability: "public",
  contact_info: "pin",
  upcoming_dates: "pin",
  lookup_person: "pin",
  meeting_prep: "pin",
  team_prayer_needs: "pin",
  driver_plan: "member",
  email_report: "member",
  send_summary: "pin",
  // His own study data only, keyed on his caller row. Voice only (see runTool).
  exam_question: "member",
  save_exam_attempt: "member",
};

export function isToolName(name: string): name is ToolName {
  return name in TOOL_ACCESS;
}

export interface TextPart {
  type: "text";
  text: string;
}

export interface ToolUsePart {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResultPart {
  type: "tool_result";
  tool_use_id: string;
  content: string;
}

export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "user"; content: ToolResultPart[] }
  | { role: "assistant"; content: string }
  | { role: "assistant"; content: Array<TextPart | ToolUsePart> };

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export function unknownCaller(): CallerRecord {
  return {
    known: false,
    personId: null,
    churchId: null,
    churchName: "Providence Community Church",
    name: "",
    firstName: "",
    email: null,
    pinHash: null,
    upcoming: null,
    smsWelcomeSentAt: null,
  };
}
