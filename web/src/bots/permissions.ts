// Web Bot permissions: what the church website chat may see, and at what clearance.
// Modeled on ProvBot's access dashboard. Choices live in this browser only; nothing enforces them yet.

export const LEVELS = ["public", "members", "leaders", "elders"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABEL: Record<Level, string> = { public: "Public", members: "Members", leaders: "Leaders", elders: "Elders" };

export interface InventoryColumn {
  id: string;
  label: string;
  current: boolean;
  note?: string;
}

export interface InventoryItem {
  id: string;
  label: string;
  kind: string;
  resource?: string;
  rows?: number;
  rls?: boolean;
  current?: string;
  currentNote?: string;
  level?: string;
  columns?: string;
  sensitive?: InventoryColumn[];
}

export interface InventoryGroup {
  id: string;
  title: string;
  blurb: string;
  owner: string;
  warning?: boolean;
  items: InventoryItem[];
}

export interface Inventory {
  generatedAt: string;
  timezone: string;
  projectId: string;
  projectName: string;
  church: string;
  chatFunction: { name: string; version: number };
  counts: Record<string, number>;
  advisories: string[];
  groups: InventoryGroup[];
}

export interface Access {
  enabled: boolean;
  level: Level;
}

export interface PermissionState {
  version: 1;
  updatedAt: string | null;
  resources: Record<string, Access>;
}

export const STORAGE_KEY = "two-hats-webbot-permissions-sample-v1";

const asLevel = (value: string | undefined, fallback: Level): Level => (LEVELS as readonly string[]).includes(value ?? "") ? (value as Level) : fallback;

/** Starts where the live chat is today, per the inventory snapshot. */
export function defaults(inv: Inventory): PermissionState {
  const resources: Record<string, Access> = {};
  for (const group of inv.groups) {
    for (const item of group.items) {
      resources[item.id] = { enabled: Boolean(item.current && item.current !== "none"), level: asLevel(item.level, "public") };
      for (const col of item.sensitive ?? []) resources[col.id] = { enabled: col.current, level: asLevel(item.level, "leaders") };
    }
  }
  return { version: 1, updatedAt: null, resources };
}

/** Saved choices over the defaults. Unknown ids and bad values are dropped. */
export function restore(inv: Inventory, raw: string | null): PermissionState {
  const base = defaults(inv);
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<PermissionState>;
    for (const [id, value] of Object.entries(parsed.resources ?? {})) {
      const known = base.resources[id];
      if (!known || !value || typeof value !== "object") continue;
      base.resources[id] = { enabled: Boolean(value.enabled), level: asLevel(value.level, known.level) };
    }
    base.updatedAt = typeof parsed.updatedAt === "string" ? parsed.updatedAt : null;
  } catch {
    // A broken save falls back to today's access.
  }
  return base;
}

export function matches(group: InventoryGroup, item: InventoryItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [group.title, group.owner, item.label, item.resource, item.columns, item.currentNote, item.kind, ...(item.sensitive ?? []).map((c) => c.label)]
    .join(" ")
    .toLowerCase()
    .includes(q);
}

export function currentLabel(current: string | undefined): string {
  if (current === "read") return "Reads today";
  if (current === "write") return "Writes today";
  if (current === "readwrite") return "Reads and writes today";
  return "Not used today";
}
