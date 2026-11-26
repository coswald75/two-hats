// Outbound mail sits behind Mailer so AgentMail can be swapped.
// While the church is mock data, the only legal recipient is TEST_EMAIL_TO.
import { withoutAiPrayer } from "./agent/speak.ts";
import { ESV_CLOSE, ESV_OPEN } from "./esv.ts";

export interface OutboundMail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(message: OutboundMail): Promise<{ id: string }>;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The configured sink address. Throws when it is missing or not a single plain address. */
export function fixedRecipient(value: string | undefined): string {
  const to = value?.trim() ?? "";
  if (!EMAIL.test(to)) throw new Error("test_email_missing");
  return to;
}

function sameAddress(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

/**
 * Sends only to `allowed`. A different `to` is refused and the inner mailer is not called.
 * Callers cannot pass a recipient from the transcript: leave `to` unset, or pass the fixed address.
 */
export async function deliverToFixedAddress(
  mailer: Mailer,
  allowed: string | undefined,
  message: { to?: string; subject: string; text: string },
): Promise<void> {
  const to = fixedRecipient(allowed);
  if (message.to !== undefined && !sameAddress(message.to, to)) throw new Error("recipient_not_allowed");
  await mailer.send({ to, subject: message.subject, text: message.text });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Drops an em dash, and replaces a prohibited network name if the model wrote one. ESV quotations are left as fetched. */
export function sanitizePlan(text: string): string {
  const blocks: string[] = [];
  const marked = new RegExp(`${escapeRegExp(ESV_OPEN)}([\\s\\S]*?)${escapeRegExp(ESV_CLOSE)}`, "g");
  const parked = text.replace(marked, (_match, inner: string) => {
    const token = `\u0001HOLD${blocks.length}\u0001`;
    blocks.push(inner);
    return token;
  });
  const cleaned = parked
    .replace(/[ \t]*\u2014[ \t]*/g, ", ")
    .replace(/\u2013/g, "-")
    .replace(/sovereign grace/gi, "your church");
  return withoutAiPrayer(cleaned).replace(/\u0001HOLD(\d+)\u0001/g, (_match, index: string) => blocks[Number(index)] ?? "");
}

export async function sendPlan(
  mailer: Mailer,
  testEmailTo: string | undefined,
  plan: { callerName: string; churchName: string; body: string },
): Promise<void> {
  const text = [
    "Draft DRIVER plan",
    `For: ${plan.callerName}`,
    `Church: ${plan.churchName}`,
    "This is preparation for a conversation, not counseling. Take it to your local church and its elders.",
    "",
    sanitizePlan(plan.body),
  ].join("\n");
  await deliverToFixedAddress(mailer, testEmailTo, {
    subject: `DRIVER plan for ${plan.callerName}`,
    text,
  });
}

export function agentMailRequest(inboxId: string, apiKey: string, message: OutboundMail): { url: string; init: RequestInit } {
  return {
    url: `https://api.agentmail.to/v0/inboxes/${encodeURIComponent(inboxId)}/messages/send`,
    init: {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
    },
  };
}

export class AgentMailMailer implements Mailer {
  apiKey: string;
  inboxId: string;
  fetchImpl: typeof fetch;

  constructor(apiKey: string, inboxId: string, fetchImpl: typeof fetch) {
    this.apiKey = apiKey;
    this.inboxId = inboxId;
    // Called as a free function: a Workers fetch called as this.fetchImpl() throws Illegal invocation.
    this.fetchImpl = (input: RequestInfo | URL, init?: RequestInit) => fetchImpl(input, init);
  }

  async send(message: OutboundMail): Promise<{ id: string }> {
    if (!this.apiKey || !this.inboxId) throw new Error("mail_not_configured");
    const request = agentMailRequest(this.inboxId, this.apiKey, message);
    const response = await this.fetchImpl(request.url, { ...request.init, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`agentmail_http_${response.status}`);
    let data: { message_id?: string } = {};
    try {
      data = (await response.json()) as { message_id?: string };
    } catch {
      data = {};
    }
    return { id: data.message_id ?? "" };
  }
}

/** Refuses any recipient other than the fixed address, then sends through the inner mailer. */
export class FixedAddressMailer implements Mailer {
  inner: Mailer;
  allowed: string;

  constructor(inner: Mailer, allowed: string) {
    this.inner = inner;
    this.allowed = allowed;
  }

  async send(message: OutboundMail): Promise<{ id: string }> {
    const to = fixedRecipient(this.allowed);
    if (!sameAddress(message.to, to)) throw new Error("recipient_not_allowed");
    return this.inner.send({ to, subject: message.subject, text: message.text });
  }
}

/** Emails the address on the caller record. The model never supplies `to`. */
export async function sendCallerNote(
  mailer: Mailer,
  callerEmail: string,
  note: { callerName: string; text: string },
): Promise<void> {
  const to = callerEmail.trim();
  if (!EMAIL.test(to)) throw new Error("caller_email_missing");
  const text = [
    "Notes from your Two Hats call",
    note.callerName ? `For: ${note.callerName}` : null,
    "This is a short recap, not a transcript, and not counseling. Take it to your local church and its elders.",
    "",
    sanitizePlan(note.text),
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
  await mailer.send({ to, subject: "Notes from your Two Hats call", text });
}

/** The caller's own inbox. This is not wrapped in the fixed test address. */
export function createCallerMailer(env: { AGENTMAIL_API_KEY?: string; AGENTMAIL_INBOX_ID?: string }, fetchImpl: typeof fetch = fetch): Mailer {
  if (!env.AGENTMAIL_API_KEY || !env.AGENTMAIL_INBOX_ID) throw new Error("mail_not_configured");
  return new AgentMailMailer(env.AGENTMAIL_API_KEY, env.AGENTMAIL_INBOX_ID, fetchImpl);
}

export function createMailer(
  env: { AGENTMAIL_API_KEY?: string; AGENTMAIL_INBOX_ID?: string; TEST_EMAIL_TO?: string },
  fetchImpl: typeof fetch = fetch,
): Mailer {
  const allowed = fixedRecipient(env.TEST_EMAIL_TO);
  if (!env.AGENTMAIL_API_KEY || !env.AGENTMAIL_INBOX_ID) throw new Error("mail_not_configured");
  return new FixedAddressMailer(new AgentMailMailer(env.AGENTMAIL_API_KEY, env.AGENTMAIL_INBOX_ID, fetchImpl), allowed);
}

/** A report the caller asked for, to the address the server chose. The model never supplies `to`. */
export async function sendReport(mailer: Mailer, to: string, report: { subject: string; callerName: string; body: string }): Promise<void> {
  const address = to.trim();
  if (!EMAIL.test(address)) throw new Error("report_email_missing");
  const text = [
    report.subject,
    report.callerName ? `For: ${report.callerName}` : null,
    "Preparation from Two Hats, not counseling. Take it to your local church and its elders.",
    "",
    sanitizePlan(report.body),
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
  await mailer.send({ to: address, subject: report.subject.slice(0, 120), text });
}

/**
 * The judge demo line's mailer. Every message is labeled as a Two Hats demo. The daily email cap is
 * checked before a report is queued (see the demo tools), not here, so the caller is told the truth.
 */
export class DemoMailer implements Mailer {
  inner: Mailer;
  label: string;
  /** When set, each send must be allowed by the daily cap first (texts, where the send is the first check). */
  admit?: () => Promise<boolean>;

  constructor(inner: Mailer, label: string, admit?: () => Promise<boolean>) {
    this.inner = inner;
    this.label = label;
    this.admit = admit;
  }

  async send(message: OutboundMail): Promise<{ id: string }> {
    if (!EMAIL.test(message.to.trim())) throw new Error("demo_email_missing");
    if (this.admit && !(await this.admit())) throw new Error("demo_email_limit");
    const subject = `[Two Hats demo] ${message.subject}`.slice(0, 140);
    return this.inner.send({ to: message.to.trim(), subject, text: `${this.label}\n\n${message.text}` });
  }
}

export function createDemoMailer(env: { AGENTMAIL_API_KEY?: string; AGENTMAIL_INBOX_ID?: string }, label: string, fetchImpl: typeof fetch = fetch, admit?: () => Promise<boolean>): Mailer {
  return new DemoMailer(createCallerMailer(env, fetchImpl), label, admit);
}
