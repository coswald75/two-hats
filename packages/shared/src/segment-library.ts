// A sample library of podcast segments, tagged so a leader's weekly kickoff answers can pick them. The
// scripts are placeholders in my own words and the sources are made-up sample titles. A kickoff only
// reads tags from what the leader typed: none of that text ever reaches a script.
import type { PlannedSegment } from "./planner-content.ts";

export const LIBRARY_ROWS = ["leadership", "devotional", "brotherhood"] as const;
export type LibraryRow = (typeof LIBRARY_ROWS)[number];

export type IssueTag = "humility" | "deference" | "mutual_submission" | "team_dynamics" | "handling_criticism" | "relational_welds" | "spiritual_thinness" | "gossip" | "overwork";

export const ISSUE_LABELS: Record<IssueTag, string> = {
  humility: "Humility",
  deference: "Deference",
  mutual_submission: "Mutual submission",
  team_dynamics: "Team dynamics",
  handling_criticism: "Handling criticism",
  relational_welds: "Relational welds",
  spiritual_thinness: "Spiritual thinness",
  gossip: "Gossip",
  overwork: "Overwork",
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
  overwork: /\b(overwork\w*|burn\w*|exhaust\w*|stretched|too busy|weary|weariness|tired)\b/i,
};

export interface LibrarySegment {
  id: string;
  row: LibraryRow;
  title: string;
  issues: IssueTag[];
  scripture: string;
  minutes: number;
  source: string;
  script: string;
}

const HANDBOOK = "Sample: Elder Team Handbook";
const NOTES = "Sample: Men's Retreat Notes";
const MEDITATIONS = "Sample: Morning Meditations";

