// Sample content for the podcast planner: a fake church's week, with placeholder scripts. Every person
// is made up. The theology segments are placeholder summaries, not quotations, standing in for
// modern-English versions of the public-domain sources they cite. The Bible Facts are a seed of the
// shared curriculum in docs/bible-knowledge-curriculum.md, written as general knowledge.

import type { HouseholdView } from "./elder-prayer.ts";

export type SegmentKind = "people" | "prayer" | "elder_prayer" | "bible_fact" | "leadership" | "theology" | "devotional" | "brotherhood" | "closing_prayer";

export interface PlannedSegment {
  kind: SegmentKind;
  label: string;
  /** What this column's segment is about, where a row covers several things: Our People's four topics. */
  topic?: string;
  title: string;
  chips: string[];
  minutes: number;
  script: string;
  /** The library segment this row came from. */
  library_id?: string;
  /** The issues from the leader's kickoff that placed this row here. */
  matched_issues?: string[];
  /** The leader changed this row by hand, so a later kickoff leaves it alone. */
  edited?: boolean;
  /** The Elder Household Prayer's profile fields for its editor, current values only. */
  household?: HouseholdView;
  /** The silences in the Elder Household Prayer, in order. */
  pauses_seconds?: number[];
}

export interface PalaceRoom {
  number: number;
  name: string;
}

const ROOMS = ["Entry Hall", "Living Room", "Kitchen", "Dining Room", "Family Room", "Study", "Bedroom", "Guest Room", "Bathroom", "Laundry Room"];

/** A placeholder memory palace: ten rooms of an ordinary house, walked in order. */
export const PALACE_ROOMS: PalaceRoom[] = ROOMS.map((name, index) => ({ number: index + 1, name }));

export interface BibleFact {
  /** The number of the palace room that holds this fact. */
  room: number;
  /** The short line on the planner. */
  title: string;
  /** What the picture teaches, in plain words. */
  teaching: string;
  reading: string;
  /** Where in the room the fact sits, and the picture that holds it there. */
  spot: string;
  image: string;
}

/** The curriculum's seed, walked from the shape of the Bible through its story. Rooms 9 and 10 are left for later. */
export const BIBLE_FACTS: BibleFact[] = [
  { room: 1, title: "66 books: 39 and 27", teaching: "The Bible is 66 books: 39 in the Old Testament and 27 in the New.", reading: "2 Timothy 3:14–17", spot: "on the hall table", image: "stands a stack of 66 books, with a ribbon marking where the first 39 end" },
  { room: 2, title: "How the books are grouped", teaching: "The Old Testament falls into four groups: 5 books of law, 12 of history, 5 of poetry and wisdom, and 17 of prophets. The New falls into five: 4 Gospels, Acts, 13 letters from Paul, 8 general letters and Revelation.", reading: "Luke 24:27", spot: "on the bookcase", image: "sit two shelves, the top one in four bundles and the bottom one in five" },
  { room: 3, title: "The five books of Moses, in order", teaching: "The Bible opens with the five books of Moses, always in this order. Genesis, beginnings. Exodus, rescue from Egypt. Leviticus, holiness and sacrifice. Numbers, the wilderness years. Deuteronomy, the law retold at the edge of the promised land.", reading: "Deuteronomy 31:24–26", spot: "on the stove", image: "sit five pots in a row, labeled Genesis, Exodus, Leviticus, Numbers and Deuteronomy" },
  { room: 4, title: "Abraham, Isaac, Jacob, Joseph", teaching: "God called Abraham and promised him land, descendants and a blessing for all nations. The promise passed to Isaac and then to Jacob, whose sons became the twelve tribes of Israel. Joseph, sold into Egypt by his brothers, was raised up there to save his family from famine.", reading: "Genesis 12:1–3", spot: "around the table", image: "sit four generations in order: Abraham, Isaac, Jacob and Joseph in his bright coat" },
  { room: 5, title: "Moses, the Passover and Sinai", teaching: "God raised up Moses to lead Israel out of slavery in Egypt. After the plagues and the first Passover, Israel crossed the Red Sea and received the law at Mount Sinai. They wandered forty years in the wilderness before Joshua led them into Canaan.", reading: "Exodus 19–20", spot: "by the fireplace", image: "stands Moses with his staff in one hand and two stone tablets at his feet" },
  { room: 6, title: "Saul, David, Solomon, and the split", teaching: "Israel's first three kings were Saul, David and Solomon. God promised David a lasting throne, and Solomon built the temple. After Solomon the kingdom split in two: Israel in the north and Judah in the south.", reading: "1 Kings 12", spot: "on the desk", image: "sits a crown cracked down the middle, with Israel on one half and Judah on the other" },
  { room: 7, title: "Exile and return", teaching: "Assyria conquered the northern kingdom in 722 BC. Babylon destroyed Jerusalem and its temple in 586 BC and carried Judah away. After Cyrus of Persia took Babylon, the exiles began to come home, the temple was rebuilt, and Ezra and Nehemiah helped restore the people and the city.", reading: "Ezra 1", spot: "on the bed", image: "lies a packed suitcase tagged Babylon, with a ticket home tucked into its strap" },
  { room: 8, title: "The risen Christ and the sent church", teaching: "Jesus was crucified and rose on the third day. At Pentecost he poured out the Holy Spirit on his disciples. Saul of Tarsus, stopped on the Damascus road, became Paul, who carried the gospel across the Roman world and wrote 13 of the New Testament's letters.", reading: "1 Corinthians 15:1–11", spot: "on the nightstand", image: "sits a small empty tomb with its stone rolled away, resting on a map of the Roman world" },
];

