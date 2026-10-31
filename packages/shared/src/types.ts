// The data layer's contract, shared by the tools, the web board's API and the board UI. SupabaseStore implements it when
// the Supabase secrets are set; MockChurchStore is the fallback when they aren't.

export const ITEM_TYPES = ["assignment", "todo", "devotional", "podcast", "announcement"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export type ItemStatus = "draft" | "published" | "archived" | "discarded";

export type Audience = { all_members: true } | { team_ids: string[] } | { person_ids: string[] };

export interface NewItem {
  type: ItemType;
  title: string;
  body?: string;
  scripture_ref?: string;
  media_url?: string;
  due_at?: string;
  audience?: Audience;
  source_note?: string;
}

/** Null clears a field. */
export interface DraftEdits {
  title?: string;
  body?: string | null;
  scripture_ref?: string | null;
  due_at?: string | null;
}

export interface PersonProgress {
  person_id: string;
  name: string;
  initials: string;
  seen: boolean;
  done: boolean;
  replied: boolean;
  played: boolean;
}

export interface ItemView {
  id: string;
  type: ItemType;
  title: string;
  body: string | null;
  scripture_ref: string | null;
  media_url: string | null;
  due_at: string | null;
  status: ItemStatus;
  ai_generated: boolean;
  source_note: string | null;
  created_at: string;
  approved_at: string | null;
  approved_by: string | null;
  /** Null until someone chooses who gets it; a draft with no audience can't be approved. */
  audience: Audience | null;
  audience_label: string | null;
  recipient_count: number;
  progress: PersonProgress[];
}

export interface ToolAccess {
  tool: string;
  at: string;
}

export interface TeamMemberView {
  person_id: string;
  name: string;
  initials: string;
  teams: string[];
  last_active: string | null;
  /** Most recent first. Sample data only for now: there's no table behind it yet. */
  tools_accessed: ToolAccess[];
  open_items: number;
  done_this_week: number;
  /** A gentle prompt such as "quiet 9 days": a suggestion, not a judgment. */
  signal: string | null;
}

export interface TeamView {
  id: string;
  name: string;
  member_count: number;
}

export const PATHWAY_STAGES = ["Inquiry", "Study", "Bible exam", "Candidate", "Ordained"] as const;
export type PathwayStage = (typeof PATHWAY_STAGES)[number];

/** One man's ordination progress. Sample data only for now: there's no table behind it yet. */
export interface PathwayRecord {
  person_id: string;
  stage: PathwayStage;
  /** Percent. Null until he has sat the exam. */
  bible_exam_score: number | null;
  next_assignment: string | null;
}

export interface PathwayView extends PathwayRecord {
  name: string;
  initials: string;
}

export interface BoardData {
  church: { name: string; timezone: string };
  week_of: string;
  stats: { items: number; done: number; assigned: number; drafts: number };
  this_week: ItemView[];
  team: TeamMemberView[];
  drafts: ItemView[];
  teams: TeamView[];
  /** Episodes, drafts included, newest first. */
  podcasts: ItemView[];
  pathway: PathwayView[];
}

/** What every tool with a card returns as structuredContent. The UI renders on `view`. */
export type CardPayload =
  | ({ view: "summary" | "full" } & BoardData)
  | { view: "draft"; item: ItemView; timezone: string }
  | { view: "drafts"; drafts: ItemView[]; total: number; timezone: string };

export interface Store {
  board(churchId: string, weekOf?: string): Promise<BoardData>;
  createItem(churchId: string, actor: string, input: NewItem): Promise<ItemView>;
  setAudience(churchId: string, itemId: string, audience: Audience): Promise<ItemView>;
  /** Saves changes to a draft. It stays a draft. */
  updateDraft(churchId: string, actor: string, itemId: string, edits: DraftEdits): Promise<ItemView>;
  listDrafts(churchId: string, filter: { type?: string; limit: number }): Promise<{ drafts: ItemView[]; total: number }>;
  approveDraft(churchId: string, actor: string, itemId: string, edits?: DraftEdits): Promise<ItemView>;
  discardDraft(churchId: string, actor: string, itemId: string): Promise<ItemView>;
  timezone(churchId: string): Promise<string>;
}
