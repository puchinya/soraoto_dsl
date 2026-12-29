// What search engines read: where the pages are. Development is kept out of the results by `_headers` (`files.ts`).
export const SITE = "https://soraoto.app";

/** A page in one language. The others only choose a language and move on. */
const inLanguage = /^\/[a-z-]+\/(?:ja|en)(?:\/|$)/;
/** The addresses of the app and of every page in `folders` that has a text of its own. The pages themselves name their other language. */
export const sitemap = (folders: string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${["/", ...folders.filter((f) => inLanguage.test(f)).map((f) => `${f}/`)].map((address) => `<url><loc>${SITE}${address}</loc></url>`).join("\n")}
</urlset>
`;
/** It must refuse nothing, also for development: a page that may not be read cannot say `noindex`. */
export const robots = `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`;