export const PALACE_REFRESHER_CHIP = "Palace refresher";

const PALACE_REFRESHER = "First, a quick word on the memory palace, also called the method of loci. You picture a building you know well and place each fact at a particular spot in it. To recall a fact, you walk back through the rooms in your mind. We use it because a place is easier to hold onto than a list, and it turns the core of the Bible into ten rooms you can walk on any drive.";

/** Episode 1 and every 10th episode after it, by overall episode number, remind listeners what the palace is. */
export function needsPalaceRefresher(episodeNumber: number) {
  return episodeNumber === 1 || (episodeNumber > 0 && episodeNumber % 10 === 0);
}

export function palaceRoom(number: number) {
  const room = PALACE_ROOMS.find((r) => r.number === number);
  if (!room) throw new Error(`The memory palace has no room ${number}.`);
  return room;
}

/** The spoken Bible Fact: the refresher when it's due, then the walk to the fact's spot in its room. */
export function bibleFactScript(fact: BibleFact, episodeNumber: number) {
  const room = palaceRoom(fact.room);
  const walk = [
    `Room ${room.number}, the ${room.name.toLowerCase()}: ${fact.spot} ${fact.image}.`,
    `That picture holds this: ${fact.teaching}`,
    `To go deeper, read ${fact.reading}. Walk back to that spot once more on the drive, then visit it again tomorrow.`,
  ];
  return [...(needsPalaceRefresher(episodeNumber) ? [PALACE_REFRESHER] : []), ...walk].join("\n\n");
}

export function factSegment(fact: BibleFact, episodeNumber: number): PlannedSegment {
  const room = palaceRoom(fact.room);
  return {
    kind: "bible_fact",
    label: "Bible Fact",
    title: fact.title,
    chips: [`Room ${room.number} · ${room.name}`, ...(needsPalaceRefresher(episodeNumber) ? [PALACE_REFRESHER_CHIP] : [])],
    minutes: 2,
    script: bibleFactScript(fact, episodeNumber),
  };
}

export const WEEK_THEME = "The God Who Does Not Change";

const segment = (kind: SegmentKind, label: string, title: string, chips: string[], minutes: number, script: string): PlannedSegment => ({ kind, label, title, chips, minutes, script });
const people = (topic: string, title: string, script: string): PlannedSegment => ({ ...segment("people", "Our People", title, [], 3, script), topic });
const prayer = (title: string, script: string) => segment("prayer", "Prayer", title, [], 2, script);
const leadership = (title: string, source: string, script: string) => segment("leadership", "Leadership", title, [source], 3, script);
const theology = (title: string, chips: string[], script: string) => segment("theology", "Theology", title, chips, 5, script);
const devotional = (title: string, script: string) => segment("devotional", "Devotional", title, [], 4, script);
const brotherhood = (topic: string, title: string, script: string): PlannedSegment => ({ ...segment("brotherhood", "Brotherhood", title, [], 3, script), topic });

