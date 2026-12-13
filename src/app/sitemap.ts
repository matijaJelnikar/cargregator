import type { MetadataRoute } from "next";
import { MAKES } from "@/data/makes";
import { modelSlug, reportedModelIds } from "@/lib/carinfoDb";
import { LOCALES, SITE } from "@/lib/i18n";

export const revalidate = 86400;

/**
 * The app's pages and every make's and model's guide page, each in both languages with its hreflang alternates.
 * Models without any report are left out: thin pages are not worth indexing yet.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // A Supabase outage must not drop the whole sitemap: null means "list every model".
  const reported = await reportedModelIds().catch(() => null);
  const paths = [
    "/",
    "/check/",
    "/about/",
    "/avti/",
    ...MAKES.flatMap((make) => [
      `/avti/${make.id}/`,
      ...make.models.filter((m) => reported === null || reported.has(m.id)).map((m) => `/avti/${make.id}/${modelSlug(make.id, m.id)}/`),
    ]),
  ];
  return paths.flatMap((path) =>
    LOCALES.map((lang) => ({
      url: `${SITE}/${lang}${path}`,
      alternates: { languages: Object.fromEntries(LOCALES.map((l) => [l, `${SITE}/${l}${path}`])) },
    })),
  );
}
