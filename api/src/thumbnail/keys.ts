const REVISION = 'assets\\/templates\\/[a-z0-9-]+\\/\\d+\\.\\d+\\.\\d+\\/[a-f0-9]{32}';
const SCREENSHOT = new RegExp(`^(${REVISION}\\/assets\\/screenshots)\\/([a-z0-9-]+)\\.(png|webp)$`);
const ICON = new RegExp(`^(${REVISION}\\/assets)\\/icon\\.(png|webp)$`);
/** The one size a template's icon is served at: enough for a 96px tile on a dense screen. */
export const ICON_SIZE = 256;

// The immutable revision directory provides uniqueness, and exists only once a
// version is approved. Never accept drafts, covers, arbitrary paths or the
// worker's own output (S3 notifications are at least once).
export function thumbnailKeys(key: string) {
  const shot = SCREENSHOT.exec(key);
  if (shot)
    return [400, 800].map((width) => ({
      width,
      key: `${shot[1]}/thumbs/${shot[2]}-${width}.webp`,
    }));
  const icon = ICON.exec(key);
  return icon ? [{ width: ICON_SIZE, key: `${icon[1]}/thumbs/icon-${ICON_SIZE}.webp` }] : [];
}
/** The public copy of an approved version's icon, given the icon's own key under that version's files. */
export const iconKey = (key: string) => (ICON.test(key) ? thumbnailKeys(key)[0]!.key : undefined);
