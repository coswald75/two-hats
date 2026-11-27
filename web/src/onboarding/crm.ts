// Church membership lookup for the pastor intake.
//
// The page calls connector.matchPeople(names) and renders the records that come back.
// It never asks the pastor to type a birthday, an anniversary, or a child's name.
//
// mockCrm is a stand-in with invented people. A Planning Center, Breeze, or similar
// connector implements CrmConnector and is passed in its place. Nothing else in the
// intake should need to change.

export interface CrmRelative {
  id: string;
  firstName: string;
  lastName: string;
}

export interface CrmPerson {
  id: string;
  firstName: string;
  lastName: string;
  /** Short forms this record should answer to, such as Nate for Nathan. */
  aliases?: string[];
  /** ISO date (YYYY-MM-DD), or null when the database has none. Display only. */
  birthday: string | null;
  /** ISO date, or null when the database has none. Display only. */
  anniversary: string | null;
  wife: CrmRelative | null;
  kids: CrmRelative[];
}

/** One typed name, and the records worth showing for it. */
export interface CrmLookup {
  query: string;
  /** Best record, or null when nothing is close enough to offer as the match. */
  record: CrmPerson | null;
  /** Other close records, best first. Does not include `record`. */
  alternatives: CrmPerson[];
}

export interface CrmMatchBatch {
  source: string;
  /** Shown on the match step so the pastor knows which database answered. */
  label: string;
  /** Records the pastor may switch to. The mock returns its whole directory. */
  directory: CrmPerson[];
  /** One entry per input name, in the same order. */
  matches: CrmLookup[];
}

/**
 * A church database. matchPeople is the only call the intake makes.
 * Return household facts from the database. Do not require the pastor to supply them.
 */
export interface CrmConnector {
  readonly source: string;
  readonly label: string;
  matchPeople(names: string[]): Promise<CrmMatchBatch>;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function fullName(person: { firstName: string; lastName: string }): string {
  return `${person.firstName} ${person.lastName}`;
}

/** A date from the database, written out. Null and junk become "None on file". */
export function formatCrmDate(iso: string | null): string {
  if (!iso) return "None on file";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return "None on file";
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return "None on file";
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

export function wifeLabel(person: CrmPerson): string {
  return person.wife ? fullName(person.wife) : "None on file";
}

export function kidsLabel(person: CrmPerson): string {
  return person.kids.length ? person.kids.map(fullName).join(", ") : "None on file";
}

/** Invented directory. Not a real church, and not the men already on the sample board. */
const SAMPLE_DIRECTORY: CrmPerson[] = [
  {
    id: "crm-nathan-brooks",
    firstName: "Nathan",
    lastName: "Brooks",
    aliases: ["Nate"],
    birthday: "1978-04-12",
    anniversary: "2002-06-15",
    wife: { id: "crm-claire-brooks", firstName: "Claire", lastName: "Brooks" },
    kids: [
      { id: "crm-jonah-brooks", firstName: "Jonah", lastName: "Brooks" },
      { id: "crm-elise-brooks", firstName: "Elise", lastName: "Brooks" },
    ],
  },
  {
    id: "crm-nathaniel-brooks",
    firstName: "Nathaniel",
    lastName: "Brooks",
    birthday: "1984-09-30",
    anniversary: "2011-05-07",
    wife: { id: "crm-mara-brooks", firstName: "Mara", lastName: "Brooks" },
    kids: [{ id: "crm-leo-brooks", firstName: "Leo", lastName: "Brooks" }],
  },
  {
    id: "crm-marcus-hale",
    firstName: "Marcus",
    lastName: "Hale",
    birthday: "1981-11-02",
    anniversary: "2008-08-23",
    wife: { id: "crm-priya-hale", firstName: "Priya", lastName: "Hale" },
    kids: [
      { id: "crm-owen-hale", firstName: "Owen", lastName: "Hale" },
      { id: "crm-nora-hale", firstName: "Nora", lastName: "Hale" },
    ],
  },
  {
    id: "crm-caleb-nguyen",
    firstName: "Caleb",
    lastName: "Nguyen",
    aliases: ["Cal"],
    birthday: "1975-02-28",
    anniversary: "1999-12-11",
    wife: { id: "crm-hannah-nguyen", firstName: "Hannah", lastName: "Nguyen" },
    kids: [],
  },
  {
    id: "crm-joel-park",
    firstName: "Joel",
    lastName: "Park",
    birthday: "1986-07-09",
    anniversary: null,
    wife: null,
    kids: [],
  },
  {
    id: "crm-andre-cole",
    firstName: "Andre",
    lastName: "Cole",
    birthday: "1972-03-19",
    anniversary: "1996-10-04",
    wife: { id: "crm-ruth-cole", firstName: "Ruth", lastName: "Cole" },
    kids: [
      { id: "crm-samuel-cole", firstName: "Samuel", lastName: "Cole" },
      { id: "crm-eden-cole", firstName: "Eden", lastName: "Cole" },
    ],
  },
];

const MATCH_MIN = 70;
const ALT_MIN = 50;

function norm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function scorePerson(query: string, person: CrmPerson): number {
  const q = norm(query);
  if (!q) return 0;
  const full = norm(`${person.firstName} ${person.lastName}`);
  const first = norm(person.firstName);
  const last = norm(person.lastName);
  const aliases = (person.aliases ?? []).map(norm).filter(Boolean);
  if (q === full) return 100;
  if (aliases.some((alias) => q === `${alias} ${last}`)) return 96;
  const qTokens = q.split(" ");
  const nameTokens = full.split(" ");
  if (qTokens.length >= 2 && qTokens.every((token) => nameTokens.includes(token))) return 92;
  const lead = qTokens[0] ?? "";
  const tail = qTokens[qTokens.length - 1] ?? "";
  if (qTokens.length >= 2 && tail === last && (lead === first || aliases.includes(lead) || (lead.length >= 3 && first.startsWith(lead)))) return 84;
  if (q === first || aliases.includes(q)) return 64;
  if (q === last) return 55;
  return 0;
}

/** A connector whose directory is already on this browser (a CSV, a spreadsheet, or the sample list). */
export function directoryConnector(directory: CrmPerson[], label: string, source: string): CrmConnector {
  return {
    source,
    label,
    async matchPeople(names: string[]): Promise<CrmMatchBatch> {
      return { source, label, directory, matches: matchNames(directory, names) };
    },
  };
}

export function matchNames(directory: CrmPerson[], names: string[]): CrmLookup[] {
  return names.map((query) => {
    const ranked = directory
      .map((person) => ({ person, score: scorePerson(query, person) }))
      .filter((row) => row.score >= ALT_MIN)
      .sort((a, b) => b.score - a.score || fullName(a.person).localeCompare(fullName(b.person)));
    const best = ranked[0];
    const record = best && best.score >= MATCH_MIN ? best.person : null;
    const alternatives = ranked.filter((row) => row.person !== record).slice(0, 8).map((row) => row.person);
    return { query, record, alternatives };
  });
}

const DIRECTORY = [...SAMPLE_DIRECTORY].sort((a, b) => fullName(a).localeCompare(fullName(b)));

/** Sample connector used by the dev intake. Swap this for a live church database later. */
export const mockCrm: CrmConnector = {
  source: "mock",
  label: "Made-up sample church list",
  async matchPeople(names: string[]): Promise<CrmMatchBatch> {
    await new Promise((resolve) => setTimeout(resolve, 350));
    return {
      source: "mock",
      label: "Made-up sample church list",
      directory: DIRECTORY,
      matches: matchNames(DIRECTORY, names),
    };
  },
};
