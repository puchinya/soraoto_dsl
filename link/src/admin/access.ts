// Lets in only who came through Cloudflare Access. Access is asked before the Worker, but the Worker does not rely on it.
import { createRemoteJWKSet, jwtVerify } from "jose";

export type Access = { /** `https://<team>.cloudflareaccess.com` */ ACCESS_TEAM?: string; /** The audience tag of the application. */ ACCESS_AUD?: string };

/** The keys of the team. They are asked for again when Access has new ones. */
let known: { team: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

/** Whether a person whom Access let in sent this. */
export async function allowed(request: Request, { ACCESS_TEAM: team, ACCESS_AUD: audience }: Access) {
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!team || !audience || !token) return false;
  if (known?.team !== team) known = { team, keys: createRemoteJWKSet(new URL("/cdn-cgi/access/certs", team)) };
  try {
    const { payload } = await jwtVerify(token, known.keys, { issuer: team, audience, algorithms: ["RS256"], requiredClaims: ["exp"] });
    return typeof payload.email === "string" && payload.email !== "";
  } catch { return false; }
}
