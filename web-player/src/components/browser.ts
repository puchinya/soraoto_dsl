/** Safari itself, which deletes what a site keeps after 7 days without a visit. The other browsers of an iPhone name themselves before `Safari`, and an app on the Home Screen is spared. */
export const isSafari = (agent: string, standalone: boolean) => !standalone && /\bVersion\/[\d.]+ .*\bSafari\//.test(agent) && !/Chrom|CriOS|FxiOS|EdgiOS|Android|DuckDuckGo|GSA\//.test(agent);
