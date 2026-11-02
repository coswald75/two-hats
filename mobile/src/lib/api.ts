// The Worker's /api/man/* routes. These types follow packages/shared/src/man.ts.
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://two-hats-dev.chris-386.workers.dev').replace(/\/$/, '');

export type ManTool = 'Today' | 'Prayer List' | 'Our People' | 'Carry the Load' | 'Bible Exam' | 'Sermon Workshop' | 'Household';

export interface Segment {
  kind: string;
  label: string;
  topic: string | null;
  title: string;
  chips: string[];
  minutes: number;
  script: string;
}

export interface Episode {
  id: string;
  week_of: string;
  number: number;
  title: string;
  theme: string;
  air_at: string;
  air_label: string;
  runtime_minutes: number;
  audio_url: string;
  segments: Segment[];
}

export interface Today {
  church: string;
  first_name: string;
  episodes: Episode[];
}

export interface PrayerList {
  entries: { id: string; name: string; request: string; source: 'yours' | 'elder' | 'need' }[];
}

export interface People {
  people: { id: string; name: string; role: 'leader' | 'member'; teams: string[] }[];
  this_week: { id: string; day: string; topic: string | null; title: string; script: string }[];
}

export interface Needs {
  needs: { person: string; short_name: string; need: string; help: string }[];
}

export interface Study {
  placeholder: true;
  stage: string | null;
  score: number | null;
  next_assignment: string | null;
  steps: { title: string; detail: string }[];
}

export interface Household {
  person: string;
  wife: { name: string; as_of: string | null };
  children: { name: string; born: string; as_of: string }[];
  areas: { area: string; label: string; detail: string; as_of: string | null; state: 'current' | 'stale' | 'empty' }[];
  checked_in_at: string | null;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function request<T>(path: string, token: string | null, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/man/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, "Couldn't reach Two Hats. Check your connection and try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data?.error ?? 'Something went wrong.');
  return data as T;
}
