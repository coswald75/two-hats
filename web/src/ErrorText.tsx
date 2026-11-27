// An error line, unless it's the open demo explaining that something is off there. Those read as a calm
// note: a judge who clicks Connect or Save in the demo should see why nothing happened, not a red alarm.

/** The demo's refusals all start with one of these (see web/worker/demo-open.ts). */
const DEMO_NOTE = /^(Demo:|That's turned off in the demo|.{0,80} isn't available in the demo|The demo board uses)/;

export const isDemoNote = (text: string | null | undefined): boolean => !!text && DEMO_NOTE.test(text);

export function ErrorText({ text, home = false }: { text: string; home?: boolean }) {
  if (isDemoNote(text)) return <p class={home ? "hb-status" : "notice"} role="status">{text}</p>;
  return <p class={home ? "hb-error" : "error"} role="alert">{text}</p>;
}
