import type { Catalog } from './service';
/** Explicit discovery allowlist. Never serialize build instructions or original asset URLs. */
export function discoveryView(recipe: Awaited<ReturnType<Catalog['get']>>) {
  const {
    id,
    slug,
    short_id,
    share_url,
    title,
    description,
    category,
    tags,
    author,
    recipe_number,
    version,
    latest_version,
    updated_at,
    installs,
    downloads,
    rating,
    status,
    listed,
    changelog,
    compatibility,
    template_format_version,
    license,
    brief,
    icon_url,
    thumbnail_url,
    cover_url,
    image_status,
  } = recipe;
  return {
    id,
    slug,
    short_id,
    share_url,
    title,
    description,
    category,
    tags,
    author,
    recipe_number,
    version,
    latest_version,
    updated_at,
    installs,
    downloads,
    rating,
    status,
    listed,
    changelog,
    compatibility,
    template_format_version,
    license,
    brief: brief ?? null,
    icon_url: icon_url ?? null,
    thumbnail_url,
    cover_url,
    image_status,
    slots: recipe.slots.map(({ label, required, prompt_question }) => ({
      label,
      required,
      prompt_question,
    })),
    screenshots: recipe.screenshots.flatMap((shot) =>
      shot.thumbnail_url
        ? [
            {
              ...shot,
              url:
                ('web_url' in shot && typeof shot.web_url === 'string'
                  ? shot.web_url
                  : undefined) ?? shot.thumbnail_url,
            },
          ]
        : [],
    ),
    verification: {
      checked_at: recipe.verification.checked_at,
      fidelity_score: recipe.verification.fidelity_score,
      grade: recipe.verification.grade,
    },
  };
}