const closingPrayer = (title: string, script: string) => segment("closing_prayer", "Closing Prayer", title, [], 1, script);

export interface BrotherNeed {
  person: string;
  short_name: string;
  /** All that may be said about it, finishing a sentence that starts with his name. */
  need: string;
  help: string;
  /** He has agreed to have this read out. Only an explicit true counts: a missing flag means no. */
  shareable?: boolean;
}

/** Sample needs, all made up. The last two stand in for what a man told a leader in confidence. */
export const MOCK_NEEDS: BrotherNeed[] = [
  { person: "Walt Brenner", short_name: "Walt B.", need: "is recovering from knee surgery", help: "call Walt and offer to rake his leaves this Saturday", shareable: true },
  { person: "Greg Novak", short_name: "Greg N.", need: "is in a hard stretch in his marriage", help: "ask Greg to breakfast", shareable: false },
  { person: "Paul Dunn", short_name: "Paul D.", need: "is waiting on a biopsy result", help: "sit with Paul at the clinic" },
];

/** The one rule for what may be repeated: an explicit true. */
export const shareableNeeds = (needs: BrotherNeed[] = MOCK_NEEDS) => needs.filter((n) => n.shareable === true);

/** Wednesday's Brotherhood row, built only from the needs flagged shareable. */
export function carryTheLoad(needs: BrotherNeed[] = MOCK_NEEDS): PlannedSegment {
  const shared = shareableNeeds(needs);
  if (shared.length === 0) {
    return brotherhood("Carry the Load", "No shared needs this week", "No brother has asked us to share a load by name this week, so we won't name one.\n\nOne way to share the load anyway: ask the man next to you how he's really doing, and keep what he tells you between you.\n\nCarrying a brother's load means carrying what he's handed you, not passing it around.");
  }
  const one = shared.length === 1;
  const told = shared.map((n) => `${n.person} ${n.need}, and he has asked us to share that much.`).join(" ");
  const ways = shared.map((n) => `One way to share the load: ${n.help}.`).join(" ");
  return brotherhood(
    "Carry the Load",
    `${shared.map((n) => n.short_name).join(" & ")}: ${one ? "one way" : "ways"} to share it`,
    `${one ? "One brother is" : "Some brothers are"} in a heavy season. ${told} So that's all we'll say, and please don't go looking for more.\n\n${ways} If he says no, ask what would help.\n\nCarrying a brother's load means carrying what he's handed you, not passing it around.`,
  );
}

