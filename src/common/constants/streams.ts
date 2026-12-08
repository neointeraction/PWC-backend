// Class 11/12 academic streams and sub-streams. The DB and API store the stable CODES;
// the human labels live here only. Input also accepts a label (case-insensitive) and is
// normalised to the code, so a client still sending the label strings keeps working.

export const STREAMS = [
  { code: "SCIENCE", label: "Science" },
  { code: "COMMERCE", label: "Commerce" },
  { code: "HUMANITIES", label: "Humanities / Arts" },
] as const;

export type StreamCode = (typeof STREAMS)[number]["code"];

export const SUB_STREAMS = [
  { code: "PCM", stream: "SCIENCE", label: "PCM (Physics, Chemistry, Maths)" },
  { code: "PCB", stream: "SCIENCE", label: "PCB (Physics, Chemistry, Biology)" },
  { code: "PCMB", stream: "SCIENCE", label: "PCMB" },
  { code: "PCM_COMPUTER_SCIENCE", stream: "SCIENCE", label: "PCM + Computer Science" },
  { code: "PCM_ECONOMICS", stream: "SCIENCE", label: "PCM + Economics" },
  { code: "PCB_PSYCHOLOGY", stream: "SCIENCE", label: "PCB + Psychology" },
  { code: "COMMERCE_WITH_MATHS", stream: "COMMERCE", label: "Commerce with Maths" },
  { code: "COMMERCE_WITHOUT_MATHS", stream: "COMMERCE", label: "Commerce without Maths" },
  { code: "COMMERCE_INFORMATICS_PRACTICES", stream: "COMMERCE", label: "Commerce + Informatics Practices" },
  { code: "COMMERCE_COMPUTER_SCIENCE", stream: "COMMERCE", label: "Commerce + Computer Science" },
  { code: "HUMANITIES_ECONOMICS", stream: "HUMANITIES", label: "Humanities with Economics" },
  { code: "HUMANITIES_PSYCHOLOGY", stream: "HUMANITIES", label: "Humanities with Psychology" },
  { code: "HUMANITIES_MATHS", stream: "HUMANITIES", label: "Humanities with Maths" },
  { code: "HUMANITIES_LEGAL_STUDIES", stream: "HUMANITIES", label: "Humanities with Legal Studies" },
  { code: "HUMANITIES_FINE_ARTS", stream: "HUMANITIES", label: "Humanities with Fine Arts" },
  { code: "HUMANITIES_MASS_MEDIA", stream: "HUMANITIES", label: "Humanities with Mass Media" },
] as const satisfies readonly { code: string; stream: StreamCode; label: string }[];

export type SubStreamCode = (typeof SUB_STREAMS)[number]["code"];

export const STREAM_CODES = STREAMS.map((s) => s.code) as [StreamCode, ...StreamCode[]];
export const SUB_STREAM_CODES = SUB_STREAMS.map((s) => s.code) as [SubStreamCode, ...SubStreamCode[]];

const norm = (v: string) => v.trim().toLowerCase();

// Code or label (any case) -> code; undefined when unknown.
export function toStreamCode(value: string): StreamCode | undefined {
  const v = norm(value);
  return STREAMS.find((s) => norm(s.code) === v || norm(s.label) === v)?.code;
}

export function toSubStreamCode(value: string): SubStreamCode | undefined {
  const v = norm(value);
  return SUB_STREAMS.find((s) => norm(s.code) === v || norm(s.label) === v)?.code;
}

export function streamLabel(code: string | null | undefined): string | null {
  return STREAMS.find((s) => s.code === code)?.label ?? null;
}

// Known code -> its label; any other non-empty value is a custom sub-stream the student
// typed ("Others" on the profile form) and is its own label.
export function subStreamLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  return SUB_STREAMS.find((s) => s.code === code)?.label ?? code;
}

// True for one of the listed sub-stream codes; false for a custom (free-text) value.
export function isKnownSubStream(code: string | null | undefined): code is SubStreamCode {
  return !!code && SUB_STREAMS.some((s) => s.code === code);
}

export const SUB_STREAM_MAX_LENGTH = 100;

export function streamOfSubStream(code: string): StreamCode | undefined {
  return SUB_STREAMS.find((s) => s.code === code)?.stream;
}

// `className` is free text ("Class 11", "Grade 12", "XI", "11th A"…). Returns the numeric
// level for 9–12, or null when it can't be recognised.
export function classLevel(className: string | null | undefined): 9 | 10 | 11 | 12 | null {
  if (!className) return null;
  const s = className.toLowerCase();
  const digits = s.match(/(?<!\d)(9|10|11|12)(?!\d)/);
  if (digits) return Number(digits[1]) as 9 | 10 | 11 | 12;
  const roman = s.match(/\b(xii|xi|ix|x)\b/);
  if (roman) return ({ xii: 12, xi: 11, ix: 9, x: 10 } as const)[roman[1] as "xii" | "xi" | "ix" | "x"];
  return null;
}

export function isSeniorClass(className: string | null | undefined): boolean {
  const level = classLevel(className);
  return level === 11 || level === 12;
}
