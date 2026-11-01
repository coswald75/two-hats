// The podcast segment library, tagged so a leader's weekly kickoff answers can pick them. The seed in
// data/segment-library.json is real, public sermon material adapted for a team of elders, each with its
// source and that source's passage, so tests can check that every quotation is verbatim. A kickoff only
// reads tags from what the leader typed: none of that text ever reaches a script.
import seed from "./data/segment-library.json" with { type: "json" };
import type { PlannedSegment } from "./planner-content.ts";

export const LIBRARY_ROWS = ["leadership", "devotional", "brotherhood"] as const;
export type LibraryRow = (typeof LIBRARY_ROWS)[number];

export type IssueTag = "humility" | "deference" | "mutual_submission" | "team_dynamics" | "handling_criticism" | "relational_welds" | "spiritual_thinness" | "gossip" | "weariness" | "faithfulness" | "envy" | "forgiveness" | "peacemaking" | "love_one_another";

export const ISSUE_LABELS: Record<IssueTag, string> = {
  humility: "Humility",
  deference: "Deference",
  mutual_submission: "Mutual submission",
  team_dynamics: "Team dynamics",
  handling_criticism: "Handling criticism",
  relational_welds: "Relational welds",
  spiritual_thinness: "Spiritual thinness",
  gossip: "Gossip",
  weariness: "Weariness",
  faithfulness: "Faithfulness",
  envy: "Envy",
  forgiveness: "Forgiveness",
  peacemaking: "Peacemaking",
  love_one_another: "Love one another",
};

/** The words in a leader's answer that point at each issue. A plain keyword match, so the leader checks the result in the grid. */
const ISSUE_WORDS: Record<IssueTag, RegExp> = {
  humility: /\b(humil\w*|humbl\w*|pride|prideful|proud|arrogan\w*|egos?)\b/i,
  deference: /\b(defer\w*|yield\w*|give way|giving way|insist\w*)\b/i,
  mutual_submission: /\b(submi\w+|mutual\w*)\b/i,
  team_dynamics: /\b(teams?|teamwork|staff|silos?|turf|dynamics?|working together)\b/i,
  handling_criticism: /\b(critic\w*|complain\w*|pushback|push back|defensive\w*)\b/i,
  relational_welds: /\b(welds?|friction|tension\w*|strain\w*|rifts?|reconcil\w*|relationships?|unity)\b/i,
  spiritual_thinness: /\b(thin|thinness|dry|dryness|prayerless\w*|empty|shallow|hollow)\b/i,
  gossip: /\b(gossip\w*|slander\w*|contempt|talking behind)\b/i,
  weariness: /\b(overwork\w*|burn\w*|exhaust\w*|stretched|too busy|weary|weariness|tired)\b/i,
  faithfulness: /\b(faithful\w*|unfaithful\w*|stewards?|stewardship|fidelity)\b/i,
  envy: /\b(envy|envious|jealous\w*|comparison|comparing|rivalr\w*)\b/i,
  forgiveness: /\b(forgiv\w*|unforgiv\w*|grudges?|bitter\w*|resent\w*|pardon\w*)\b/i,
  peacemaking: /\b(peacemak\w*|peace|quarrel\w*|fight\w*|conflict\w*|antagonis\w*|disagree\w*)\b/i,
  love_one_another: /\b(love one another|loving one another|love for one another|love each other|unloving|offended|offense\w*)\b/i,
};

export interface SegmentSource {
  sermon_title: string;
  speaker: string;
  date: string | null;
  /** The Scripture on the source row, which may be missing or not used in the passage. */
  scripture: string | null;
  table: string;
  row_id: string;
  /** The topic the passage was pulled under. Issues are chosen from the passage itself, so they may differ. */
  topic: string;
}

export interface LibrarySegment {
  id: string;
  row: LibraryRow;
  title: string;
  issues: IssueTag[];
  scripture: string;
  /** Where the Scripture tag came from: the source row, the passage's own words, or an editor who added it. */
  scripture_basis: "source" | "passage" | "added";
  minutes: number;
  source: SegmentSource;
  /** What the adaptation did and any limit on the source. */
  adaptation_note: string;
  script: string;
  passage: string;
}

// Each row's lengths stay within a minute of its default, so fitRuntime can always hold 25 to 30 minutes.
export const SEGMENT_LIBRARY = seed as LibrarySegment[];

export const sourceLabel = ({ source }: Pick<LibrarySegment, "source">) => `${source.speaker}: ${source.sermon_title}`;

export type LibrarySummary = Omit<LibrarySegment, "script" | "passage" | "adaptation_note"> & { issue_labels: string[]; source_label: string };

/** What the browser gets to show and choose from. Scripts arrive only once a segment is placed. */
export const LIBRARY_SUMMARY: LibrarySummary[] = SEGMENT_LIBRARY.map(({ script: _, passage: __, adaptation_note: ___, ...rest }) => ({ ...rest, issue_labels: rest.issues.map((i) => ISSUE_LABELS[i]), source_label: sourceLabel(rest) }));

/** The issues named in the leader's answers, in a fixed order. */
export function tagsFromAnswers(...answers: string[]): IssueTag[] {
  const text = answers.join("\n");
  return (Object.keys(ISSUE_WORDS) as IssueTag[]).filter((tag) => ISSUE_WORDS[tag].test(text));
}

/** The row's segments that share a tag with the answers, those sharing the most first. */
export function matchesForRow(row: LibraryRow, tags: IssueTag[], library = SEGMENT_LIBRARY) {
  const overlap = (item: LibrarySegment) => item.issues.filter((i) => tags.includes(i)).length;
  return library.filter((item) => item.row === row && overlap(item) > 0).sort((a, b) => overlap(b) - overlap(a));
}

const ROW_LABELS: Record<LibraryRow, string> = { leadership: "Leadership", devotional: "Devotional", brotherhood: "Brotherhood" };

/** A library segment as a row in an episode. Given tags, it also says which of them matched. */
export function placedSegment(item: LibrarySegment, tags?: IssueTag[]): PlannedSegment {
  return {
    kind: item.row,
    label: ROW_LABELS[item.row],
    title: item.title,
    chips: [sourceLabel(item), item.scripture],
    minutes: item.minutes,
    script: item.script,
    library_id: item.id,
    ...(tags ? { matched_issues: item.issues.filter((i) => tags.includes(i)).map((i) => ISSUE_LABELS[i]) } : {}),
  };
}
