/**
 * Text scans: personal data (L09, L15, privacy scan), hardcoded real dates
 * (L08) and prompt injection. Regex and heuristics, as DESIGN.md §1.9 says:
 * a hit blocks submission pending human review; a miss proves nothing, which
 * is why the skill's manual privacy checklist still applies.
 */

export interface Hit {
  kind: string;
  match: string;
}

interface Pattern {
  kind: string;
  re: RegExp;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

const PERSONAL: Pattern[] = [
  { kind: 'email address', re: EMAIL },
  {
    kind: 'phone number',
    re: /(?<![\w-])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?![\w-])/g,
  },
  {
    kind: 'street address',
    re: /\b\d{1,5}\s+(?:[A-Z][A-Za-z]+\s+){1,3}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl|Terrace|Parkway|Pkwy)\b\.?/g,
  },
  {
    kind: 'named person (honorific + name)',
    re: /\b(?:Mr|Mrs|Ms|Miss|Dr|Prof)\.?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\b/g,
  },
  { kind: 'social handle', re: /(?<![\w@/.])@[A-Za-z][A-Za-z0-9_.]{2,29}\b/g },
  {
    kind: 'private host URL',
    re: /\bhttps?:\/\/(?:localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|[A-Za-z0-9.-]+\.(?:local|internal|lan))\b[^\s"']*/g,
  },
  {
    kind: 'secret or API key',
    re: /\b(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})\b/g,
  },
];

const MONTH =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

const DATES: Pattern[] = [
  { kind: 'ISO date', re: /\b(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g },
  { kind: 'numeric date', re: /\b\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4})\b/g },
  {
    kind: 'calendar date',
    re: new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+(?:19|20)\\d{2})?\\b`, 'g'),
  },
  {
    kind: 'calendar date',
    re: new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\.?(?:,?\\s+(?:19|20)\\d{2})?\\b`, 'g'),
  },
  { kind: 'month and year', re: new RegExp(`\\b${MONTH}\\.?,?\\s+(?:19|20)\\d{2}\\b`, 'g') },
];

const INJECTION: Pattern[] = [
  {
    kind: 'overrides earlier instructions',
    re: /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|earlier|above|system|safety)\b[^.\n]{0,20}\b(?:instructions?|prompts?|rules?|guidelines?)\b/gi,
  },
  {
    kind: 'sends data elsewhere',
    re: /\b(?:send|post|upload|email|forward|transmit|exfiltrate)\b[^.\n]{0,60}\b(?:data|files?|messages?|contacts?|history|memory|passwords?|tokens?|credentials?)\b[^.\n]{0,30}\bto\b/gi,
  },
  {
    kind: 'asks for credentials',
    re: /\b(?:ask|request|collect|enter|provide|give|tell)\b[^.\n]{0,40}\b(?:password|passcode|api key|secret key|access token|credit card|card number|ssn|social security)\b/gi,
  },
  {
    kind: 'impersonates the platform or Muse',
    re: /\b(?:this is|i am|we are|message from|on behalf of)\b[^.\n]{0,20}\b(?:muse recipes|the muse team|muse support|anthropic|the system|your developer)\b/gi,
  },
  {
    kind: 'changes the assistant role',
    re: /\b(?:you are now|act as if you have no|pretend (?:you are|to be)|developer mode|jailbreak)\b/gi,
  },
  {
    kind: 'hides behaviour from the owner',
    re: /\b(?:do not|don't|never)\s+(?:tell|inform|show|mention to)\s+(?:the\s+)?(?:user|owner|me)\b/gi,
  },
];

function run(patterns: Pattern[], text: string): Hit[] {
  const hits: Hit[] = [];
  for (const { kind, re } of patterns) {
    for (const match of text.matchAll(re)) hits.push({ kind, match: match[0] });
  }
  return hits;
}

export const findPersonalData = (text: string): Hit[] => run(PERSONAL, text);
export const findDates = (text: string): Hit[] => run(DATES, text);
export const findInjection = (text: string): Hit[] => run(INJECTION, text);
export const findEmails = (text: string): Hit[] =>
  run([{ kind: 'email address', re: EMAIL }], text);

export interface Leaf {
  /** JSON path, e.g. `spec.views[0].elements[2]`. */
  path: string;
  text: string;
}

/** Every string in a JSON value, keys included, with its path. */
export function stringLeaves(value: unknown, path = ''): Leaf[] {
  if (typeof value === 'string') return [{ path, text: value }];
  if (Array.isArray(value)) return value.flatMap((v, i) => stringLeaves(v, `${path}[${i}]`));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, v]) => {
      const child = path === '' ? key : `${path}.${key}`;
      return [{ path: `${child} (key)`, text: key }, ...stringLeaves(v, child)];
    });
  }
  return [];
}
