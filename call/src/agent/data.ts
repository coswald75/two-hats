import type { Env } from "../env.ts";
import { DEMO_CHURCH_ID } from "../../../packages/shared/src/seed.ts";
import { sampleCaller, sampleLookup, samplePrayer, sampleTeaching } from "./sample.ts";
import { sourceAbsent, SupabasePastoralData } from "./supabase.ts";
import type { CallerRecord, CallRecordInput, PastoralData, PersonBrief, PrayerNeed, TeachingHit, TeachingSearchOpts } from "./types.ts";

/** Sample people may only be spoken to the sample church (or when no church is known, as in tests). Never to a real church. */
export function sampleAllowed(churchId: string | null): boolean {
  return !churchId || churchId === DEMO_CHURCH_ID;
}

export class SamplePastoralData implements PastoralData {
  now: () => Date;
  constructor(now: () => Date) {
    this.now = now;
  }
  configured(): boolean {
    return false;
  }
  findCaller(phone: string): Promise<CallerRecord | null> {
    return Promise.resolve(sampleCaller(phone, this.now()));
  }
  hasPeople(churchId: string | null): Promise<boolean> {
    return Promise.resolve(sampleAllowed(churchId));
  }
  lookupPerson(name: string, churchId: string | null): Promise<PersonBrief | null> {
    return Promise.resolve(sampleAllowed(churchId) ? sampleLookup(name, this.now()) : null);
  }
  prayerNeeds(churchId: string | null): Promise<PrayerNeed[]> {
    return Promise.resolve(sampleAllowed(churchId) ? samplePrayer(this.now()) : []);
  }
  searchTeaching(_query?: string, _opts?: TeachingSearchOpts): Promise<TeachingHit[]> {
    return Promise.resolve(sampleTeaching());
  }
  recordCall(): Promise<void> {
    return Promise.resolve();
  }
}

/** Live reads win. Sample data is used only when the live source is missing, not when a name is simply unknown. */
export class FallbackPastoralData implements PastoralData {
  live: PastoralData;
  sample: PastoralData;
  constructor(live: PastoralData, sample: PastoralData) {
    this.live = live;
    this.sample = sample;
  }
  configured(): boolean {
    return this.live.configured();
  }
  async findCaller(phone: string): Promise<CallerRecord | null> {
    if (!this.live.configured()) return this.sample.findCaller(phone);
    try {
      return await this.live.findCaller(phone);
    } catch (error) {
      if (sourceAbsent(error)) return this.sample.findCaller(phone);
      throw error;
    }
  }
  async hasPeople(churchId: string | null): Promise<boolean> {
    if (!this.live.configured()) return this.sample.hasPeople(churchId);
    return this.live.hasPeople(churchId);
  }
  async lookupPerson(name: string, churchId: string | null): Promise<PersonBrief | null> {
    return this.orSample(churchId, () => this.live.lookupPerson(name, churchId), () => this.sample.lookupPerson(name, churchId), null);
  }
  async prayerNeeds(churchId: string | null): Promise<PrayerNeed[]> {
    return this.orSample(churchId, () => this.live.prayerNeeds(churchId), () => this.sample.prayerNeeds(churchId), []);
  }
  async searchTeaching(query: string, opts?: TeachingSearchOpts): Promise<TeachingHit[]> {
    if (!this.live.configured()) return this.sample.searchTeaching(query, opts);
    try {
      return await this.live.searchTeaching(query, opts);
    } catch (error) {
      if (sourceAbsent(error)) return this.sample.searchTeaching(query);
      throw error;
    }
  }
  async recordCall(record: CallRecordInput): Promise<void> {
    if (!this.live.configured()) return;
    try {
      await this.live.recordCall(record);
    } catch (error) {
      if (sourceAbsent(error)) return;
      throw error;
    }
  }
  /** A real church never falls back to sample people: an empty live answer stays empty. */
  private async orSample<T>(churchId: string | null, live: () => Promise<T>, sample: () => Promise<T>, empty: T): Promise<T> {
    const allowed = sampleAllowed(churchId);
    if (!this.live.configured()) return allowed ? sample() : empty;
    try {
      if (!(await this.live.hasPeople(churchId))) return allowed ? sample() : empty;
      return await live();
    } catch (error) {
      if (sourceAbsent(error) && allowed) return sample();
      throw error;
    }
  }
}

export function createPastoralData(env: Env, fetchImpl: typeof fetch = fetch, now: () => Date = () => new Date()): PastoralData {
  return new FallbackPastoralData(new SupabasePastoralData(env, fetchImpl), new SamplePastoralData(now));
}
