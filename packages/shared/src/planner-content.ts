// Sample content for the podcast planner: a fake church's week, with placeholder scripts. Every person
// is made up. The theology segments are placeholder summaries, not quotations, standing in for
// modern-English versions of the public-domain sources they cite.

export type SegmentKind = "people" | "prayer" | "bible_fact" | "leadership" | "theology" | "devotional";

export interface PlannedSegment {
  kind: SegmentKind;
  label: string;
  title: string;
  chips: string[];
  minutes: number;
  script: string;
}

export interface PalaceRoom {
  number: number;
  /** The Bible exam section this room holds, A to J. */
  section: string;
  name: string;
}

/** A placeholder memory palace: one room per exam section, walked in order. */
export const PALACE_ROOMS: PalaceRoom[] = ["Front Porch", "Entry Hall", "Kitchen", "Dining Room", "Living Room", "Study", "Stairway", "Bedroom", "Attic", "Garden"].map((name, index) => ({
  number: index + 1,
  section: "ABCDEFGHIJ"[index]!,
  name,
}));

export interface BibleFact {
  id: string;
  /** Stand-ins: these facts aren't from the exam bank, so their sections only place them in a room. */
  section: string;
  /** Where in the room the fact sits, and the picture that holds it there. */
  spot: string;
  image: string;
  question: string;
  answer: string;
}

/** Stand-ins until these are seeded from the Bible exam bank. */
export const BIBLE_FACTS: BibleFact[] = [
  { id: "fact-1", section: "A", spot: "on the welcome mat", image: "lie sixty-six books, thirty-nine stacked on the left and twenty-seven on the right", question: "How many books are in the Bible?", answer: "Sixty-six: thirty-nine in the Old Testament and twenty-seven in the New." },
  { id: "fact-2", section: "B", spot: "on the coat rack", image: "hang five long scrolls, one for each book of the Pentateuch", question: "What are the first five books of the Bible called?", answer: "The Pentateuch: Genesis, Exodus, Leviticus, Numbers and Deuteronomy." },
  { id: "fact-3", section: "C", spot: "on the stove", image: "sit two stone tablets, still smoking from Mount Sinai", question: "Where did God give the Ten Commandments?", answer: "At Mount Sinai, as Exodus 19 and 20 record." },
  { id: "fact-4", section: "D", spot: "on the table", image: "stands Joshua in wet boots, fresh from crossing the Jordan", question: "Who led Israel across the Jordan into Canaan?", answer: "Joshua, after the death of Moses." },
  { id: "fact-5", section: "E", spot: "on the mantel", image: "sits a small model of Bethlehem with Micah's name carved into it", question: "Which prophet named Bethlehem as the Messiah's birthplace?", answer: "Micah, in Micah 5:2." },
  { id: "fact-6", section: "F", spot: "on the desk", image: "lie four open books: Matthew, Mark, Luke and John", question: "What are the four Gospels?", answer: "Matthew, Mark, Luke and John." },
  { id: "fact-7", section: "G", spot: "on the top step", image: "sits Paul, dictating a letter to Rome while Tertius writes it down", question: "Who wrote the letter to the Romans?", answer: "Paul, with Tertius writing it down, as Romans 16:22 notes." },
  { id: "fact-8", section: "H", spot: "on the nightstand", image: "rests a scroll marked Revelation, with sand from Patmos still on it", question: "What is the last book of the Bible?", answer: "Revelation, given to John on the island of Patmos." },
];

export const PALACE_REFRESHER_CHIP = "Palace refresher";

const PALACE_REFRESHER = "First, a quick word on the memory palace, also called the method of loci. You picture a building you know well and place each fact at a particular spot in it. To recall a fact, you walk back through the rooms in your mind. We use it because a place is easier to hold onto than a list, and it turns the Bible exam's ten sections into ten rooms you can walk on any drive.";

/** Episode 1 and every 10th episode after it, by overall episode number, remind listeners what the palace is. */
export function needsPalaceRefresher(episodeNumber: number) {
  return episodeNumber === 1 || (episodeNumber > 0 && episodeNumber % 10 === 0);
}

export function palaceRoom(section: string) {
  const room = PALACE_ROOMS.find((r) => r.section === section);
  if (!room) throw new Error(`The memory palace has no room for section ${section}.`);
  return room;
}

