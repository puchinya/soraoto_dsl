// The registration code: 100 random bits that a person can read aloud. Shared by the Worker and the operator's command.
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");

export function newCode() {
  const s = Array.from(crypto.getRandomValues(new Uint8Array(20)), x => LETTERS[x & 31]).join("");
  return s.match(/.{5}/g)!.join("-");
}

/** The code as it was made, however it was typed. `null` when it cannot be one. */
export function readCode(typed: string) {
  const s = typed.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return s.length === 20 && [...s].every(c => LETTERS.includes(c)) ? s : null;
}

export async function hashCode(code: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`soraoto link code ${readCode(code)}`))));
}
