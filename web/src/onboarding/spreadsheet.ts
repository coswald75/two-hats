// Read a church list from CSV or the first sheet of an Excel file.
// Dates and children's names are taken from the file. The pastor does not type them.

import type { CrmPerson, CrmRelative } from "./crm";

export interface ColumnMapping {
  name: string;
  firstName: string;
  lastName: string;
  birthday: string;
  anniversary: string;
  household: string;
  spouse: string;
  children: string;
  childFlag: string;
}

export interface Table {
  headers: string[];
  rows: string[][];
}

export function emptyMapping(): ColumnMapping {
  return { name: "", firstName: "", lastName: "", birthday: "", anniversary: "", household: "", spouse: "", children: "", childFlag: "" };
}

const HEADER_ALIASES: Record<keyof ColumnMapping, string[]> = {
  name: ["name", "full name", "person", "person name"],
  firstName: ["first name", "firstname", "first", "given name"],
  lastName: ["last name", "lastname", "last", "surname", "family name"],
  birthday: ["birthdate", "birthday", "date of birth", "dob", "birth date"],
  anniversary: ["anniversary", "wedding anniversary", "anniversary date"],
  household: ["household", "household name", "household id", "family", "family id"],
  spouse: ["spouse", "spouse name", "wife", "husband", "partner"],
  children: ["children", "kids", "child names", "children names"],
  childFlag: ["child", "is child", "is_child"],
};

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const char = src[i]!;
    if (quoted) {
      if (char === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((item) => item.trim())) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some((item) => item.trim())) rows.push(row);
  return rows;
}

export function tableFromRows(rows: string[][]): Table {
  const [headerRow, ...body] = rows;
  if (!headerRow || headerRow.every((cell) => !cell.trim())) return { headers: [], rows: [] };
  const headers = headerRow.map((cell) => cell.trim());
  const width = headers.length;
  return {
    headers,
    rows: body.map((record) => Array.from({ length: width }, (_, index) => (record[index] ?? "").trim())).filter((record) => record.some(Boolean)),
  };
}

function headerKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Match known column titles. `complete` is false when the file has no name column we recognize. */
export function guessMapping(headers: string[]): { mapping: ColumnMapping; complete: boolean } {
  const mapping = emptyMapping();
  for (const header of headers) {
    const key = headerKey(header);
    for (const field of Object.keys(HEADER_ALIASES) as (keyof ColumnMapping)[]) {
      if (!mapping[field] && HEADER_ALIASES[field].includes(key)) mapping[field] = header;
    }
  }
  return { mapping, complete: Boolean(mapping.name || (mapping.firstName && mapping.lastName)) };
}

export function parseLooseDate(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) return packDate(iso[1]!, iso[2]!, iso[3]!);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(text);
  if (us) {
    let year = Number(us[3]);
    if (year < 100) year += year >= 30 ? 1900 : 2000;
    return packDate(String(year), us[1]!, us[2]!);
  }
  if (/^\d+(\.\d+)?$/.test(text)) return excelSerial(Number(text));
  return null;
}

function packDate(yearText: string, monthText: string, dayText: string): string | null {
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Excel's day count, for a birthday stored as a number in a spreadsheet. */
function excelSerial(serial: number): string | null {
  if (serial < 20000 || serial > 80000) return null;
  const adjusted = serial > 60 ? serial - 1 : serial;
  const date = new Date(Date.UTC(1899, 11, 31) + Math.round(adjusted) * 86_400_000);
  return packDate(String(date.getUTCFullYear()), String(date.getUTCMonth() + 1), String(date.getUTCDate()));
}

function isChildFlag(value: string): boolean {
  return /^(y|yes|true|1|child)$/i.test(value.trim());
}

function splitNames(value: string): string[] {
  return value.split(/[;|\n]/).map((part) => part.trim()).filter(Boolean);
}

function splitPerson(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0]!, lastName: "" };
  const lastName = parts.pop()!;
  return { firstName: parts.join(" "), lastName };
}

function relative(name: string, id: string): CrmRelative {
  const person = splitPerson(name);
  return { id, firstName: person.firstName || name.trim(), lastName: person.lastName };
}

function cell(record: string[], headers: string[], column: string): string {
  if (!column) return "";
  const index = headers.indexOf(column);
  return index >= 0 ? (record[index] ?? "").trim() : "";
}

const MAX_PEOPLE = 500;

