export interface CallerRecord {
  known: boolean;
  personId: string | null;
  churchId: string | null;
  churchName: string;
  name: string;
  firstName: string;
  email: string | null;
  pinHash: string | null;
  upcoming: string | null;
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
}

export interface TeachingHit {
  kind: "sermon" | "book" | "sample";
  title: string;
  author: string | null;
  date: string | null;
  excerpt: string;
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
  searchTeaching(query: string): Promise<TeachingHit[]>;
  recordCall(record: CallRecordInput): Promise<void>;
}

export type ToolName = "search_teaching" | "lookup_person" | "meeting_prep" | "team_prayer_needs" | "driver_plan" | "send_summary";

export type ToolAccess = "public" | "member" | "pin";

export const TOOL_ACCESS: Record<ToolName, ToolAccess> = {
  search_teaching: "public",
  lookup_person: "pin",
  meeting_prep: "pin",
  team_prayer_needs: "pin",
  driver_plan: "member",
  send_summary: "pin",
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
  };
}
