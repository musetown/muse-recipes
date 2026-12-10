/**
 * The four listing notes a template carries in `manifest.about`, shared by the
 * public template page and the owner's manage page. Every part is optional:
 * bundles made before `about` existed have none.
 */
const esc = (value: string): string =>
  value.replace(
    /[&<>"'\r]/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '\r': '&#13;' })[
        char
      ]!,
  );

export interface About {
  what_it_does?: string;
  how_to_use?: string;
  caveats?: string;
  customization?: string;
}
export interface AboutSource {
  about?: About | null;
  slots?: { label: string }[];
}

const PARTS: [keyof About, string][] = [
  ['what_it_does', 'What it does'],
  ['how_to_use', 'How people use it'],
  ['caveats', 'Caveats'],
  ['customization', 'How your Muse customizes it'],
];

/** Blank lines separate paragraphs; nothing else is interpreted. */
const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${esc(part)}</p>`)
    .join('');

/**
 * What the template says about itself. With `fallback`, a template with no
 * authored customization note still gets the one part its bundle can answer
 * honestly: the questions Muse asks. Nothing is invented for the rest.
 */
export function aboutParts(source: AboutSource, fallback = false): [string, string][] {
  const about = source.about ?? {};
  const slots = source.slots ?? [];
  const derived: About =
    fallback && slots.length
      ? {
          customization: `Muse asks ${slots.length === 1 ? 'one question' : `${slots.length} questions`} before it builds: ${slots.map((slot) => slot.label).join(', ')}. The answers shape the Space, and it starts empty.`,
        }
      : {};
  return PARTS.flatMap(([key, title]): [string, string][] => {
    const text = (about[key] ?? derived[key])?.trim();
    return text ? [[title, text]] : [];
  });
}

/** The parts a template has not written yet, for its owner. */
export function missingAbout(source: AboutSource): string[] {
  return PARTS.filter(([key]) => !source.about?.[key]?.trim()).map(([, title]) => title);
}

export function aboutSections(source: AboutSource, fallback = false): string {
  return aboutParts(source, fallback)
    .map(([title, text]) => `<div class="about-part"><h3>${title}</h3>${paragraphs(text)}</div>`)
    .join('');
}