/** Turn a mapped table into people. Spouse and children come from the columns or from the same household. */
export function peopleFromTable(table: Table, mapping: ColumnMapping): CrmPerson[] {
  if (!mapping.name && !(mapping.firstName && mapping.lastName)) throw new Error("Choose the column that has each person's name.");
  const records = table.rows.slice(0, MAX_PEOPLE).map((record, index) => {
    const named = mapping.name ? splitPerson(cell(record, table.headers, mapping.name)) : {
      firstName: cell(record, table.headers, mapping.firstName),
      lastName: cell(record, table.headers, mapping.lastName),
    };
    return {
      index,
      firstName: named.firstName.trim(),
      lastName: named.lastName.trim(),
      birthday: parseLooseDate(cell(record, table.headers, mapping.birthday)),
      anniversary: parseLooseDate(cell(record, table.headers, mapping.anniversary)),
      household: cell(record, table.headers, mapping.household),
      spouse: cell(record, table.headers, mapping.spouse),
      children: splitNames(cell(record, table.headers, mapping.children)),
      child: isChildFlag(cell(record, table.headers, mapping.childFlag)),
    };
  }).filter((record) => record.firstName || record.lastName);

  const groups = new Map<string, typeof records>();
  for (const record of records) {
    const key = record.household || `row-${record.index}`;
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }

  return records.map((record) => {
    const group = groups.get(record.household || `row-${record.index}`) ?? [record];
    const adults = group.filter((person) => !person.child);
    const childRows = group.filter((person) => person.child && person !== record);
    const otherAdult = adults.filter((person) => person !== record);
    const spouseName = record.spouse || (otherAdult.length === 1 ? `${otherAdult[0]!.firstName} ${otherAdult[0]!.lastName}`.trim() : "");
    const kidNames = [...record.children];
    for (const child of childRows) {
      const name = `${child.firstName} ${child.lastName}`.trim();
      if (name && !kidNames.some((item) => item.toLowerCase() === name.toLowerCase())) kidNames.push(name);
    }
    const id = `file-${record.index}-${slug(`${record.firstName} ${record.lastName}`)}`;
    const person: CrmPerson = {
      id,
      firstName: record.firstName,
      lastName: record.lastName,
      birthday: record.birthday,
      anniversary: record.anniversary,
      wife: spouseName ? relative(spouseName, `${id}-spouse`) : null,
      kids: kidNames.map((name, kidIndex) => relative(name, `${id}-kid-${kidIndex}`)),
    };
    return person;
  });
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "person";
}

export async function readSpreadsheet(file: File): Promise<Table> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) return tableFromRows(await readXlsx(new Uint8Array(await file.arrayBuffer())));
  return tableFromRows(parseCsv(await file.text()));
}

export async function readXlsx(bytes: Uint8Array): Promise<string[][]> {
  const files = await readZip(bytes);
  const sheetName = [...files.keys()].find((entry) => /xl\/worksheets\/sheet1\.xml$/i.test(entry));
  if (!sheetName) throw new Error("That spreadsheet has no first sheet.");
  const sharedName = [...files.keys()].find((entry) => /xl\/sharedStrings\.xml$/i.test(entry));
  const strings = sharedName ? sharedStrings(decode(files.get(sharedName)!)) : [];
  return sheetRows(decode(files.get(sheetName)!), strings);
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

async function readZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = decode(bytes.subarray(nameStart, nameStart + nameLength));
    const dataStart = nameStart + nameLength + extraLength;
    if (flags & 0x8) throw new Error("Save the spreadsheet again from Excel or upload a CSV.");
    const compressed = bytes.subarray(dataStart, dataStart + size);
    const raw = method === 0 ? compressed : method === 8 ? await inflate(compressed) : null;
    if (!raw) throw new Error("That spreadsheet uses a compression this page cannot read. Upload a CSV instead.");
    if (name && !name.endsWith("/")) files.set(name, raw);
    offset = dataStart + size;
  }
  if (!files.size) throw new Error("That file is not an Excel spreadsheet. Upload a CSV instead.");
  return files;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function xmlText(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  for (const item of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    strings.push([...item[1]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((part) => xmlText(part[1] ?? "")).join(""));
  }
  return strings;
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0]?.toUpperCase() ?? "A";
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

function sheetRows(xml: string, strings: string[]): string[][] {
  const rows: string[][] = [];
  for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cell of row[1]!.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cell[1] ?? "";
      const body = cell[2] ?? "";
      const ref = /\br="([^"]+)"/.exec(attrs)?.[1] ?? "A1";
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? "";
      let value = "";
      if (type === "inlineStr") value = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((part) => xmlText(part[1] ?? "")).join("");
      else {
        const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
        value = type === "s" ? strings[Number(raw)] ?? "" : xmlText(raw);
      }
      cells[columnIndex(ref)] = value;
    }
    const width = cells.length;
    rows.push(Array.from({ length: width }, (_, index) => cells[index] ?? ""));
  }
  return rows;
}