export const PLANNED_EPISODES: { title: string; day_offset: number; air_time: string; auto_publish: boolean; framing_minutes: number; segments: (PlannedSegment | "bible_fact" | "elder_prayer")[] }[] = [
  {
    title: "God Needs Nothing",
    day_offset: 0,
    air_time: "06:00",
    auto_publish: false,
    framing_minutes: 3,
    segments: [
      people("Birthdays & Anniversaries", "Dave T. turns 51 · Ben & Grace 20 yrs", "Good morning, men. Let's start with our own people this week.\n\nDave Turner turns fifty-one on Tuesday, so find him on Sunday and shake his hand. Ben and Grace Okafor mark twenty years of marriage on Thursday. Twenty years of keeping promises is worth a word of thanks from you."),
      prayer("For Dave, Ben & Grace", "Let's pray for them by name.\n\nFather, thank you for another year of Dave's life. Keep him strong in the work you've given him. Thank you for twenty years of Ben and Grace's marriage, and keep them tender toward each other. Amen."),
      "elder_prayer",
      "bible_fact",
      leadership("Lead with the lever", "Lever", "Placeholder for a principle from Lever.\n\nA man with two jobs can't do everything well. Each morning, ask which one task moves the most, and do that first. Hand the rest to someone who is ready to grow."),
      theology("God is complete in himself", ["Pink, Attributes of God, ch. 1", "Charnock, Existence and Attributes"], "Placeholder for a modern-English version of Pink's chapter on the solitariness of God, with Charnock on God's existence.\n\nBefore there was a world, God lacked nothing. He didn't make us because he was lonely or short of help. That can sound cold until you see what it means: the God who needs nothing from you still chose to love you."),
      devotional("Acts 17:24–25 · Not short of help → prayer", "Paul tells the men of Athens that God isn't served by human hands, as though he needed anything. He gives us life and breath and everything else.\n\nSo your work today isn't propping God up. You get to serve the one who already holds you up.\n\nLet's pray. Lord, you need nothing from us, and you've given us everything. Let us work today as men who are held. Amen."),
      brotherhood("Name a Brother", "Tom R.: give thanks, then encourage him", "Now to the welds between us. A weld is where two pieces of steel become one joint, and a team of men holds or breaks at its welds.\n\nThis morning's brother is Tom Reyes. Thank God for him today, by name.\n\nOne way to encourage him: send Tom a two-line text naming one thing you've seen God do in him. Then choose one more brother of your own and do the same."),
      closingPrayer("Thanks for the men beside us", "Let's close in prayer. Father, you need nothing from us, and still you've given us each other. Make us thankful for the men beside us, and send us out to encourage them today. Amen."),
    ],
  },
  {
    title: "He Does Not Change",
    day_offset: 1,
    air_time: "06:00",
    auto_publish: true,
    framing_minutes: 3,
    segments: [
      people("Servant Spotlight", "Mike A., opening the building", "This week's Servant Spotlight is Mike Alvarez.\n\nMike has unlocked the building before the early service for three years, and most of you have never seen him do it. Last month he also fixed the nursery door on his own Saturday, without being asked.\n\nThat's the kind of faithfulness that never makes the announcements. So let's announce it."),
      prayer("For Mike and those who serve unseen", "Father, thank you for Mike and for every man who serves where no one is looking. Keep them from growing tired, and let them know you see it all. Make us men who notice and give thanks. Amen."),
      "elder_prayer",
      "bible_fact",
      leadership("Start with the decision", "Commonplace", "Placeholder for a principle from Commonplace.\n\nBefore a meeting or a hard conversation, write down the decision it needs to reach. If you can't name one, you may not need the meeting. Keep those notes in one place, and read back through them once a month."),
      theology("God's unchanging character", ["Pink, Attributes of God, ch. 7", "Charnock, Existence and Attributes"], "Placeholder for a modern-English version of Pink's chapter on the immutability of God, with Charnock on the same attribute.\n\nGod doesn't improve, and he doesn't decline. He doesn't have good days and bad days. Everything else you depend on will shift at some point, which is why this truth carries so much weight on a hard morning."),
      devotional("James 1:17 · No shadow of turning → prayer", "James calls God the Father of lights, with whom there is no variation or shadow due to change. The sun moves and shadows move with it, but God doesn't.\n\nWhatever he has promised you, he hasn't reconsidered overnight.\n\nLet's pray. Father, we change our minds and lose our nerve, and you don't. Steady us today on who you are. Amen."),
      brotherhood("Weld Check", "Score-keeping, gossip, contempt", "Time for a weld check. This one is between you and God, and no one else needs to hear your answers.\n\nAm I keeping score with a brother, counting what he owes me? Have I said something about a brother that I wouldn't say to his face? Is there a man here I've quietly decided is beneath me?\n\nIf one of those lands, don't leave it cracked. Confess it to God today, and if you've wronged him, go to him."),
      closingPrayer("For clean welds", "Let's close in prayer. Lord, you know what we just brought to you, and you haven't changed. Mend what's cracked in us, and make us quick to go to a brother we've wronged. Amen."),
    ],
  },
  {
    title: "He Keeps His Word",
    day_offset: 2,
    air_time: "06:00",
    auto_publish: true,
    framing_minutes: 2,
    segments: [
      people("New & Prospective", "Guest cards: Whitaker family · Hollises joining", "Three names to know this week.\n\nThe Hollis family finished the membership class and will join on Sunday. Nate Pruitt has come to the class twice and has good questions. And we received a guest card from Carl and Joan Whitaker, who just moved here for work and sat near the back.\n\nLook for them. A name remembered does more than any welcome packet."),
      prayer("For the Hollises, Nate & the Whitakers", "Lord, thank you for bringing these people through our doors. Settle the Hollis family among us. Give Nate clear answers to honest questions. Help Carl and Joan find friends here quickly. Amen."),
      "elder_prayer",
      "bible_fact",
      leadership("Rest is a duty", "Vesper", "Placeholder for a principle from Vesper.\n\nA man who never stops is telling himself the work depends on him. End the day on purpose. Name what's unfinished, hand it to God, and go to bed."),
      theology("God's faithfulness to his promises", ["Pink, Attributes of God, ch. 10", "Charnock, Existence and Attributes"], "Placeholder for a modern-English version of Pink's chapter on the faithfulness of God, with Charnock on God's truth.\n\nGod's faithfulness follows from what we heard last time. Because he doesn't change, his word doesn't expire. He has never needed to walk back a promise, and he won't begin with yours."),
      devotional("Lam 3:22–23 · New every morning → prayer", "Jeremiah wrote this line with Jerusalem in ruins around him: his mercies never come to an end, they are new every morning, great is your faithfulness.\n\nHe wasn't describing a good season. He was remembering who God is in a terrible one.\n\nLet's pray. Lord, your mercies met us again this morning. Help us trust your word before we see how today turns out. Amen."),
      carryTheLoad(),
      closingPrayer("For every load", "Let's close in prayer. Father, you keep your word, and you know every load these men are carrying, even the ones no one else has been told about. Help us carry what's handed to us and keep what's trusted to us. Amen."),
    ],
  },
  {
    title: "He Waits for Us",
    day_offset: 3,
    air_time: "06:00",
    auto_publish: true,
    framing_minutes: 4,
    segments: [
      people("Urgent Needs", "Walt B. knee surgery · Lena M. job search", "Two urgent needs to close the week.\n\nWalt Brenner had knee surgery on Monday, and the family could use meals through next week. Lena Marsh lost her job at the end of last month and is looking for work in bookkeeping.\n\nIf you can take a meal or know of an opening, call the church office today."),
      prayer("For Walt's healing, Lena's provision", "Father, you know what Walt and Lena need before we ask. Heal Walt's knee and encourage his family. Open a door of work for Lena and meet her needs until it comes. Show each of us our part in it. Amen."),
      "elder_prayer",
      "bible_fact",
      leadership("Small reps, compounded", "Levered Workout", "Placeholder for a principle from Levered Workout.\n\nTwenty minutes of hard work a few times a week does more than one heroic Saturday. The same holds for prayer, for reading, and for time with your kids. Put the small reps on the calendar."),
      theology("The patience of God", ["Pink, Attributes of God, ch. 12", "Charnock, Existence and Attributes"], "Placeholder for a modern-English version of Pink's chapter on the patience of God, with Charnock on the same attribute.\n\nGod's patience isn't weakness, and it isn't indifference. He holds back judgment he has every right to bring. Every morning a sinner wakes up is a morning God has chosen to wait."),
      devotional("2 Pet 3:9 · Why he waits → prayer", "Peter says the Lord isn't slow as some count slowness. He's patient, not wishing that any should perish.\n\nThe God who has waited for you can help you wait for your son, your coworker, and the man who hasn't called you back.\n\nLet's pray. Lord, you've been patient with us beyond what we can count. Make us patient with the people you've given us. Amen."),
      brotherhood("Together This Week", "Ten early on Sunday · a hesed line", "One small thing to do together this week: get to church ten minutes early on Sunday, find another brother, and pray with him for one minute before the service.\n\nHere's your line to carry into the weekend. Hesed is the Old Testament's word for God's loyal, covenant love. He has kept hesed with us, so let's keep it with each other."),
      closingPrayer("To keep hesed", "Let's close in prayer. Lord, you've waited for us and kept your covenant love with us. Make us patient and loyal with one another this week, and bring us together again on Sunday. Amen."),
    ],
  },
];
