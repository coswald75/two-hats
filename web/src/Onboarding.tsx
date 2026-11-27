// Dev intake for a senior pastor. Five steps, sample data, saved on this browser.
// Routes: /onboarding, /onboarding/team, /onboarding/matches, /onboarding/elders, /onboarding/season, /onboarding/review.
import type { CrmConnector, CrmPerson } from "./onboarding/crm";
import { directoryConnector, formatCrmDate, fullName, kidsLabel, mockCrm, wifeLabel } from "./onboarding/crm";
import { DatabaseSection } from "./onboarding/DatabaseSection";
import { PlanningCenterConnector, browserPlanningCenter, readPcoSession } from "./onboarding/planning-center";
import type { ElderAnswers, FactChoice, FileStub, ManReview, OnboardingDraft, StepId } from "./onboarding/model";
import { BackLink } from "./Brand";
import {
  SIZE_RANGES,
  ONBOARDING_STEPS,
  SEASON_ITEMS,
  clearStoredDraft,
  declineGuy,
  elderFor,
  eldersReady,
  emptyDraft,
  freshReview,
  hasProgress,
  isKnownOnboardingPath,
  loadDraft,
  matchesReady,
  namedTeam,
  saveDraft,
  selectGuy,
  sizeLabel,
  stepFromPath,
  stepIndex,
  teamKey,
} from "./onboarding/model";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import "./onboarding/onboarding.css";
import { ErrorText } from "./ErrorText";

const MAX_MEN = 24;

/** The intake is a preview until it is saved to the church record. */
export const ONBOARDING_LOCKED = true;

function filesOf(list: FileList | null): FileStub[] {
  return [...(list ?? [])].map((file) => ({ name: file.name, size: file.size, type: file.type }));
}

function personById(directory: CrmPerson[], id: string | null): CrmPerson | null {
  return id ? directory.find((person) => person.id === id) ?? null : null;
}

function touch(draft: OnboardingDraft, furthest?: StepId): OnboardingDraft {
  const next = furthest && stepIndex(furthest) > stepIndex(draft.furthest) ? furthest : draft.furthest;
  return { ...draft, furthest: next, updatedAt: new Date().toISOString(), finishedAt: null };
}