/** The spoken Bible Fact: the refresher when it's due, then the walk to the fact's spot in its room. */
export function bibleFactScript(fact: BibleFact, episodeNumber: number) {
  const room = palaceRoom(fact.section);
  const walk = [
    `Room ${room.number}, the ${room.name.toLowerCase()}: ${fact.spot} ${fact.image}.`,
    `That picture answers today's question. ${fact.question} ${fact.answer}`,
    "Walk back to that spot once more on the drive, then visit it again tomorrow.",
  ];
  return [...(needsPalaceRefresher(episodeNumber) ? [PALACE_REFRESHER] : []), ...walk].join("\n\n");
}

export function factSegment(fact: BibleFact, episodeNumber: number): PlannedSegment {
  const room = palaceRoom(fact.section);
  return {
    kind: "bible_fact",
    label: "Bible Fact",
    title: fact.question,
    chips: [`Room ${room.number} · ${room.name}`, ...(needsPalaceRefresher(episodeNumber) ? [PALACE_REFRESHER_CHIP] : [])],
    minutes: 2,
    script: bibleFactScript(fact, episodeNumber),
  };
}

export const WEEK_THEME = "The God Who Does Not Change";

const segment = (kind: SegmentKind, label: string, title: string, chips: string[], minutes: number, script: string): PlannedSegment => ({ kind, label, title, chips, minutes, script });
const people = (title: string, chip: string, minutes: number, script: string) => segment("people", "Our People", title, [chip], minutes, script);
const prayer = (title: string, minutes: number, script: string) => segment("prayer", "Prayer", title, [], minutes, script);
const leadership = (title: string, source: string, minutes: number, script: string) => segment("leadership", "Leadership", title, [source], minutes, script);
const theology = (title: string, chips: string[], minutes: number, script: string) => segment("theology", "Theology", title, chips, minutes, script);
const devotional = (title: string, reference: string, minutes: number, script: string) => segment("devotional", "Devotional", title, [reference], minutes, script);