// Each row's lengths stay within a minute of its default, so fitRuntime can always hold 25 to 30 minutes.
export const SEGMENT_LIBRARY: LibrarySegment[] = [
  { id: "lead-going-last", row: "leadership", title: "Lead by going last", issues: ["humility", "team_dynamics"], scripture: "Mark 10:42–45", minutes: 3, source: HANDBOOK, script: "Placeholder for a leadership principle on humility.\n\nIn the next meeting, speak last. Ask the quietest man what he sees, and let the room hear you take it seriously. Going last costs you nothing but the first word." },
  { id: "lead-no-score", row: "leadership", title: "Give way without keeping score", issues: ["deference", "mutual_submission"], scripture: "Philippians 2:3–4", minutes: 3, source: HANDBOOK, script: "Placeholder for a leadership principle on deference.\n\nPick one thing this week that you could insist on and don't need to. Give way, and don't file it away as a favor owed. Deference with a ledger is only a slower way of winning." },
  { id: "lead-stand-together", row: "leadership", title: "Disagree, decide, then stand together", issues: ["team_dynamics", "mutual_submission"], scripture: "Acts 15:6–22", minutes: 4, source: HANDBOOK, script: "Placeholder for a leadership principle on team decisions.\n\nSay your disagreement plainly in the room, where it can help. Once the team decides, carry the decision as your own. A man who agrees in the meeting and objects in the parking lot has weakened everyone at that table." },
  { id: "lead-read-complaint", row: "leadership", title: "Hear the complaint before you answer it", issues: ["handling_criticism", "humility"], scripture: "Proverbs 18:13", minutes: 3, source: NOTES, script: "Placeholder for a leadership principle on criticism.\n\nWhen a criticism lands, wait a day before you answer. Ask what's true in it, even if it was said badly. Then thank the man who said it, and answer only what you've understood." },
  { id: "lead-not-yours", row: "leadership", title: "Stop carrying what isn't yours", issues: ["overwork", "team_dynamics"], scripture: "Exodus 18:17–23", minutes: 3, source: NOTES, script: "Placeholder for a leadership principle on sharing the load.\n\nJethro told Moses that the thing he was doing wasn't good. Write down what only you can do, then hand one other thing to a capable man today. Your team can't grow into work you won't release." },
  { id: "lead-to-his-face", row: "leadership", title: "Say it to his face", issues: ["gossip", "relational_welds"], scripture: "Matthew 18:15", minutes: 2, source: NOTES, script: "Placeholder for a leadership principle on speech.\n\nIf you've told someone else about a problem with a brother, you've gone to the wrong man first. Go to him, alone and soon. Set the rule on your team: we don't discuss a man who could be in the room and isn't." },

  { id: "dev-clothed-humility", row: "devotional", title: "1 Pet 5:5–6 · Clothed with humility → prayer", issues: ["humility"], scripture: "1 Peter 5:5–6", minutes: 4, source: MEDITATIONS, script: "Peter tells the whole church to clothe themselves with humility toward one another, because God opposes the proud and gives grace to the humble.\n\nHumility here is something you put on, on purpose, before you walk out the door.\n\nLet's pray. Father, we'd rather be right than be low. Clothe us today, and lift us up in your own time. Amen." },
  { id: "dev-out-of-reverence", row: "devotional", title: "Eph 5:21 · Out of reverence → prayer", issues: ["mutual_submission", "deference"], scripture: "Ephesians 5:21", minutes: 3, source: MEDITATIONS, script: "Paul calls believers to submit to one another out of reverence for Christ.\n\nThe reason is the point. You don't give way because the other man has earned it, but because Christ is watching over you both.\n\nLet's pray. Lord Jesus, you are our head. Teach us to yield to one another because we honor you. Amen." },
  { id: "dev-when-reviled", row: "devotional", title: "1 Pet 2:21–23 · When you are reviled → prayer", issues: ["handling_criticism"], scripture: "1 Peter 2:21–23", minutes: 4, source: MEDITATIONS, script: "Peter says that when Christ was reviled he didn't revile in return. He kept entrusting himself to the one who judges justly.\n\nYou don't have to win every exchange. Your name is in safer hands than your own.\n\nLet's pray. Father, when we're criticized today, keep us from striking back. We entrust ourselves to you. Amen." },
  { id: "dev-vine", row: "devotional", title: "John 15:4–5 · The branch and the vine → prayer", issues: ["spiritual_thinness"], scripture: "John 15:4–5", minutes: 5, source: MEDITATIONS, script: "Jesus says that a branch can't bear fruit by itself, and that apart from him we can do nothing.\n\nA man can stay busy for God for a long time on very little of God. Busyness hides thinness for a while, but it can't feed you.\n\nLet's pray. Lord Jesus, we've been running on little. Draw us back to you today, and let what we do grow out of being with you. Amen." },
  { id: "dev-come-away", row: "devotional", title: "Mark 6:30–32 · Come away and rest → prayer", issues: ["overwork", "spiritual_thinness"], scripture: "Mark 6:30–32", minutes: 4, source: MEDITATIONS, script: "When the apostles came back full of reports, with crowds still pressing in, Jesus told them to come away to a desolate place and rest a while.\n\nRest was his instruction, in the middle of real need.\n\nLet's pray. Lord, you see how stretched we are. Give us the trust to stop when you say stop. Amen." },
  { id: "dev-builds-up", row: "devotional", title: "Eph 4:29–32 · Words that build → prayer", issues: ["gossip", "relational_welds"], scripture: "Ephesians 4:29–32", minutes: 3, source: MEDITATIONS, script: "Paul says to let no corrupting talk come out of your mouth, only what builds up and gives grace to those who hear.\n\nBefore you speak about a brother today, ask whether it would build him up.\n\nLet's pray. Father, guard our mouths. Make us kind and tenderhearted, forgiving as you've forgiven us. Amen." },

  { id: "bro-go-first", row: "brotherhood", title: "Go first with an apology", issues: ["relational_welds", "humility"], scripture: "Matthew 5:23–24", minutes: 3, source: NOTES, script: "Jesus says that if your brother has something against you, go and be reconciled first.\n\nYou know which man came to mind. Don't wait to work out who was more at fault. Text him today and ask for ten minutes.\n\nA weld only gets repaired when someone picks up the torch." },
  { id: "bro-ask-what-he-sees", row: "brotherhood", title: "Ask a brother what he sees", issues: ["handling_criticism", "humility"], scripture: "Proverbs 27:6", minutes: 3, source: NOTES, script: "Faithful are the wounds of a friend.\n\nChoose one brother you trust and ask him this week: what do you see in me that I may not see? Then listen, and don't explain yourself.\n\nThank him afterward, whatever he said." },
  { id: "bro-let-his-idea-win", row: "brotherhood", title: "Let another man's idea win", issues: ["deference", "team_dynamics"], scripture: "Romans 12:10", minutes: 2, source: HANDBOOK, script: "Paul says to outdo one another in showing honor.\n\nThis week, find a brother's idea that's good enough, and back it in front of others, even if you'd have done it differently." },
  { id: "bro-find-the-crack", row: "brotherhood", title: "Where is the crack?", issues: ["relational_welds", "gossip"], scripture: "Colossians 3:12–14", minutes: 4, source: NOTES, script: "A crack in a weld starts small and shows up under load.\n\nAsk yourself, between you and God: which brother have I stopped asking about? Whose name makes me tense? What have I said about him that I haven't said to him?\n\nPaul says to put on love, which binds everything together. Name the crack to God today, and then take one step toward that man." },
  { id: "bro-pray-with-one", row: "brotherhood", title: "Pray with one man this week", issues: ["spiritual_thinness", "relational_welds"], scripture: "James 5:16", minutes: 3, source: NOTES, script: "James tells us to pray for one another, and many men have stopped doing it out loud.\n\nCall one brother this week. Don't ask him for anything. Ask how you can pray, and pray with him right there on the phone.\n\nIt will feel awkward for about a minute." },
  { id: "bro-bearing-with", row: "brotherhood", title: "Bearing with one another", issues: ["mutual_submission", "team_dynamics"], scripture: "Ephesians 4:1–3", minutes: 3, source: HANDBOOK, script: "Paul urges us to bear with one another in love, eager to keep the unity of the Spirit.\n\nThink of the man on your team who's hardest to work with. Bearing with him isn't pretending. It's choosing to stay at the table, and asking how you can serve him this week." },
];

export type LibrarySummary = Omit<LibrarySegment, "script"> & { issue_labels: string[] };

/** What the browser gets to show and choose from. Scripts arrive only once a segment is placed. */
export const LIBRARY_SUMMARY: LibrarySummary[] = SEGMENT_LIBRARY.map(({ script: _, ...rest }) => ({ ...rest, issue_labels: rest.issues.map((i) => ISSUE_LABELS[i]) }));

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
    chips: [item.source, item.scripture],
    minutes: item.minutes,
    script: item.script,
    library_id: item.id,
    ...(tags ? { matched_issues: item.issues.filter((i) => tags.includes(i)).map((i) => ISSUE_LABELS[i]) } : {}),
  };
}