export function Onboarding({ pathname, go, connector = mockCrm, demo = false }: { pathname: string; go: (path: string) => void; connector?: CrmConnector; demo?: boolean }) {
  // The open demo can walk the whole intake on the sample church list: it lives in this browser only.
  const locked = ONBOARDING_LOCKED && !demo;
  const [draft, setDraft] = useState<OnboardingDraft>(() => loadDraft());
  const [pulling, setPulling] = useState(false);
  const [pullError, setPullError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const step = stepFromPath(pathname);

  useEffect(() => {
    if (!draft.updatedAt && !hasProgress(draft)) clearStoredDraft();
    else saveDraft(draft);
  }, [draft]);

  useEffect(() => {
    if (!isKnownOnboardingPath(pathname)) go("/onboarding");
  }, [pathname, go]);

  const preview = useRef<HTMLFieldSetElement>(null);
  useLayoutEffect(() => {
    if (!locked) return;
    const root = preview.current;
    if (!root) return;
    root.querySelectorAll("input, textarea, select, button").forEach((el) => el.setAttribute("disabled", ""));
  });

  const jump = (id: StepId) => {
    const target = ONBOARDING_STEPS.find((item) => item.id === id)!;
    go(target.path);
    setConfirmClear(false);
  };

  const clear = () => {
    clearStoredDraft();
    setDraft(emptyDraft());
    setPullError(null);
    setConfirmClear(false);
    go("/onboarding");
  };

  return (
    <div class={locked ? "onboarding ob-locked" : "onboarding"}>
      {step !== "church" && <BackLink to="/onboarding" label="Onboarding" go={go} />}
      {locked ? (
        <div class="ob-soon-banner" role="status">
          <p class="ob-soon-kicker">Not open yet</p>
          <p>Onboarding isn't open yet. You can look around, but you can't enter anything.</p>
        </div>
      ) : (
        <div class="ob-soon-banner" role="status">
          <p class="ob-soon-kicker">Demo walk-through</p>
          <p>Try the whole setup with a made-up church list. What you type stays in this browser. Nothing is sent or saved to Two Hats.</p>
        </div>
      )}
      <ol class="ob-steps" aria-label="Onboarding steps">
        {ONBOARDING_STEPS.map((item, index) => {
          const reachable = locked || index <= stepIndex(draft.furthest);
          return (
            <li class={item.id === step ? "current" : undefined} key={item.id}>
              {reachable ? (
                <a href={item.path} aria-current={item.id === step ? "step" : undefined} onClick={(event) => { event.preventDefault(); jump(item.id); }}>
                  <span class="ob-num">{index + 1}</span>
                  {item.label}
                </a>
              ) : (
                <span><span class="ob-num">{index + 1}</span>{item.label}</span>
              )}
            </li>
          );
        })}
      </ol>
      <div class="ob-stage">
        <fieldset class="ob-preview" disabled={locked} ref={preview}>
          {step === "church" && <ChurchStep draft={draft} setDraft={setDraft} locked={locked} demo={demo} onContinue={() => jump("team")} />}
          {step === "team" && (
            <TeamStep
              draft={draft}
              setDraft={setDraft}
              pulling={pulling}
              pullError={pullError}
              onBack={() => jump("church")}
              onLookup={() => lookup(locked, draft, setDraft, setPulling, setPullError, activeConnector(draft, connector), () => jump("matches"))}
            />
          )}
          {step === "matches" && <MatchesStep draft={draft} setDraft={setDraft} onBack={() => jump("team")} onContinue={() => jump("elders")} onLookup={() => jump("team")} />}
          {step === "elders" && <EldersStep draft={draft} setDraft={setDraft} onBack={() => jump("matches")} onContinue={() => jump("season")} />}
          {step === "season" && <SeasonStep draft={draft} setDraft={setDraft} onBack={() => jump("elders")} onContinue={() => jump("review")} />}
          {step === "review" && <ReviewStep draft={draft} setDraft={setDraft} confirmClear={confirmClear} setConfirmClear={setConfirmClear} onBack={() => jump("season")} onClear={clear} />}
        </fieldset>
      </div>
    </div>
  );
}

function Frame({ step, lede, children }: { step: StepId; lede: string; children: ComponentChildren }) {
  const index = stepIndex(step);
  const title = ONBOARDING_STEPS[index]!.title;
  return (
    <>
      <header class="page-head">
        <p class="eyebrow">Step {index + 1} of {ONBOARDING_STEPS.length}</p>
        <h1>{title}</h1>
        <hr class="rule" />
        <p class="intro">{lede}</p>
      </header>
      {children}
    </>
  );
}

function Resume({ draft }: { draft: OnboardingDraft }) {
  if (!hasProgress(draft) || draft.furthest === "church") return null;
  const target = ONBOARDING_STEPS.find((item) => item.id === draft.furthest)!;
  return (
    <p class="notice ob-resume">
      {draft.finishedAt ? "This intake is already finished on this browser. " : "Welcome back. Your answers from this browser are filled in. "}
      <a href={target.path}>{draft.finishedAt ? "See the summary" : "Continue where you left off"}</a>
    </p>
  );
}

function ChurchStep({ draft, setDraft, onContinue, locked, demo }: { draft: OnboardingDraft; setDraft: (next: OnboardingDraft | ((current: OnboardingDraft) => OnboardingDraft)) => void; onContinue: () => void; locked: boolean; demo: boolean }) {
  const church = draft.church;
  const setChurch = (patch: Partial<typeof church>) => setDraft(touch({ ...draft, church: { ...church, ...patch } }, "church"));
  const ready = church.name.trim().length > 0;
  const submit = (event: Event) => {
    event.preventDefault();
    if (!ready) return;
    setDraft(touch(draft, "team"));
    onContinue();
  };
  return (
    <Frame step="church" lede="A few questions about the church, then the men on your team. You can leave and come back.">
      <Resume draft={draft} />
      <form onSubmit={submit}>
        <label class="field">
          <span>Church name</span>
          <input value={church.name} maxLength={160} required onInput={(event) => setChurch({ name: event.currentTarget.value })} />
        </label>
        <label class="field">
          <span>Website</span>
          <input value={church.website} inputMode="url" placeholder="https://" maxLength={300} onInput={(event) => setChurch({ website: event.currentTarget.value })} />
        </label>
        <label class="field">
          <span>Denomination or network (optional)</span>
          <span class="details">Leave this blank if you would rather not say.</span>
          <input value={church.network} maxLength={160} onInput={(event) => setChurch({ network: event.currentTarget.value })} />
        </label>
        <label class="field">
          <span>Worship service times</span>
          <input value={church.serviceTimes} placeholder="Sundays at 9:00 and 10:45 AM" maxLength={200} onInput={(event) => setChurch({ serviceTimes: event.currentTarget.value })} />
        </label>
        <label class="field">
          <span>Church size</span>
          <select value={church.sizeRange} onChange={(event) => setChurch({ sizeRange: event.currentTarget.value as typeof church.sizeRange })}>
            <option value="">Select a range</option>
            {SIZE_RANGES.map((range) => <option value={range.value} key={range.value}>{range.label}</option>)}
          </select>
        </label>
        <FilePicker
          label="Member handbook or membership documents"
          help="PDF or Word is fine. The file name stays on this browser. Nothing is uploaded."
          multiple
          files={church.handbook}
          onAdd={(files) => setChurch({ handbook: [...church.handbook, ...files] })}
          onRemove={(index) => setChurch({ handbook: church.handbook.filter((_, i) => i !== index) })}
        />
        <FilePicker
          label="Anything else we could read to understand your church better"
          help="Upload a bulletin, a vision paper, or whatever else would help. You can add links below too."
          multiple
          files={church.extraFiles}
          onAdd={(files) => setChurch({ extraFiles: [...church.extraFiles, ...files] })}
          onRemove={(index) => setChurch({ extraFiles: church.extraFiles.filter((_, i) => i !== index) })}
        />
        <fieldset class="ob-fact">
          <legend>Links</legend>
          {church.extraLinks.map((link, index) => (
            <label class="field" key={index}>
              <span>{church.extraLinks.length > 1 ? `Link ${index + 1}` : "Link"}</span>
              <input value={link} inputMode="url" placeholder="https://" maxLength={500} onInput={(event) => {
                const extraLinks = church.extraLinks.map((item, i) => i === index ? event.currentTarget.value : item);
                setChurch({ extraLinks });
              }} />
            </label>
          ))}
          <div class="ob-nav">
            <button type="button" class="quiet" onClick={() => setChurch({ extraLinks: [...church.extraLinks, ""] })}>Add another link</button>
            {church.extraLinks.length > 1 && (
              <button type="button" class="quiet" onClick={() => setChurch({ extraLinks: church.extraLinks.slice(0, -1) })}>Remove last link</button>
            )}
          </div>
        </fieldset>
        <fieldset class="ob-fact">
          <legend>Statement of faith</legend>
          <p class="details">Upload a file, paste the text, or add a link.</p>
          <div class="ob-choice">
            <label><input type="radio" name="faith-mode" checked={church.faithMode === "paste"} onChange={() => setChurch({ faithMode: "paste" })} /> Paste the text</label>
            <label><input type="radio" name="faith-mode" checked={church.faithMode === "upload"} onChange={() => setChurch({ faithMode: "upload" })} /> Upload a file</label>
            <label><input type="radio" name="faith-mode" checked={church.faithMode === "link"} onChange={() => setChurch({ faithMode: "link" })} /> Add a link</label>
          </div>
          {church.faithMode === "paste" && (
            <label class="field">
              <span>Statement of faith</span>
              <textarea rows={6} maxLength={20000} value={church.faithText} onInput={(event) => setChurch({ faithText: event.currentTarget.value })} />
            </label>
          )}
          {church.faithMode === "upload" && (
            <FilePicker
              label="Statement of faith file"
              files={church.faithFile ? [church.faithFile] : []}
              onAdd={(files) => setChurch({ faithFile: files[0] ?? null })}
              onRemove={() => setChurch({ faithFile: null })}
            />
          )}
          {church.faithMode === "link" && (
            <label class="field">
              <span>Statement of faith link</span>
              <input value={church.faithUrl} inputMode="url" placeholder="https://" maxLength={500} onInput={(event) => setChurch({ faithUrl: event.currentTarget.value })} />
            </label>
          )}
        </fieldset>
        <DatabaseSection locked={locked} demo={demo} database={draft.database} onChange={(database) => setDraft((current) => touch({ ...current, database }))} />
        {!ready && <p class="details">Add a church name to continue.</p>}
        <div class="ob-nav">
          <button class="primary" disabled={!ready}>Continue</button>
        </div>
      </form>
    </Frame>
  );
}

function FilePicker({ label, help, files, multiple, onAdd, onRemove }: { label: string; help?: string; files: FileStub[]; multiple?: boolean; onAdd: (files: FileStub[]) => void; onRemove: (index: number) => void }) {
  return (
    <>
      <label class="field ob-file">
        <span>{label}</span>
        {help && <span class="details">{help}</span>}
        <input
          type="file"
          multiple={multiple}
          onChange={(event) => {
            onAdd(filesOf(event.currentTarget.files));
            event.currentTarget.value = "";
          }}
        />
      </label>
      {files.length > 0 && (
        <ul class="ob-files">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`}>
              <span>{file.name}</span>
              <button type="button" class="text-link" onClick={() => onRemove(index)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function TeamStep({ draft, setDraft, pulling, pullError, onBack, onLookup }: {
  draft: OnboardingDraft;
  setDraft: (next: OnboardingDraft) => void;
  pulling: boolean;
  pullError: string | null;
  onBack: () => void;
  onLookup: () => void;
}) {
  const ready = namedTeam(draft.team).length > 0;
  const setTeam = (team: OnboardingDraft["team"]) => setDraft(touch({ ...draft, team }));
  const submit = (event: Event) => {
    event.preventDefault();
    if (!ready || pulling) return;
    onLookup();
  };
  return (
    <Frame step="team" lede="Name the guys on your team.">
      <p class="details">Add each elder or pastor who should be on the board. A first and last name is enough. {draft.database.directory.length ? `Continuing looks them up in ${draft.database.label}.` : draft.database.status === "connected" && draft.database.kind === "planning-center" ? "Continuing looks them up in Planning Center." : "Continuing looks them up in the sample church database."}</p>
      <form onSubmit={submit}>
        {draft.team.map((man, index) => (
          <div class="ob-name-row" key={man.id}>
            <label class="field">
              <span>{`Man ${index + 1}`}</span>
              <input aria-label={`Man ${index + 1} name`} value={man.name} maxLength={120} onInput={(event) => setTeam(draft.team.map((row) => row.id === man.id ? { ...row, name: event.currentTarget.value } : row))} />
            </label>
            {draft.team.length > 1 && (
              <button type="button" class="quiet" onClick={() => setTeam(draft.team.filter((row) => row.id !== man.id))}>Remove</button>
            )}
          </div>
        ))}
        <div class="ob-add">
          <button
            type="button"
            class="quiet"
            disabled={draft.team.length >= MAX_MEN}
            onClick={() => setTeam([...draft.team, { id: `man-${crypto.randomUUID()}`, name: "" }])}
          >
            Add another man
          </button>
        </div>
        {!ready && <p class="details">Add at least one name to look them up.</p>}
        {pullError && <ErrorText text={pullError} />}
        {pulling && <p class="notice" role="status">Looking them up.</p>}
        <div class="ob-nav">
          <button type="button" class="quiet" onClick={onBack}>Back</button>
          <button class="primary" disabled={!ready || pulling}>{pulling ? "Looking them up" : "Look up these men"}</button>
        </div>
      </form>
    </Frame>
  );
}

async function lookup(
  locked: boolean,
  draft: OnboardingDraft,
  setDraft: (next: OnboardingDraft) => void,
  setPulling: (value: boolean) => void,
  setPullError: (value: string | null) => void,
  connector: CrmConnector,
  done: () => void,
) {
  if (locked) return;
  const men = namedTeam(draft.team);
  setPulling(true);
  setPullError(null);
  try {
    const crm = await connector.matchPeople(men.map((man) => man.name.trim()));
    const reviews = men.map((man, index) => {
      const found = crm.matches[index];
      const prior = draft.reviews.find((review) => review.localId === man.id && review.query.trim().toLowerCase() === man.name.trim().toLowerCase());
      if (prior && prior.guySourceId === (found?.record?.id ?? null)) return { ...prior, query: man.name.trim() };
      return freshReview(man.id, man.name.trim(), found?.record ?? null);
    });
    setDraft(touch({ ...draft, crm, pulledKey: teamKey(draft.team), reviews }, "matches"));
    done();
  } catch {
    setPullError("The church database did not answer. Your names are saved. Try the lookup again.");
  } finally {
    setPulling(false);
  }
}

function MatchesStep({ draft, setDraft, onBack, onContinue, onLookup }: {
  draft: OnboardingDraft;
  setDraft: (next: OnboardingDraft) => void;
  onBack: () => void;
  onContinue: () => void;
  onLookup: () => void;
}) {
  const men = namedTeam(draft.team);
  const fresh = !!draft.crm && draft.pulledKey === teamKey(draft.team);
  const setReview = (next: ManReview) => setDraft(touch({ ...draft, reviews: draft.reviews.map((review) => review.localId === next.localId ? next : review) }));
  const submit = (event: Event) => {
    event.preventDefault();
    if (!matchesReady(draft)) return;
    setDraft(touch(draft, "elders"));
    onContinue();
  };
  return (
    <Frame step="matches" lede="Each name was checked against a made-up sample church list. Confirm the record, or say no and pick another match. Birthdays, anniversaries, and children's names come from that database. You do not type them.">
      {!men.length && (
        <p class="notice">Name the guys on your team before this step. <button type="button" class="text-link" onClick={onLookup}>Go to your team</button></p>
      )}
      {men.length > 0 && !fresh && (
        <p class="notice">Look up your team before checking matches. <button type="button" class="text-link" onClick={onLookup}>Go to your team</button></p>
      )}
      {fresh && draft.crm && (
        <form onSubmit={submit}>
          <p class="notice">{draft.crm.source === "mock" ? "These matches come from a made-up sample church list. On a real church, Planning Center, Breeze or a spreadsheet takes its place." : `${draft.crm.label}. These records came from the list you connected.`}</p>
          {men.map((man) => {
            const review = draft.reviews.find((row) => row.localId === man.id);
            return review ? <MatchCard key={man.id} review={review} directory={draft.crm!.directory} onChange={setReview} /> : null;
          })}
          {!matchesReady(draft) && <p class="details">Confirm each match, or say no and pick another, before you continue.</p>}
          <div class="ob-nav">
            <button type="button" class="quiet" onClick={onBack}>Back</button>
            <button class="primary" disabled={!matchesReady(draft)}>Continue</button>
          </div>
        </form>
      )}
    </Frame>
  );
}

function MatchCard({ review, directory, onChange }: { review: ManReview; directory: CrmPerson[]; onChange: (next: ManReview) => void }) {
  const person = personById(directory, review.guySourceId);
  return (
    <article class="ob-card" aria-label={`Match for ${review.query}`}>
      <p class="eyebrow">You typed</p>
      <h2>{review.query}</h2>
      {review.guyDeclined || !person ? (
        <>
          <p class="details">{review.guyDeclined ? "No database record kept for this man. Birthday, anniversary, wife, and children stay blank." : "No close record for this name."}</p>
          <Picker
            uid={`${review.localId}-guy`}
            open={!person && !review.guyDeclined}
            options={directory.map((item) => ({ id: item.id, label: fullName(item) }))}
            selectedId={null}
            onPick={(id) => onChange(selectGuy(review, id))}
            onDecline={() => onChange(declineGuy(review))}
          />
        </>
      ) : (
        <>
          <FactBlock
            uid={`${review.localId}-guy`}
            legend="Matched record"
            value={fullName(person)}
            confirmLabel="Is this the guy?"
            confirmed={review.guyConfirmed}
            onConfirm={(confirmed) => onChange({ ...review, guyConfirmed: confirmed, guyDeclined: false })}
            options={directory.filter((item) => item.id !== person.id).map((item) => ({ id: item.id, label: fullName(item) }))}
            onPick={(id) => onChange(selectGuy(review, id))}
            onDecline={() => onChange(declineGuy(review))}
          />
          <HouseholdFact
            review={review}
            directory={directory}
            fact="birthday"
            legend="Birthday"
            confirmLabel="This birthday is right"
            valueFor={(item) => formatCrmDate(item.birthday)}
            optionFor={(item) => `${formatCrmDate(item.birthday)}, ${fullName(item)}`}
            onChange={onChange}
          />
          <HouseholdFact
            review={review}
            directory={directory}
            fact="anniversary"
            legend="Anniversary"
            confirmLabel="This anniversary is right"
            valueFor={(item) => formatCrmDate(item.anniversary)}
            optionFor={(item) => `${formatCrmDate(item.anniversary)}, ${fullName(item)}`}
            onChange={onChange}
          />
          <HouseholdFact
            review={review}
            directory={directory}
            fact="wife"
            legend="Wife"
            confirmLabel={person.wife ? "Is this his wife?" : "No wife is on file"}
            valueFor={wifeLabel}
            optionFor={(item) => item.wife ? `${fullName(item.wife)}, listed under ${fullName(item)}` : `No wife on file, ${fullName(item)}`}
            onChange={onChange}
          />
          <HouseholdFact
            review={review}
            directory={directory}
            fact="kids"
            legend="Children"
            confirmLabel={person.kids.length ? "Are these his kids?" : "No children are on file"}
            valueFor={kidsLabel}
            optionFor={(item) => item.kids.length ? `${kidsLabel(item)}, listed under ${fullName(item)}` : `No children on file, ${fullName(item)}`}
            onChange={onChange}
          />
        </>
      )}
    </article>
  );
}

function HouseholdFact({ review, directory, fact, legend, confirmLabel, valueFor, optionFor, onChange }: {
  review: ManReview;
  directory: CrmPerson[];
  fact: "birthday" | "anniversary" | "wife" | "kids";
  legend: string;
  confirmLabel: string;
  valueFor: (person: CrmPerson) => string;
  optionFor: (person: CrmPerson) => string;
  onChange: (next: ManReview) => void;
}) {
  const choice = review[fact];
  const source = personById(directory, choice.sourceId);
  const guy = personById(directory, review.guySourceId);
  const setChoice = (next: FactChoice) => onChange({ ...review, [fact]: next });
  if (choice.declined || !source) {
    return (
      <fieldset class="ob-fact">
        <legend>{legend}</legend>
        <p class="ob-value">Set aside</p>
        <p class="details">No database value kept for this.</p>
        <Picker
          uid={`${review.localId}-${fact}`}
          options={directory.filter((item) => item.id !== review.guySourceId).map((item) => ({ id: item.id, label: optionFor(item) }))}
          selectedId={null}
          onPick={(id) => setChoice({ sourceId: id, confirmed: false, declined: false })}
          onDecline={() => setChoice({ sourceId: null, confirmed: false, declined: true })}
        />
      </fieldset>
    );
  }
  const label = fact === "wife" ? (source.wife ? "Is this his wife?" : "No wife is on file")
    : fact === "kids" ? (source.kids.length ? "Are these his kids?" : "No children are on file")
    : confirmLabel;
  return (
    <FactBlock
      uid={`${review.localId}-${fact}`}
      legend={legend}
      value={valueFor(source)}
      note={guy && source.id !== guy.id ? `From ${fullName(source)}'s record.` : undefined}
      confirmLabel={label}
      confirmed={choice.confirmed}
      onConfirm={(confirmed) => setChoice({ ...choice, confirmed, declined: false })}
      options={directory.filter((item) => item.id !== source.id).map((item) => ({ id: item.id, label: optionFor(item) }))}
      onPick={(id) => setChoice({ sourceId: id, confirmed: false, declined: false })}
      onDecline={() => setChoice({ sourceId: null, confirmed: false, declined: true })}
    />
  );
}

function FactBlock({ uid, legend, value, note, confirmLabel, confirmed, onConfirm, options, onPick, onDecline }: {
  uid: string;
  legend: string;
  value: string;
  note?: string;
  confirmLabel: string;
  confirmed: boolean;
  onConfirm: (confirmed: boolean) => void;
  options: { id: string; label: string }[];
  onPick: (id: string) => void;
  onDecline: () => void;
}) {
  return (
    <fieldset class="ob-fact">
      <legend>{legend}</legend>
      <p class="ob-value">{value}</p>
      {note && <p class="details">{note}</p>}
      <label class="ob-check">
        <input type="checkbox" checked={confirmed} onChange={(event) => onConfirm(event.currentTarget.checked)} />
        <span>{confirmLabel}</span>
      </label>
      <Picker uid={uid} options={options} selectedId={null} onPick={onPick} onDecline={onDecline} />
    </fieldset>
  );
}

function Picker({ uid, options, selectedId, onPick, onDecline, open }: {
  uid: string;
  options: { id: string; label: string }[];
  selectedId: string | null;
  onPick: (id: string) => void;
  onDecline: () => void;
  open?: boolean;
}) {
  return (
    <details class="ob-other" {...(open ? { open: true } : {})}>
      <summary>No, pick another match</summary>
      {options.map((option) => (
        <label class="ob-check" key={option.id}>
          <input type="radio" name={uid} checked={selectedId === option.id} onChange={() => onPick(option.id)} />
          <span>{option.label}</span>
        </label>
      ))}
      <label class="ob-check">
        <input type="radio" name={uid} checked={false} onChange={onDecline} />
        <span>None of these</span>
      </label>
    </details>
  );
}

function EldersStep({ draft, setDraft, onBack, onContinue }: {
  draft: OnboardingDraft;
  setDraft: (next: OnboardingDraft) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  const men = namedTeam(draft.team);
  const fresh = !!draft.crm && draft.pulledKey === teamKey(draft.team);
  const setElder = (next: ElderAnswers) => {
    const elders = men.map((man) => man.id === next.localId ? next : elderFor(draft, man.id));
    setDraft(touch({ ...draft, elders }));
  };
  const submit = (event: Event) => {
    event.preventDefault();
    if (!eldersReady(draft) || !fresh) return;
    setDraft(touch(draft, "season"));
    onContinue();
  };
  return (
    <Frame step="elders" lede="We want a sense of each guy's technical proficiency. We have tools for men who don't want to use an app. We prefer they use the app, but they don't have to.">
      {!fresh && <p class="notice">Look up your team before these questions. <button type="button" class="text-link" onClick={onBack}>Go back</button></p>}
      {fresh && (
        <form onSubmit={submit}>
          {men.map((man) => <ElderCard key={man.id} man={man} elder={elderFor(draft, man.id)} onChange={setElder} />)}
          <fieldset class="ob-card">
            <legend>Are any of the guys on your list men we should assume will not use the app?</legend>
            <div class="ob-choice">
              <label>
                <input type="radio" name="assume-not" checked={draft.assumeNot === "no"} onChange={() => setDraft(touch({ ...draft, assumeNot: "no", assumeNotIds: [] }))} />
                No
              </label>
              <label>
                <input type="radio" name="assume-not" checked={draft.assumeNot === "yes"} onChange={() => setDraft(touch({ ...draft, assumeNot: "yes" }))} />
                Yes
              </label>
            </div>
            {draft.assumeNot === "yes" && (
              <>
                <p class="details">Mark the men we should assume will not use the app.</p>
                {men.map((man) => (
                  <label class="ob-check" key={man.id}>
                    <input
                      type="checkbox"
                      checked={draft.assumeNotIds.includes(man.id)}
                      onChange={(event) => {
                        const assumeNotIds = event.currentTarget.checked
                          ? [...draft.assumeNotIds, man.id]
                          : draft.assumeNotIds.filter((id) => id !== man.id);
                        setDraft(touch({ ...draft, assumeNot: "yes", assumeNotIds }));
                      }}
                    />
                    <span>{man.name.trim()}</span>
                  </label>
                ))}
              </>
            )}
          </fieldset>
          {!eldersReady(draft) && <p class="details">Answer each man, and the question about the app, before you continue.</p>}
          <div class="ob-nav">
            <button type="button" class="quiet" onClick={onBack}>Back</button>
            <button class="primary" disabled={!eldersReady(draft)}>Continue</button>
          </div>
        </form>
      )}
    </Frame>
  );
}

function ElderCard({ man, elder, onChange }: { man: { id: string; name: string }; elder: ElderAnswers; onChange: (next: ElderAnswers) => void }) {
  const name = man.name.trim();
  return (
    <article class="ob-card" aria-label={name}>
      <h2>{name}</h2>
      <fieldset class="ob-fact">
        <legend>Comfort with technology</legend>
        <p class="details">1 is not comfortable. 5 is very comfortable.</p>
        <div class="ob-scale">
          {[1, 2, 3, 4, 5].map((score) => (
            <label key={score}>
              <input type="radio" name={`tech-${man.id}`} checked={elder.tech === score} onChange={() => onChange({ ...elder, tech: score })} />
              <span>{score}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <RadioRow legend="Will he use an app?" name={`app-${man.id}`} value={elder.app} options={[["yes", "Yes"], ["maybe", "Maybe"], ["assume-not", "Assume not"]]} onChange={(app) => onChange({ ...elder, app: app as ElderAnswers["app"] })} />
      <RadioRow legend="Does he listen to podcasts?" name={`pod-${man.id}`} value={elder.podcasts} options={[["yes", "Yes"], ["no", "No"], ["unsure", "Not sure"]]} onChange={(podcasts) => onChange({ ...elder, podcasts: podcasts as ElderAnswers["podcasts"] })} />
      <RadioRow legend="Preferred contact" name={`contact-${man.id}`} value={elder.contact} options={[["text", "Text"], ["email", "Email"], ["phone", "Phone call"]]} onChange={(contact) => onChange({ ...elder, contact: contact as ElderAnswers["contact"] })} />
    </article>
  );
}

function RadioRow({ legend, name, value, options, onChange }: { legend: string; name: string; value: string; options: [string, string][]; onChange: (value: string) => void }) {
  return (
    <fieldset class="ob-fact">
      <legend>{legend}</legend>
      <div class="ob-choice">
        {options.map(([option, label]) => (
          <label key={option}>
            <input type="radio" name={name} checked={value === option} onChange={() => onChange(option)} />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function SeasonStep({ draft, setDraft, onBack, onContinue }: {
  draft: OnboardingDraft;
  setDraft: (next: OnboardingDraft) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  const setSeason = (season: OnboardingDraft["season"]) => setDraft(touch({ ...draft, season }));
  const toggle = (id: (typeof SEASON_ITEMS)[number]["id"], on: boolean) => {
    const checked = on ? [...draft.season.checked, id] : draft.season.checked.filter((item) => item !== id);
    setSeason({ ...draft.season, checked });
  };
  const note = (id: (typeof SEASON_ITEMS)[number]["id"], text: string) => setSeason({ ...draft.season, notes: { ...draft.season.notes, [id]: text } });
  const submit = (event: Event) => {
    event.preventDefault();
    setDraft(touch(draft, "review"));
    onContinue();
  };
  return (
    <Frame step="season" lede="Check what is in front of your team. A short note is optional. This stays on this browser.">
      <form onSubmit={submit}>
        <ul class="ob-season">
          {SEASON_ITEMS.map((item) => {
            const on = draft.season.checked.includes(item.id);
            return (
              <li key={item.id}>
                <label class="ob-check">
                  <input type="checkbox" checked={on} onChange={(event) => toggle(item.id, event.currentTarget.checked)} />
                  <span>{item.label}</span>
                </label>
                {on && (
                  <label class="field">
                    <span>Notes (optional)</span>
                    <input aria-label={`${item.label} notes`} maxLength={280} value={draft.season.notes[item.id] ?? ""} onInput={(event) => note(item.id, event.currentTarget.value)} />
                  </label>
                )}
              </li>
            );
          })}
        </ul>
        <label class="field">
          <span>Anything else?</span>
          <textarea rows={3} maxLength={1000} value={draft.season.other} onInput={(event) => setSeason({ ...draft.season, other: event.currentTarget.value })} />
        </label>
        <div class="ob-nav">
          <button type="button" class="quiet" onClick={onBack}>Back</button>
          <button class="primary">Continue</button>
        </div>
      </form>
    </Frame>
  );
}

function ReviewStep({ draft, setDraft, confirmClear, setConfirmClear, onBack, onClear }: {
  draft: OnboardingDraft;
  setDraft: (next: OnboardingDraft) => void;
  confirmClear: boolean;
  setConfirmClear: (value: boolean) => void;
  onBack: () => void;
  onClear: () => void;
}) {
  const men = namedTeam(draft.team);
  const directory = draft.crm?.directory ?? [];
  const ready = matchesReady(draft) && eldersReady(draft);
  const finish = (event: Event) => {
    event.preventDefault();
    if (!ready) return;
    const finishedAt = new Date().toISOString();
    setDraft({ ...draft, finishedAt, updatedAt: finishedAt, furthest: "review" });
  };
  return (
    <Frame step="review" lede="Read this through before you finish. You can go back to any step. Finishing saves the intake on this browser. It does not send it anywhere.">
      {draft.finishedAt && <p class="notice" role="status">Saved on this browser. You can come back and edit it.</p>}
      <section class="ob-section" aria-label="Church summary">
        <h2>Church</h2>
        <dl class="ob-summary">
          <Summary term="Church name" value={draft.church.name.trim() || "Not given"} />
          <Summary term="Website" value={draft.church.website.trim() || "Not given"} />
          <Summary term="Denomination or network" value={draft.church.network.trim() || "Not given"} />
          <Summary term="Worship service times" value={draft.church.serviceTimes.trim() || "Not given"} />
          <Summary term="Church size" value={draft.church.sizeRange ? sizeLabel(draft.church.sizeRange) : "Not given"} />
          <Summary term="Handbook" value={fileList(draft.church.handbook)} />
          <Summary term="Other documents" value={fileList(draft.church.extraFiles)} />
          <Summary term="Links" value={draft.church.extraLinks.map((link) => link.trim()).filter(Boolean).join(", ") || "None added"} />
          <Summary term="Statement of faith" value={faithSummary(draft)} />
          <Summary term="Church database" value={databaseSummary(draft)} />
        </dl>
      </section>
      <section class="ob-section" aria-label="Team summary">
        <h2>Team</h2>
        {men.length === 0 && <p class="details">No men named yet.</p>}
        {men.map((man) => {
          const review = draft.reviews.find((row) => row.localId === man.id);
          const elder = draft.elders.find((row) => row.localId === man.id);
          return (
            <article class="ob-card" key={man.id} aria-label={`Summary for ${man.name.trim()}`}>
              <h2>{man.name.trim()}</h2>
              <dl class="ob-summary">
                <Summary term="Match" value={matchSummary(review, directory)} />
                <Summary term="Birthday" value={factSummary(review, "birthday", directory, (person) => formatCrmDate(person.birthday))} />
                <Summary term="Anniversary" value={factSummary(review, "anniversary", directory, (person) => formatCrmDate(person.anniversary))} />
                <Summary term="Wife" value={factSummary(review, "wife", directory, wifeLabel)} />
                <Summary term="Children" value={factSummary(review, "kids", directory, kidsLabel)} />
                <Summary term="Comfort with technology" value={elder?.tech ? `${elder.tech} of 5` : "Not answered"} />
                <Summary term="Will he use an app?" value={appLabel(elder?.app ?? "")} />
                <Summary term="Podcasts" value={podcastLabel(elder?.podcasts ?? "")} />
                <Summary term="Preferred contact" value={contactLabel(elder?.contact ?? "")} />
              </dl>
            </article>
          );
        })}
        <p class="details">
          {draft.assumeNot === "yes"
            ? `Assume these men will not use the app: ${men.filter((man) => draft.assumeNotIds.includes(man.id)).map((man) => man.name.trim()).join(", ") || "none marked"}.`
            : draft.assumeNot === "no"
              ? "No one on the list should be assumed to skip the app."
              : "The question about who will not use the app is not answered yet."}
        </p>
      </section>
      <section class="ob-section" aria-label="Season summary">
        <h2>Major decisions</h2>
        {draft.season.checked.length === 0 && !draft.season.other.trim() && <p class="details">Nothing marked.</p>}
        {draft.season.checked.length > 0 && (
          <ul class="ob-season-summary">
            {SEASON_ITEMS.filter((item) => draft.season.checked.includes(item.id)).map((item) => (
              <li key={item.id}>
                <p>{item.label}</p>
                {draft.season.notes[item.id]?.trim() && <p class="details">{draft.season.notes[item.id]}</p>}
              </li>
            ))}
          </ul>
        )}
        {draft.season.other.trim() && <p class="details">Anything else: {draft.season.other.trim()}</p>}
      </section>
      <form onSubmit={finish}>
        {!ready && <p class="details">Finish is ready once the matches and the elder questions are filled in.</p>}
        <div class="ob-nav">
          <button type="button" class="quiet" onClick={onBack}>Back</button>
          <button class="primary" disabled={!ready || !!draft.finishedAt}>{draft.finishedAt ? "Finished" : "Finish setup"}</button>
        </div>
      </form>
      <div class="ob-nav">
        {confirmClear ? (
          <>
            <p class="details">This clears the saved intake on this browser.</p>
            <button type="button" class="quiet" onClick={onClear}>Yes, clear it</button>
            <button type="button" class="quiet" onClick={() => setConfirmClear(false)}>Cancel</button>
          </>
        ) : (
          <button type="button" class="text-link" onClick={() => setConfirmClear(true)}>Clear this intake</button>
        )}
      </div>
    </Frame>
  );
}

function Summary({ term, value }: { term: string; value: string }) {
  return <div><dt>{term}</dt><dd>{value}</dd></div>;
}

function fileList(files: FileStub[]): string {
  return files.length ? files.map((file) => file.name).join(", ") : "None added";
}

function faithSummary(draft: OnboardingDraft): string {
  if (draft.church.faithMode === "upload") return draft.church.faithFile?.name ?? "No file added";
  if (draft.church.faithMode === "link") return draft.church.faithUrl.trim() || "No link added";
  const text = draft.church.faithText.trim();
  if (!text) return "Not given";
  return text.length > 280 ? `${text.slice(0, 280)}...` : text;
}

function databaseSummary(draft: OnboardingDraft): string {
  const database = draft.database;
  if (database.directory.length) return `${database.label} (${database.directory.length} ${database.directory.length === 1 ? "person" : "people"})`;
  if (database.kind === "planning-center" && database.status === "connected") return "Planning Center";
  if (database.kind === "planning-center") return "Planning Center is not connected yet. The demo uses sample data.";
  return "Sample data";
}

function activeConnector(draft: OnboardingDraft, fallback: CrmConnector): CrmConnector {
  if (draft.database.directory.length) return directoryConnector(draft.database.directory, draft.database.label, draft.database.kind);
  if (draft.database.kind === "planning-center" && draft.database.status === "connected") {
    const session = readPcoSession();
    if (session) return new PlanningCenterConnector(session, browserPlanningCenter);
  }
  return fallback;
}

function matchSummary(review: ManReview | undefined, directory: CrmPerson[]): string {
  if (!review) return "Not checked yet";
  if (review.guyDeclined) return "Set aside. No database record kept.";
  const person = personById(directory, review.guySourceId);
  if (!person) return "Not checked yet";
  return review.guyConfirmed ? `Confirmed ${fullName(person)}` : `${fullName(person)}, not confirmed yet`;
}

function factSummary(review: ManReview | undefined, fact: "birthday" | "anniversary" | "wife" | "kids", directory: CrmPerson[], valueFor: (person: CrmPerson) => string): string {
  if (!review || review.guyDeclined) return "Not kept";
  const choice = review[fact];
  if (choice.declined) return "Set aside";
  const source = personById(directory, choice.sourceId);
  if (!source) return "Not checked yet";
  const value = valueFor(source);
  const from = source.id === review.guySourceId ? "" : ` From ${fullName(source)}'s record.`;
  return `${choice.confirmed ? "Confirmed" : "Not confirmed yet"}: ${value}.${from}`;
}

function appLabel(value: ElderAnswers["app"] | ""): string {
  if (value === "yes") return "Yes";
  if (value === "maybe") return "Maybe";
  if (value === "assume-not") return "Assume not";
  return "Not answered";
}

function podcastLabel(value: ElderAnswers["podcasts"] | ""): string {
  if (value === "yes") return "Yes";
  if (value === "no") return "No";
  if (value === "unsure") return "Not sure";
  return "Not answered";
}

function contactLabel(value: ElderAnswers["contact"] | ""): string {
  if (value === "text") return "Text";
  if (value === "email") return "Email";
  if (value === "phone") return "Phone call";
  return "Not answered";
}
