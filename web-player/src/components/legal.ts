/** The pages about the app, which the build makes from `legal/`. */
export const LEGAL = ["licenses", "third-party-licenses", "terms", "privacy"] as const;
export const SOURCE = "https://github.com/puchinya/soraoto_dsl";
export const legalUrl = (page: typeof LEGAL[number], language: string) => `${page}/${language === "ja" ? "ja" : "en"}/`;
