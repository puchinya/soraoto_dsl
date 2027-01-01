/** One version of the app and what changed in it, in one language. The build reads them from `changelog/`. */
export interface Release { version: string; /** `2027-01-02` */ date: string; changes: { /** Such as "New", in the same language. */ kind: string; text: string }[] }
