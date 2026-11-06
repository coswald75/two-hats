// Planning Center OAuth (authorization code + PKCE) and the People API.
//
// The intake uses this through PlanningCenterConnector, which implements CrmConnector.
// There is no client id on the board until PCO_CLIENT_ID is set. Until then the
// church step stays on sample data and does not send anyone to Planning Center.
//
// Token URL: https://api.planningcenteronline.com/oauth/token
// A refresh token is requested with the authorization code and used when the access token expires.

import { fullName, matchNames, type CrmConnector, type CrmMatchBatch, type CrmPerson, type CrmRelative } from "./crm";

export const PCO_AUTHORIZE_URL = "https://api.planningcenteronline.com/oauth/authorize";
export const PCO_TOKEN_URL = "https://api.planningcenteronline.com/oauth/token";
export const PCO_PEOPLE_URL = "https://api.planningcenteronline.com/people/v2";

export interface PcoTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface PcoPending {
  state: string;
  verifier: string;
}

const SESSION_KEY = "two-hats.pco.session";
const PENDING_KEY = "two-hats.pco.pending";

export function planningCenterAuthorizeUrl(input: { clientId: string; redirectUri: string; state: string; codeChallenge: string }): string {
  const url = new URL(PCO_AUTHORIZE_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "people");
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", input.state);
  return url.toString();
}

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomUrlToken(bytes = 32): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return base64url(buffer);
}

export async function codeChallengeS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export function savePcoPending(pending: PcoPending) {
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
}

export function readPcoPending(): PcoPending | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null") as PcoPending | null;
    if (!value || typeof value.state !== "string" || typeof value.verifier !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

export function savePcoSession(tokens: PcoTokens) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(tokens));
}

export function readPcoSession(): PcoTokens | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null") as PcoTokens | null;
    if (!value || typeof value.accessToken !== "string" || typeof value.refreshToken !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

export function clearPcoSession() {
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(PENDING_KEY);
}

/** The redirect the board sends Planning Center back to. */
export function planningCenterRedirectUri(): string {
  return `${window.location.origin}/onboarding`;
}

export async function beginPlanningCenterSignIn(clientId: string): Promise<string> {
  const verifier = randomUrlToken();
  const state = randomUrlToken(16);
  savePcoPending({ state, verifier });
  return planningCenterAuthorizeUrl({
    clientId,
    redirectUri: planningCenterRedirectUri(),
    state,
    codeChallenge: await codeChallengeS256(verifier),
  });
}

interface JsonApiResource {
  type?: string;
  id?: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: { type?: string; id?: string } | { type?: string; id?: string }[] }>;
}

function textAttr(resource: JsonApiResource, key: string): string {
  const value = resource.attributes?.[key];
  return typeof value === "string" ? value : "";
}

function boolAttr(resource: JsonApiResource, key: string): boolean {
  return resource.attributes?.[key] === true;
}

function relatedIds(resource: JsonApiResource, name: string): string[] {
  const data = resource.relationships?.[name]?.data;
  if (!data) return [];
  const list = Array.isArray(data) ? data : [data];
  return list.flatMap((item) => (item.id ? [item.id] : []));
}

function personName(resource: JsonApiResource): { firstName: string; lastName: string } {
  const firstName = textAttr(resource, "first_name") || textAttr(resource, "given_name");
  const lastName = textAttr(resource, "last_name");
  if (firstName || lastName) return { firstName, lastName };
  const parts = textAttr(resource, "name").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts.slice(0, -1).join(" ") || parts[0] || "", lastName: parts.length > 1 ? parts[parts.length - 1]! : "" };
}

/**
 * Build household records from a People API payload.
 * `membersByHousehold` is each household id and the people in it, when the caller loaded them.
 */
