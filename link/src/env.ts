import type { Room } from "./room.ts";

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  DB: D1Database;
  CONNECTS: RateLimit;
  CODES: RateLimit;
  ISSUES: RateLimit;
  /** The day of the month on which the billing period of Cloudflare begins. */
  PERIOD_DAY: string;
  /** How long a device may stay. */
  DEVICE_SECONDS: string;
  /** After how long without a word an owner counts as gone. */
  SILENT_SECONDS: string;
  TURN_API: string;
  USAGE_API: string;
  // Secrets.
  TURN_KEY_ID: string;
  TURN_KEY_SECRET: string;
  ACCOUNT_ID: string;
  USAGE_TOKEN: string;
}
