// Immutable revision directory provides uniqueness. Never accept drafts, covers,
// arbitrary paths or the worker's own output (S3 notifications are at least once).
export function thumbnailKeys(key: string) {
  const match =
    /^(assets\/templates\/[a-z0-9-]+\/\d+\.\d+\.\d+\/[a-f0-9]{32}\/assets\/screenshots)\/([a-z0-9-]+)\.(png|webp)$/.exec(
      key,
    );
  return match
    ? [400, 800].map((width) => ({ width, key: `${match[1]}/thumbs/${match[2]}-${width}.webp` }))
    : [];
}
