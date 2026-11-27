// Connect a church list before the team step. Planning Center, a CSV export, or a spreadsheet.
import { useEffect, useState } from "preact/hooks";
import type { DatabaseConnection, DatabaseKind } from "./model";
import { databaseLabel, emptyDatabase } from "./model";
import {
  beginPlanningCenterSignIn,
  planningCenterRedirectUri,
  readPcoPending,
  savePcoSession,
} from "./planning-center";
import { guessMapping, peopleFromTable, readSpreadsheet, tableFromRows, parseCsv, type ColumnMapping } from "./spreadsheet";
import { ErrorText } from "../ErrorText";

const FIELDS: [keyof ColumnMapping, string][] = [
  ["firstName", "First name column"],
  ["lastName", "Last name column"],
  ["name", "Full name column"],
  ["birthday", "Birthdate column"],
  ["anniversary", "Anniversary column"],
  ["household", "Household column"],
  ["spouse", "Spouse column"],
  ["children", "Children column"],
  ["childFlag", "Child column"],
];

/** demo: the open demo's walk-through. Planning Center sign-in and Google Sheets stay off; uploads read in this browser only. */
export function DatabaseSection({ database, onChange, locked = false, demo = false }: { database: DatabaseConnection; onChange: (next: DatabaseConnection) => void; locked?: boolean; demo?: boolean }) {
  const [clientId, setClientId] = useState<string | null | "loading">("loading");
  const [authorizeHref, setAuthorizeHref] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (locked || demo) {
      setClientId(null);
      return;
    }
    let cancel = false;
    fetch("/api/onboarding/config")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        if (cancel) return;
        const record = body && typeof body === "object" ? body as { pco_client_id?: unknown } : null;
        setClientId(typeof record?.pco_client_id === "string" && record.pco_client_id ? record.pco_client_id : null);
      })
      .catch(() => {
        if (!cancel) setClientId(null);
      });
    return () => {
      cancel = true;
    };
  }, [locked, demo]);

  useEffect(() => {
    if (locked) return;
    if (database.kind !== "planning-center" || clientId !== null || database.status === "coming-soon") return;
    onChange({ ...database, status: "coming-soon", directory: [], label: "Made-up sample church list" });
  }, [locked, clientId, database, onChange]);

  useEffect(() => {
    if (locked || database.kind !== "planning-center" || typeof clientId !== "string") {
      setAuthorizeHref(null);
      return;
    }
    let cancel = false;
    beginPlanningCenterSignIn(clientId).then((href) => {
      if (!cancel) setAuthorizeHref(href);
    });
    return () => {
      cancel = true;
    };
  }, [locked, database.kind, clientId]);

  useEffect(() => {
    if (locked) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) return;
    const pending = readPcoPending();
    window.history.replaceState(null, "", window.location.pathname);
    if (!pending || pending.state !== state) {
      setError("That Planning Center return didn't match this browser. Try Connect Planning Center again.");
      return;
    }
    void finishSignIn(code, pending.verifier);
  }, [locked]);

  async function finishSignIn(code: string, verifier: string) {
    if (locked) return;
    setError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/onboarding/planning-center/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ grant: "authorization_code", code, code_verifier: verifier, redirect_uri: planningCenterRedirectUri() }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string; access_token?: string; refresh_token?: string; expires_at?: number } | null;
      if (!response.ok || !body?.access_token || !body.refresh_token || typeof body.expires_at !== "number") {
        throw new Error(body?.error ?? "Planning Center did not sign you in. Try again.");
      }
      savePcoSession({ accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: body.expires_at });
      onChange({ ...emptyDatabase(), kind: "planning-center", status: "connected", label: "Planning Center" });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Planning Center did not sign you in. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function choose(kind: DatabaseKind) {
    if (locked) return;
    setError(null);
    onChange({
      ...emptyDatabase(),
      kind,
      label: kind === "planning-center" && clientId === null ? "Made-up sample church list" : databaseLabel(kind),
      status: kind === "planning-center" && clientId === null ? "coming-soon" : "idle",
    });
  }

  async function adopt(table: { headers: string[]; rows: string[][] }, fileName: string) {
    if (!table.headers.length) throw new Error("That file has no header row.");
    const guessed = guessMapping(table.headers);
    const next: DatabaseConnection = {
      ...database,
      fileName,
      headers: table.headers,
      rows: table.rows.slice(0, 500),
      mapping: guessed.mapping,
      sheetUrl: database.sheetUrl,
    };
    if (!guessed.complete) {
      onChange({ ...next, status: "needs-mapping", directory: [] });
      return;
    }
    onChange({ ...next, status: "connected", directory: peopleFromTable({ headers: next.headers, rows: next.rows }, guessed.mapping) });
  }

  async function onFile(file: File) {
    if (locked) return;
    setError(null);
    setBusy(true);
    try {
      await adopt(await readSpreadsheet(file), file.name);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That file could not be read.");
    } finally {
      setBusy(false);
    }
  }

  function applyMapping() {
    setError(null);
    try {
      const directory = peopleFromTable({ headers: database.headers, rows: database.rows }, database.mapping);
      if (!directory.length) throw new Error("No people were found with that mapping.");
      onChange({ ...database, status: "connected", directory });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That mapping didn't work.");
    }
  }

  async function readSheet() {
    if (locked) return;
    if (demo) {
      setError(null);
      setNote("Demo: on a real church, Two Hats reads a shared Google Sheet here. In the demo, download the sheet as CSV and upload it above, or use the sample list.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/onboarding/sheet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: database.sheetUrl.trim() }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string; csv?: string } | null;
      if (!response.ok || typeof body?.csv !== "string") throw new Error(body?.error ?? "We could not read that sheet. Download it as CSV and upload it here.");
      await adopt(tableFromRows(parseCsv(body.csv)), "Google Sheet");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "We could not read that sheet. Download it as CSV and upload it here.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset class="ob-fact">
      <legend>Connect your church database</legend>
      <p class="details">Do this before you name the team, so the lookup uses your list. If you skip it, the demo uses sample data.</p>
      <div class="ob-choice">
        <label><input type="radio" name="database" checked={database.kind === "sample"} onChange={() => choose("sample")} /> Use sample data for now</label>
        <label><input type="radio" name="database" checked={database.kind === "planning-center"} onChange={() => choose("planning-center")} /> Planning Center</label>
        <label><input type="radio" name="database" checked={database.kind === "pco-csv"} onChange={() => choose("pco-csv")} /> Upload a Planning Center export (CSV)</label>
        <label><input type="radio" name="database" checked={database.kind === "spreadsheet"} onChange={() => choose("spreadsheet")} /> Upload a spreadsheet</label>
        <label><input type="radio" name="database" checked={database.kind === "other-csv"} onChange={() => choose("other-csv")} /> Other CRM (Breeze, Church Community Builder, etc.)</label>
      </div>

      {database.kind === "planning-center" && (
        <div>
          <p>Sign in to Planning Center and click Allow. No API keys needed.</p>
          {clientId === "loading" && <p class="details">Checking whether Planning Center is set up.</p>}
          {typeof clientId === "string" && authorizeHref && (
            <p class="ob-nav"><a class="button" href={authorizeHref}>Connect Planning Center</a></p>
          )}
          {clientId === null && (
            <>
              <p class="ob-nav"><button type="button" class="primary" disabled={busy}>Connect Planning Center</button></p>
              <p class="notice" role="status">{demo ? "Demo: on a real church, this opens Planning Center's sign-in, and the lookup uses your people there. The demo uses the made-up sample church list." : "Coming soon. This demo uses sample data."}</p>
            </>
          )}
          {database.status === "connected" && <p class="details">Planning Center is connected for this browser session. The team lookup will use it.</p>}
        </div>
      )}

      {database.kind === "pco-csv" && (
        <CsvSource
          label="Planning Center export"
          help="People > Actions > Import & Export CSV > Start Export. You need to be a Manager, or have the Can export CSVs and reports permission."
          accept=".csv,text/csv"
          busy={busy}
          onFile={onFile}
        />
      )}

      {database.kind === "spreadsheet" && (
        <div>
          <p class="details">For a church that keeps its people in a spreadsheet. CSV or Excel, or a Google Sheets link.</p>
          <p class="ob-nav"><a href="/onboarding/church-database-template.csv" download>Download the template</a></p>
          <CsvSource label="Spreadsheet file" help="Use the template columns, or match your own columns below." accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" busy={busy} onFile={onFile} />
          <label class="field">
            <span>Google Sheets link</span>
            <input value={database.sheetUrl} inputMode="url" placeholder="https://docs.google.com/spreadsheets/" maxLength={1000} onInput={(event) => onChange({ ...database, sheetUrl: event.currentTarget.value })} />
          </label>
          <p class="ob-nav"><button type="button" class="quiet" disabled={busy || !database.sheetUrl.trim()} onClick={() => void readSheet()}>Read the sheet</button></p>
        </div>
      )}

      {database.kind === "other-csv" && (
        <CsvSource
          label="Church CSV"
          help="Export your people as CSV and upload it here. Breeze, Church Community Builder, and other lists use this same upload."
          accept=".csv,text/csv"
          busy={busy}
          onFile={onFile}
        />
      )}

      {note && <p class="notice" role="status">{note}</p>}
      {database.fileName && <p class="details">File: {database.fileName}</p>}
      {database.status === "connected" && database.directory.length > 0 && (
        <p class="notice" role="status">Read {database.directory.length} {database.directory.length === 1 ? "person" : "people"} from {database.label}. The team lookup will use this list.</p>
      )}
      {database.status === "needs-mapping" && (
        <div>
          <p class="details">We could not tell which column is the name. Match each field to a column. Birthdate, anniversary, spouse, and children are optional.</p>
          <div class="ob-map">
            {FIELDS.map(([key, label]) => (
              <label class="field" key={key}>
                <span>{label}</span>
                <select value={database.mapping[key]} onChange={(event) => onChange({ ...database, mapping: { ...database.mapping, [key]: event.currentTarget.value } })}>
                  <option value="">Not in this file</option>
                  {database.headers.map((header) => <option value={header} key={header}>{header}</option>)}
                </select>
              </label>
            ))}
          </div>
          <p class="ob-nav"><button type="button" class="primary" onClick={applyMapping}>Use these columns</button></p>
        </div>
      )}
      {error && <ErrorText text={error} />}
    </fieldset>
  );
}

function CsvSource({ label, help, accept, busy, onFile }: { label: string; help: string; accept: string; busy: boolean; onFile: (file: File) => void }) {
  return (
    <label class="field ob-file">
      <span>{label}</span>
      <span class="details">{help}</span>
      <input
        type="file"
        accept={accept}
        disabled={busy}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}
