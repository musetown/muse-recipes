/**
 * The brief a template carries in `manifest.brief`, shared by the public
 * template page and the owner's manage page. The whole brief and each part are
 * optional: bundles made before `brief` existed have none.
 */
const esc = (value: string): string =>
  value.replace(
    /[&<>"'\r]/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '\r': '&#13;' })[
        char
      ]!,
  );

/** Plain text throughout. One paragraph, then one step, caveat or question per item. */
export interface Brief {
  what_it_does?: string;
  how_to_use?: string[];
  caveats?: string[];
  customization?: string[];
}
export interface BriefSource {
  brief?: Brief | null;
  slots?: { label: string }[];
}
/** Reads `brief` from a manifest whatever its declared type says: older bundles and types have none. */
export const briefOf = (manifest: unknown): Brief | null => {
  const brief = (manifest as { brief?: unknown } | null | undefined)?.brief;
  return brief && typeof brief === 'object' ? brief : null;
};

const PARTS: [keyof Brief, string][] = [
  ['what_it_does', 'What it does'],
  ['how_to_use', 'How people use it'],
  ['caveats', 'Caveats'],
  ['customization', 'How your Muse customizes it'],
];
/** One part as its non-empty lines; a stray string where a list belongs still reads. */
const lines = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value])
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);

/**
 * What the template says about itself. With `fallback`, a template with no
 * authored customization note still gets the one part its bundle can answer
 * honestly: the questions Muse asks. Nothing is invented for the rest.
 */
export function briefParts(source: BriefSource, fallback = false): [string, string[]][] {
  const brief = source.brief ?? {};
  const slots = source.slots ?? [];
  const derived =
    fallback && slots.length
      ? [
          `Muse asks ${slots.length === 1 ? 'one question' : `${slots.length} questions`} before it builds: ${slots.map((slot) => slot.label).join(', ')}.`,
          'The answers shape the Space, and it starts empty.',
        ]
      : [];
  return PARTS.flatMap(([key, title]): [string, string[]][] => {
    const authored = lines(brief[key]);
    const text = authored.length || key !== 'customization' ? authored : derived;
    return text.length ? [[title, text]] : [];
  });
}

/** The parts a template has not written yet, for its owner. */
export function missingBrief(source: BriefSource): string[] {
  return PARTS.filter(([key]) => !lines(source.brief?.[key]).length).map(([, title]) => title);
}

export function briefSections(source: BriefSource, fallback = false): string {
  return briefParts(source, fallback)
    .map(
      ([title, text]) =>
        `<div class="about-part"><h3>${title}</h3>${text.length === 1 ? `<p>${esc(text[0]!)}</p>` : `<ul>${text.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>`}</div>`,
    )
    .join('');
}
