// The question about the usage of TURN. The operator's command asks it too, to try a token.
export type Asker = { USAGE_API: string; USAGE_TOKEN: string; ACCOUNT_ID: string };
export type Row = { sum: { egressBytes: number }; dimensions?: { datetimeHour: string } };

export const dates = (from: string, to: string) => `date_geq: "${from}", date_leq: "${to}"`;

/** Only what is sent to a client is paid for. */
export async function ask(env: Asker, filter: string, hourly: boolean): Promise<Row[]> {
  const query = `{ viewer { accounts(filter: { accountTag: ${JSON.stringify(env.ACCOUNT_ID)} }) { callsTurnUsageAdaptiveGroups(limit: 1000, filter: { ${filter} }${hourly ? ", orderBy: [datetimeHour_ASC]" : ""}) { ${hourly ? "dimensions { datetimeHour } " : ""}sum { egressBytes } } } } }`;
  const r = await fetch(env.USAGE_API, { method: "POST", headers: { authorization: `Bearer ${env.USAGE_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(10_000) });
  const v = await r.json() as { data?: { viewer: { accounts: { callsTurnUsageAdaptiveGroups: Row[] }[] } } | null; errors?: { message: string }[] | null };
  const rows = v.data?.viewer.accounts[0]?.callsTurnUsageAdaptiveGroups;
  if (!r.ok || v.errors?.length || !rows) throw new Error(`usage: ${r.status} ${v.errors?.[0]?.message ?? ""}`);
  return rows;
}
