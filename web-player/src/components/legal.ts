/** The pages about the app, which the build makes from `changelog/` and `legal/`. They are only on the server. */
export const LEGAL = ["changelog", "licenses", "third-party-licenses", "terms", "privacy"] as const;
export const SOURCE = "https://github.com/puchinya/soraoto_dsl";
/** The page that introduces Soraoto to new people. That of development has its own. */
export const introductionUrl = (language: string) => `${document.querySelector<HTMLMetaElement>('meta[name="introduction-site"]')?.content || "https://www.soraoto.app"}/${language === "ja" ? "ja" : "en"}/`;
export const legalUrl = (page: typeof LEGAL[number], language: string) => `${page}/${language === "ja" ? "ja" : "en"}/`;
