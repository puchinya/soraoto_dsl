import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { newRoom, own, start, type Broker } from "./broker.ts";

let b: Broker;
before(async () => { b = await start({ SILENT_SECONDS: "2" }); });
after(() => b?.stop());

test("an owner that fell silent is not waited for", async () => {
  const quiet = await own(b), alive = await own(b);
  for (let i = 0; i < 3; i++) { await wait(900); alive.line.ws.send("ping"); await alive.line.raw(); }
  assert.equal(await (await b.line(quiet.id)).end(), 4404); assert.equal(await quiet.line.end(), 1001);
  await b.device(alive.id); assert.deepEqual(await alive.line.next(), { joined: 1 });
});

test("who does not say that the room is theirs has to go", async () => {
  const l = await b.line(`${newRoom().id}/owner`); l.ws.send("ping"); await l.raw();
  assert.equal(await l.end(12_000), 4401);
});
