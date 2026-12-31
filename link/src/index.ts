// The broker between a phone and a sound server (spec §71.10). It passes on what they say and never looks at it.
import { encode } from "../../engine/host/cbor.ts";
import type { Env } from "./env.ts";
import { network } from "./network.ts";
import { status } from "./relay.ts";
import { reject } from "./room.ts";
import { tend } from "./usage.ts";

export { Room } from "./room.ts";

export default {
  async fetch(request, env) {
    const url = new URL(request.url), m = /^\/v1\/rooms\/([\w-]{43})(\/owner|\/usage)?$/.exec(url.pathname);
    if (!m) return new Response(null, { status: 404 });
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
    const net = network(request.headers.get("cf-connecting-ip") ?? "");
    if (!(await env.CONNECTS.limit({ key: net })).success) return reject(4429);
    if (m[2] === "/usage") {
      // Whoever knows the room may see how much of its relay is used, also while its owner is away. No credential is issued.
      const now = await status(env, m[1]), { 0: client, 1: server } = new WebSocketPair();
      server.accept();
      server.send(encode(now));
      server.close(1000);
      return new Response(null, { status: 101, webSocket: client });
    }
    const headers = new Headers(request.headers);
    headers.set("x-network", net);
    return env.ROOMS.getByName(m[1]).fetch(new Request(url, { headers }));
  },
  async scheduled(event, env) { await tend(env, event.scheduledTime); },
} satisfies ExportedHandler<Env>;
