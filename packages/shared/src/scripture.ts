// Scripture shown on the board is cited as ESV. A bare reference gets " (ESV)"; an existing cite is left as "(ESV)".

export function citeScripture(ref: string): string {
  const text = ref.trim();
  if (!text) return text;
  if (/\(\s*ESV\s*\)\s*$/i.test(text)) return text.replace(/\s*\(\s*ESV\s*\)\s*$/i, " (ESV)");
  return `${text} (ESV)`;
}
