// The input rules every surface applies before it reaches the data layer. Nothing here has a church
// field, and unknown keys are dropped, so church_id can only ever come from the token or session.
import { z } from "zod";
import { FOCUS_AREA_KEYS } from "./elder-prayer.ts";
import { MAN_TOOLS } from "./man.ts";
import { MAX_TURNAROUND_HOURS } from "./planner.ts";
import { LIBRARY_ROWS } from "./segment-library.ts";
import { ITEM_TYPES } from "./types.ts";

export const audienceSchema = z.union([
  z.object({ all_members: z.literal(true) }).strict(),
  z.object({ team_ids: z.array(z.string()).min(1) }).strict(),
  z.object({ person_ids: z.array(z.string()).min(1) }).strict(),
]);

export const dueAtSchema = z.iso.datetime({ offset: true });

export const titleSchema = z.string().min(1).max(120);
export const bodySchema = z.string().max(8000);
export const scriptureSchema = z.string().max(200);

/** The fields a draft can carry when it's created, as a raw shape for MCP tool registration. */
export const newItemShape = {
  type: z.enum(ITEM_TYPES),
  title: titleSchema,
  body: bodySchema.optional(),
  scripture_ref: scriptureSchema.optional(),
  media_url: z.url().optional(),
  due_at: dueAtSchema.optional(),
  audience: audienceSchema.optional(),
  source_note: z.string().max(500).optional().describe('Where this came from, e.g. "Drafted from the Notion page Sunday notes".'),
};

/** Edits made while approving. They can change a field, but not clear one. */
export const approvalEditsSchema = z.object({
  title: titleSchema.optional(),
  body: bodySchema.optional(),
  scripture_ref: scriptureSchema.optional(),
  due_at: dueAtSchema.optional(),
});

const plannerNote = z.string().trim().min(1).max(2000);
const kickoffAnswer = z.string().trim().max(2000);
const householdDetail = z.object({ area: z.enum(FOCUS_AREA_KEYS), detail: z.string().trim().max(500) });

/** What a leader can do to the podcast planner's sample plan. */
export const plannerActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set_auto"), episode_id: z.string().max(64), on: z.boolean() }),
  z.object({ action: z.literal("set_auto_all"), on: z.boolean() }),
  z.object({ action: z.literal("set_turnaround"), hours: z.number().min(0).max(MAX_TURNAROUND_HOURS) }),
  z.object({ action: z.literal("publish"), episode_id: z.string().max(64) }),
  z.object({ action: z.literal("request_change"), episode_id: z.string().max(64), note: plannerNote }),
  z.object({ action: z.literal("fresh_week"), note: plannerNote }),
  z.object({ action: z.literal("kickoff"), priorities: kickoffAnswer, issues: kickoffAnswer, household: z.array(householdDetail.extend({ episode_id: z.string().max(64), detail: z.string().trim().min(1).max(500) })).max(8).optional() }),
  z.object({ action: z.literal("skip_kickoff") }),
  z.object({ action: z.literal("set_segment"), episode_id: z.string().max(64), kind: z.enum(LIBRARY_ROWS), library_id: z.string().max(64).nullable() }),
  z.object({ action: z.literal("edit_segment"), episode_id: z.string().max(64), kind: z.enum(LIBRARY_ROWS), title: z.string().trim().min(1).max(200), script: z.string().trim().min(1).max(8000) }),
  z.object({
    action: z.literal("edit_household"),
    episode_id: z.string().max(64),
    wife: z.string().trim().max(100).optional(),
    children: z.array(z.object({ name: z.string().trim().min(1).max(100), born: z.iso.date() })).max(12).optional(),
    details: z.array(householdDetail).max(8).optional(),
  }),
]);

export const manSignInSchema = z.object({ email: z.string().max(320), passcode: z.string().max(500) });
export const manToolSchema = z.object({ tool: z.enum(MAN_TOOLS) });

/** A man's monthly check-in on his own household. The person comes from his session, never from here. */
export const manHouseholdSchema = z.object({
  wife: z.string().trim().max(100).optional(),
  children: z.array(z.object({ name: z.string().trim().min(1).max(100), born: z.iso.date() })).max(12).optional(),
  details: z.array(householdDetail).max(FOCUS_AREA_KEYS.length).optional(),
});

/** Edits saved on a draft from a form, where an emptied field means clear it. */
export const draftEditsSchema = z.object({
  title: titleSchema.optional(),
  body: bodySchema.nullable().optional(),
  scripture_ref: scriptureSchema.nullable().optional(),
  due_at: dueAtSchema.nullable().optional(),
});
