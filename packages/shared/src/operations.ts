// The tool logic: what each action does and what it says back. The MCP tools and the web board's API
// both call these, so a draft behaves the same wherever a leader acts on it. Who the caller is comes
// from the token or session (`Caller`), never from input.
import type { Audience, CardPayload, DraftEdits, ItemView, NewItem, Store } from "./types.ts";

export interface Caller {
  church_id: string;
  person_id: string;
}

export type Result = { text: string; card: CardPayload };

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function describeDraft(item: ItemView) {
  const count = item.recipient_count === 1 ? "1 person" : `${item.recipient_count} people`;
  const to = item.audience_label ? `for ${item.audience_label} (${count})` : "with no audience yet";
  return `Draft "${item.title}" ${to}, id ${item.id}. Nothing has been sent; the pastor approves it on the card.`;
}

export function operations(store: Store, caller: Caller) {
  const church = caller.church_id;
  const draftCard = async (item: ItemView): Promise<CardPayload> => ({ view: "draft", item, timezone: await store.timezone(church) });

  return {
    async showBoard({ view, week_of }: { view: "summary" | "full"; week_of?: string }): Promise<Result> {
      const board = await store.board(church, week_of);
      const { items, done, assigned, drafts } = board.stats;
      return {
        text: `${board.church.name}, week of ${board.week_of}: ${plural(items, "item")}, ${done}/${assigned} done, ${plural(drafts, "draft")} waiting.`,
        card: { view, ...board },
      };
    },

    async createItem(input: NewItem): Promise<Result> {
      const item = await store.createItem(church, caller.person_id, input);
      return { text: describeDraft(item), card: await draftCard(item) };
    },

    async setAudience({ item_id, audience }: { item_id: string; audience: Audience }): Promise<Result> {
      const item = await store.setAudience(church, item_id, audience);
      return { text: describeDraft(item), card: await draftCard(item) };
    },

    async editDraft({ item_id, edits }: { item_id: string; edits: DraftEdits }): Promise<Result> {
      const item = await store.updateDraft(church, caller.person_id, item_id, edits);
      return { text: describeDraft(item), card: await draftCard(item) };
    },

    async listDrafts(filter: { type?: string; limit: number }): Promise<Result> {
      const { drafts, total } = await store.listDrafts(church, filter);
      const lines = drafts.map((d) => `- ${d.title} (${d.type}, id ${d.id})`).join("\n");
      return {
        text: total ? `${plural(total, "draft")} waiting:\n${lines}` : "No drafts waiting.",
        card: { view: "drafts", drafts, total, timezone: await store.timezone(church) },
      };
    },

    // The only way anything is published.
    async approveDraft({ item_id, edits }: { item_id: string; edits?: DraftEdits }): Promise<Result> {
      const item = await store.approveDraft(church, caller.person_id, item_id, edits);
      return { text: `Published "${item.title}" to ${item.audience_label}.`, card: await draftCard(item) };
    },

    async discardDraft({ item_id }: { item_id: string }): Promise<Result> {
      const item = await store.discardDraft(church, caller.person_id, item_id);
      return { text: `Discarded "${item.title}".`, card: await draftCard(item) };
    },
  };
}
