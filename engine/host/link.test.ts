// What a device says to reach a sound server on another computer (spec §71.9), with the example of the spec. It needs no network.
import { Seal, base64url, pairIn, unbase } from "./link.ts";
import { encode } from "./cbor.ts";

let failed = 0;
const check = (name: string, pass: unknown, detail: unknown = "") => { if (!pass) failed++; console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail !== "" ? ` (${detail})` : ""}`); };
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex"), run = (from: number, n: number) => Uint8Array.from({ length: n }, (_, i) => from + i);
const room = Uint8Array.from(Buffer.from("c7c394c093f898fcfba975f604cf5b54f6bc997bd36add8303975415171c790c", "hex"));
const of = { key: run(0x40, 32), kind: "device" as const, room, device: run(0x80, 16), own: run(0xa0, 16), other: run(0xb0, 16) }, body = encode({ name: "iPhone" });

const seal = await Seal.of(of);
check("the content is that of the spec", hex(body) === "a1646e616d65666950686f6e65", hex(body));
const first = hex(await seal.close(body)), second = hex(await seal.close(body));
check("message 0", first === "88e8931c8b9ed72d0c71a176efcc076a92e89f2f11d759bbe754439011", first);
check("message 1", second === "03c9d7e6bfda1b2371bc498443b6851a0822e70169d0fb6f80c3708ba1", second);

/** Answers as the server does, with the key for its direction. */
const back = await crypto.subtle.importKey("raw", Buffer.from("79865e32473f031d7576145de038b2fb4e9d1e6bfd237bf585507356a261c1b4", "hex"), "AES-GCM", false, ["encrypt"]);
const answer = async (n: number) => { const iv = new Uint8Array(12); iv[11] = n; return new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, back, body as Uint8Array<ArrayBuffer>)); };
const opens = (s: Seal, b: Uint8Array) => s.open(b).then(hex, () => "refused");
check("an answer of the server opens", await opens(seal, await answer(0)) === hex(body));
check("the same answer does not open twice", await opens(seal, await answer(0)) === "refused");
check("a changed answer does not open", await opens(await Seal.of(of), (await answer(0)).map((b, i) => (i === 3 ? b ^ 1 : b))) === "refused");
check("nothing opens under another kind of key", await opens(await Seal.of({ ...of, kind: "pair" }), await answer(0)) === "refused");

const code = `#pair=1.${base64url(room)}.${base64url(run(0, 16))}`, found = pairIn(` https://soraoto.app/${code}\n`);
check("a QR code tells the room and its secret", found?.room === base64url(room) && hex(found.secret) === hex(run(0, 16)) && hex(unbase(found.room)) === hex(room));
check("nothing else is one", [code.replace("=1.", "=2."), code.slice(0, -1), `${code}A`, `#example=${code.slice(6)}`, ""].every((c) => !pairIn(c)));
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