export function peopleFromPlanningCenter(payload: unknown, membersByHousehold: Record<string, unknown> = {}): CrmPerson[] {
  if (!payload || typeof payload !== "object") return [];
  const body = payload as { data?: JsonApiResource[] | JsonApiResource };
  const data = Array.isArray(body.data) ? body.data : body.data ? [body.data] : [];
  const people = data.filter((item) => (item.type ?? "").toLowerCase() === "person" && item.id);
  return people.map((resource) => {
    const id = `pco-${resource.id}`;
    const name = personName(resource);
    const householdId = relatedIds(resource, "households")[0] ?? "";
    const members = householdMembers(membersByHousehold[householdId], resource.id);
    const others = members.filter((member) => member.id !== resource.id);
    const spouse = others.find((member) => !boolAttr(member, "child"));
    const kids = others.filter((member) => boolAttr(member, "child"));
    const spouseName = spouse ? personName(spouse) : null;
    const wife: CrmRelative | null = spouseName && (spouseName.firstName || spouseName.lastName)
      ? { id: `pco-${spouse!.id}`, firstName: spouseName.firstName, lastName: spouseName.lastName }
      : null;
    return {
      id,
      firstName: name.firstName,
      lastName: name.lastName,
      birthday: isoOrNull(textAttr(resource, "birthdate")),
      anniversary: isoOrNull(textAttr(resource, "anniversary")),
      wife,
      kids: kids.map((kid) => {
        const kidName = personName(kid);
        return { id: `pco-${kid.id}`, firstName: kidName.firstName, lastName: kidName.lastName };
      }),
    };
  }).filter((person) => person.firstName || person.lastName);
}

function householdMembers(payload: unknown, selfId: string | undefined): JsonApiResource[] {
  if (!payload || typeof payload !== "object") return [];
  const data = (payload as { data?: JsonApiResource[] }).data;
  const list = Array.isArray(data) ? data : [];
  return list.filter((item) => item.id && item.id !== selfId);
}

function isoOrNull(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export interface PlanningCenterClient {
  /** Search Planning Center and return the people the pastor may confirm. Refreshes the access token when it is due. */
  listPeople(tokens: PcoTokens, names: string[]): Promise<{ tokens: PcoTokens; people: CrmPerson[] }>;
}

/**
 * CrmConnector for a signed-in Planning Center session.
 * Household facts come back from Planning Center. The intake does not ask the pastor to type them.
 */
export class PlanningCenterConnector implements CrmConnector {
  readonly source = "planning-center";
  readonly label = "Planning Center";
  private tokens: PcoTokens;

  constructor(tokens: PcoTokens, private readonly client: PlanningCenterClient) {
    this.tokens = tokens;
  }

  async matchPeople(names: string[]): Promise<CrmMatchBatch> {
    const result = await this.client.listPeople(this.tokens, names);
    this.tokens = result.tokens;
    savePcoSession(result.tokens);
    const directory = dedupePeople(result.people);
    return { source: this.source, label: this.label, directory, matches: matchNames(directory, names) };
  }
}

function dedupePeople(people: CrmPerson[]): CrmPerson[] {
  const seen = new Set<string>();
  return people.filter((person) => {
    const key = person.id || fullName(person).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Browser client: the worker holds the client id and calls Planning Center. */
export const browserPlanningCenter: PlanningCenterClient = {
  async listPeople(tokens, names) {
    const response = await fetch("/api/onboarding/planning-center/people", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ access_token: tokens.accessToken, refresh_token: tokens.refreshToken, expires_at: tokens.expiresAt, names }),
    });
    const body = (await response.json().catch(() => null)) as { error?: string; access_token?: string; refresh_token?: string; expires_at?: number; people?: CrmPerson[] } | null;
    if (!response.ok) throw new Error(body?.error ?? "Planning Center did not answer. Try the lookup again.");
    return {
      tokens: {
        accessToken: body?.access_token || tokens.accessToken,
        refreshToken: body?.refresh_token || tokens.refreshToken,
        expiresAt: typeof body?.expires_at === "number" ? body.expires_at : tokens.expiresAt,
      },
      people: Array.isArray(body?.people) ? body.people : [],
    };
  },
};
