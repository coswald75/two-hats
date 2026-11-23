import type { Env } from "../env.ts";
import { sampleCaller, sampleLookup, samplePrayer, sampleTeaching } from "./sample.ts";
import { sourceAbsent, SupabasePastoralData } from "./supabase.ts";
import type { CallerRecord, CallRecordInput, PastoralData, PersonBrief, PrayerNeed, TeachingHit } from "./types.ts";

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
  hasPeople(): Promise<boolean> {
    return Promise.resolve(true);
  }
  lookupPerson(name: string): Promise<PersonBrief | null> {
    return Promise.resolve(sampleLookup(name, this.now()));
  }
  prayerNeeds(): Promise<PrayerNeed[]> {
    return Promise.resolve(samplePrayer(this.now()));
  }
  searchTeaching(): Promise<TeachingHit[]> {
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
  async hasPeople(): Promise<boolean> {
    if (!this.live.configured()) return true;
    return this.live.hasPeople();
  }
  async lookupPerson(name: string): Promise<PersonBrief | null> {
    return this.orSample(name, (value) => this.live.lookupPerson(value), (value) => this.sample.lookupPerson(value));
  }
  async prayerNeeds(): Promise<PrayerNeed[]> {
    if (!this.live.configured()) return this.sample.prayerNeeds();
    try {
      if (!(await this.live.hasPeople())) return this.sample.prayerNeeds();
      return await this.live.prayerNeeds();
    } catch (error) {
      if (sourceAbsent(error)) return this.sample.prayerNeeds();
      throw error;
    }
  }
  async searchTeaching(query: string): Promise<TeachingHit[]> {
    if (!this.live.configured()) return this.sample.searchTeaching(query);
    try {
      return await this.live.searchTeaching(query);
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
  private async orSample(
    name: string,
    live: (name: string) => Promise<PersonBrief | null>,
    sample: (name: string) => Promise<PersonBrief | null>,
  ): Promise<PersonBrief | null> {
    if (!this.live.configured()) return sample(name);
    try {
      if (!(await this.live.hasPeople())) return sample(name);
      return await live(name);
    } catch (error) {
      if (sourceAbsent(error)) return sample(name);
      throw error;
    }
  }
}

export function createPastoralData(env: Env, fetchImpl: typeof fetch = fetch, now: () => Date = () => new Date()): PastoralData {
  return new FallbackPastoralData(new SupabasePastoralData(env, fetchImpl), new SamplePastoralData(now));
}