export const PLANNED_EPISODES: { title: string; day_offset: number; air_time: string; auto_publish: boolean; segments: (PlannedSegment | "bible_fact")[] }[] = [
  {
    title: "God Needs Nothing",
    day_offset: 0,
    air_time: "06:00",
    auto_publish: false,
    segments: [
      people("Birthdays and anniversaries", "Birthdays · anniversaries", 5, "Good morning, men. Let's start with our own people this week.\n\nDave Turner turns fifty-one on Tuesday, so find him on Sunday and shake his hand. Ben and Grace Okafor mark twenty years of marriage on Thursday. Twenty years of keeping promises is worth a word of thanks from you.\n\nTom Reyes has a birthday on Saturday too. A short text costs you nothing, and he'll remember it."),
      prayer("For Dave, Ben and Grace, and Tom", 3, "Let's pray for them by name.\n\nFather, thank you for another year of Dave's life. Keep him strong in the work you've given him. Thank you for twenty years of Ben and Grace's marriage, and keep them tender toward each other. Give Tom a glad heart this week. Amen."),
      "bible_fact",
      leadership("Start with the one thing only you can do", "Lever", 5, "Placeholder for a principle from Lever.\n\nA man with two jobs can't do everything well. Each morning, ask which one task only you can do, and do that first. Hand the rest to someone who is ready to grow."),
      theology("God is complete in himself", ["Pink, Attributes of God, ch. 1", "Charnock, Existence and Attributes"], 6, "Placeholder for a modern-English version of Pink's chapter on the solitariness of God, with Charnock on God's existence.\n\nBefore there was a world, God lacked nothing. He didn't make us because he was lonely or short of help. That can sound cold until you see what it means: the God who needs nothing from you still chose to love you."),
      devotional("Serving a God who isn't short of help", "Acts 17:24–25", 4, "Paul tells the men of Athens that God isn't served by human hands, as though he needed anything. He gives us life and breath and everything else.\n\nSo your work today isn't propping God up. You get to serve the one who already holds you up.\n\nLet's pray. Lord, you need nothing from us, and you've given us everything. Let us work today as men who are held. Amen."),
    ],
  },
  {
    title: "He Does Not Change",
    day_offset: 1,
    air_time: "06:00",
    auto_publish: false,
    segments: [
      people("Servant Spotlight: Mike Alvarez", "Servant Spotlight", 5, "This week's Servant Spotlight is Mike Alvarez.\n\nMike has unlocked the building before the early service for three years, and most of you have never seen him do it. Last month he also fixed the nursery door on his own Saturday, without being asked.\n\nThat's the kind of faithfulness that never makes the announcements. So let's announce it."),
      prayer("For Mike and those who serve unseen", 3, "Father, thank you for Mike and for every man who serves where no one is looking. Keep them from growing tired, and let them know you see it all. Make us men who notice and give thanks. Amen."),
      "bible_fact",
      leadership("Keep a record of what you learn", "Commonplace", 5, "Placeholder for a principle from Commonplace.\n\nA leader who writes things down doesn't have to learn the same lesson twice. Keep one notebook. When a verse, a mistake or a good question stops you, put it there, and read back through it once a month."),
      theology("God's unchanging character", ["Pink, Attributes of God, ch. 7", "Charnock, Existence and Attributes"], 6, "Placeholder for a modern-English version of Pink's chapter on the immutability of God, with Charnock on the same attribute.\n\nGod doesn't improve, and he doesn't decline. He doesn't have good days and bad days. Everything else you depend on will shift at some point, which is why this truth carries so much weight on a hard morning."),
      devotional("No shadow of turning", "James 1:17", 4, "James calls God the Father of lights, with whom there is no variation or shadow due to change. The sun moves and shadows move with it, but God doesn't.\n\nWhatever he has promised you, he hasn't reconsidered overnight.\n\nLet's pray. Father, we change our minds and lose our nerve, and you don't. Steady us today on who you are. Amen."),
    ],
  },
  {
    title: "He Keeps His Word",
    day_offset: 2,
    air_time: "06:00",
    auto_publish: true,
    segments: [
      people("New members and guests", "New and prospective members · guest cards", 5, "Three names to know this week.\n\nThe Hollis family finished the membership class and will join on Sunday. Nate Pruitt has come to the class twice and has good questions. And we received a guest card from Carl and Joan Whitaker, who just moved here for work and sat near the back.\n\nLook for them. A name remembered does more than any welcome packet."),
      prayer("For the Hollises, Nate, and the Whitakers", 3, "Lord, thank you for bringing these people through our doors. Settle the Hollis family among us. Give Nate clear answers to honest questions. Help Carl and Joan find friends here quickly. Amen."),
      "bible_fact",
      leadership("Say the hard thing early", "Vesper", 5, "Placeholder for a principle from Vesper.\n\nA hard conversation rarely gets easier with time. If you've been rehearsing it on your drive, that's your sign. End the day by naming the one you've been avoiding, and have it this week."),
      theology("God's faithfulness to his promises", ["Pink, Attributes of God, ch. 10", "Charnock, Existence and Attributes"], 6, "Placeholder for a modern-English version of Pink's chapter on the faithfulness of God, with Charnock on God's truth.\n\nGod's faithfulness follows from what we heard yesterday. Because he doesn't change, his word doesn't expire. He has never needed to walk back a promise, and he won't begin with yours."),
      devotional("New every morning", "Lamentations 3:22–23", 4, "Jeremiah wrote this line with Jerusalem in ruins around him: his mercies never come to an end, they are new every morning, great is your faithfulness.\n\nHe wasn't describing a good season. He was remembering who God is in a terrible one.\n\nLet's pray. Lord, your mercies met us again this morning. Help us trust your word before we see how today turns out. Amen."),
    ],
  },
  {
    title: "He Waits for Us",
    day_offset: 3,
    air_time: "06:00",
    auto_publish: false,
    segments: [
      people("Urgent needs", "Urgent needs", 5, "Two urgent needs to close the week.\n\nWalt Brenner had knee surgery on Monday, and the family could use meals through next week. Lena Marsh lost her job at the end of last month and is looking for work in bookkeeping.\n\nIf you can take a meal or know of an opening, call the church office today."),
      prayer("For Walt and Lena", 3, "Father, you know what Walt and Lena need before we ask. Heal Walt's knee and encourage his family. Open a door of work for Lena and meet her needs until it comes. Show each of us our part in it. Amen."),
      "bible_fact",
      leadership("Train the body that carries the calling", "Levered Workout", 5, "Placeholder for a principle from Levered Workout.\n\nA tired man leads badly at home, at work and at church. Twenty minutes of hard work a few times a week is stewardship, not vanity. Put it on the calendar the same way you'd schedule a meeting."),
      theology("The patience of God", ["Pink, Attributes of God, ch. 12", "Charnock, Existence and Attributes"], 6, "Placeholder for a modern-English version of Pink's chapter on the patience of God, with Charnock on the same attribute.\n\nGod's patience isn't weakness, and it isn't indifference. He holds back judgment he has every right to bring. Every morning a sinner wakes up is a morning God has chosen to wait."),
      devotional("Why he hasn't come yet", "2 Peter 3:9", 4, "Peter says the Lord isn't slow as some count slowness. He's patient, not wishing that any should perish.\n\nThe God who has waited for you can help you wait for your son, your coworker, and the man who hasn't called you back.\n\nLet's pray. Lord, you've been patient with us beyond what we can count. Make us patient with the people you've given us. Amen."),
    ],
  },
];
