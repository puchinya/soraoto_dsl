// Files that the user chose in Google Drive, the folders there, and exported audio.
import assert from "node:assert";
import { test } from "node:test";
import { memoryDatabase } from "../src/core/database.ts";
import { Library, titleOf } from "../src/core/library.ts";
import { Bodies } from "../src/core/plugin/bodies.ts";
import { Plugins } from "../src/core/plugin/plugins.ts";
import { Drive } from "../src/core/sync/drive.ts";
import { takeChosen } from "../src/core/sync/picked.ts";
import { RemoteError } from "../src/core/sync/remote.ts";
import { Sync } from "../src/core/sync/sync.ts";
import { FakeDrive } from "./drive-fake.ts";

async function device(fake: FakeDrive) {
  const db = memoryDatabase(), bodies = new Bodies(db), library = new Library(db), drive = new Drive(() => "key", fake.fetch as typeof fetch), logs: string[] = [];
  await library.open();
  const sync = new Sync(library, bodies, new Plugins(db, bodies, { catalog: async () => ({}), download: async () => assert.fail() }), drive, { flush: async () => {}, renamed: async () => {}, both: (t) => { logs.push(t); }, alone: async (f) => { await f(); return true; }, online: () => true, log: (e, v) => { logs.push(`${e} ${JSON.stringify(v)}`); } });
  await library.setDevice({ sync: true });
  sync.key = true;
  await sync.run();
  return { library, drive, sync, logs, titles: () => library.shelf.songs.filter((s) => !s.gone).map(titleOf).sort() };
}
function taking(endings = [".wav", ".sf2"], known?: () => Promise<boolean>) {
  const told: string[] = [], control = new AbortController();
  return { told, control, options: { endings, known, signal: control.signal, progress: (name: string, share: number) => { told.push(`${name} ${Math.round(share * 100)}`); }, wrong: (name: string) => { told.push(`wrong ${name}`); }, failed: (name: string, e: unknown) => { told.push(`failed ${name} ${(e as RemoteError).trouble}`); } } };
}
const SONG = 'title: "One"\ntempo: 120\n';

test("chosen files are copied, and the wrong ones are left out", async () => {
  const fake = new FakeDrive(), drive = new Drive(() => "key", fake.fetch as typeof fetch), large = new Blob([new Uint8Array((8 << 20) + 5).fill(7)]);
  const a = fake.bring("Kick.WAV", new Blob(["abc"])), b = fake.bring("big.sf2", large), c = fake.bring("notes.pdf", new Blob(["x"])), d = fake.bring("sheet.wav", new Blob([]), { mimeType: "application/vnd.google-apps.document" }), before = JSON.stringify([...fake.files.values()]), { told, options } = taking();
  const files = await takeChosen(drive, [a.id, c.id, "nowhere", d.id, b.id], options);
  assert.deepStrictEqual(files.map((f) => [f.name, f.size]), [["Kick.WAV", 3], ["big.sf2", large.size]]);
  assert.strictEqual(await files[0].text(), "abc");
  assert.deepStrictEqual(told, ["Kick.WAV 0", "wrong notes.pdf", "failed  other", "wrong sheet.wav", "big.sf2 0", "big.sf2 100", "big.sf2 100"]);
  assert.strictEqual(JSON.stringify([...fake.files.values()]), before);
});

test("the user stops a large file", async () => {
  const fake = new FakeDrive(), drive = new Drive(() => "key", fake.fetch as typeof fetch), b = fake.bring("big.sf2", new Blob([new Uint8Array(20 << 20)])), { control, options, told } = taking();
  await assert.rejects(takeChosen(drive, [b.id], { ...options, progress(name, share) { options.progress(name, share); if (share > 0.3) control.abort(); } }), { name: "AbortError" });
  assert(!told.some((x) => x.startsWith("failed")));
  assert.strictEqual(fake.asked.filter((r) => r.endsWith(b.id)).length, 2);
});

test("a song of the sync is known, and a copy or one of another person is not", async () => {
  const fake = new FakeDrive(), a = await device(fake);
  await a.library.addSong(SONG); await a.sync.run();
  const own = fake.of("song")[0], id = a.library.shelf.songs[0].id, text = new Blob([SONG]);
  assert.deepStrictEqual((await a.drive.chosen(own.id)).own, { kind: "song", id });
  const copy = fake.bring("Copy of One.soraoto", text, { appProperties: { ...own.appProperties } }), theirs = fake.bring("Two.soraoto", text, { appProperties: { kind: "song", id: "other", made: "1", changed: "1" }, foreign: true });
  for (const f of [copy, theirs]) assert.strictEqual((await a.drive.chosen(f.id)).own, null);
  const was = JSON.stringify([copy, theirs]);
  // The sync goes on as if they were not there, also on a new device and after an edit and the trash.
  await a.library.write("songs", a.library.shelf.songs[0], `${SONG}// more\n`); await a.sync.run();
  const b = await device(fake);
  assert.deepStrictEqual([a.titles(), b.titles()], [["One"], ["One"]]);
  await a.library.trash("songs", a.library.shelf.songs[0]); await a.sync.run(); await b.sync.run();
  assert.deepStrictEqual([b.titles(), a.logs, b.logs], [[], [], []]);
  assert.strictEqual(JSON.stringify([copy, theirs]), was);
  const { options } = taking([".soraoto"], async () => true);
  assert.deepStrictEqual((await takeChosen(a.drive, [copy.id, theirs.id], options)).map((f) => f.name), ["Copy of One.soraoto", "Two.soraoto"]);
});

test("the folder and the one of each song can be opened", async () => {
  const fake = new FakeDrive(), a = await device(fake);
  assert.strictEqual(a.drive.place(), null);
  await a.library.addSong(SONG); await a.sync.run();
  const { id } = a.library.shelf.songs[0], root = fake.of("folder")[0], at = (f: string) => `https://drive.google.com/drive/folders/${f}`;
  assert.deepStrictEqual([a.drive.place(), a.drive.place(id), a.drive.audioOf(id)], [at(root.id), at(root.id), null]);
  await a.drive.sendAsset({ song: id, path: "audio/x.wv", sha256: "a".repeat(64), size: 3, sampleRate: 48000, channels: 1, frames: 1 }, new Blob(["abc"]), "One.soraoto", { place: undefined, keep: async () => {} });
  await a.drive.settle((await a.drive.find(fake.of("song")[0].id))!);
  assert.deepStrictEqual([a.drive.place(id), a.drive.audioOf(id)], [at(fake.of("songFolder")[0].id), fake.of("audioFolder")[0].id]);
  // A person moves the song somewhere else.
  const other = fake.bring("Mine", new Blob([])); fake.of("song")[0].parents = [other.id]; fake.touch(fake.of("song")[0]); await a.sync.run();
  assert.strictEqual(a.drive.place(id), at(other.id));
  a.drive.forget();
  assert.deepStrictEqual([a.drive.place(), a.drive.place(id)], [null, null]);
});

test("exported audio lies beside the songs, writes nothing over, and is no part of the sync", async () => {
  const fake = new FakeDrive(), a = await device(fake), shares: number[] = [], big = new Blob([new Uint8Array(20 << 20)]);
  await a.drive.sendExport("One.wav", "audio/wav", new Blob(["abc"]), "書き出し");
  await a.drive.sendExport("One.wav", "audio/wav", big, "書き出し", { progress: (s) => { shares.push(Math.round(s * 100)); } });
  assert.deepStrictEqual(fake.of("export").map((f) => [fake.path(f), f.body!.size]), [["Soraoto/書き出し/One.wav", 3], ["Soraoto/書き出し/One.wav", big.size]]);
  assert.deepStrictEqual(shares, [40, 80, 100]);
  await a.library.addSong(SONG); await a.sync.run();
  assert.deepStrictEqual([fake.of("folder").length, a.titles(), a.logs], [1, ["One"], []]);
  // A folder in the trash is not used again.
  fake.touch(fake.of("exports")[0], { trashed: true });
  await a.drive.sendExport("Two.wav", "audio/wav", new Blob(["abc"]), "書き出し");
  assert.strictEqual(fake.of("exports").length, 2);
  const control = new AbortController();
  await assert.rejects(a.drive.sendExport("x.wav", "audio/wav", big, "書き出し", { signal: control.signal, progress: () => control.abort() }), { name: "AbortError" });
  fake.before = (_, url) => (url.searchParams.get("uploadType") === "resumable" ? Response.json({ error: { errors: [{ reason: "storageQuotaExceeded" }] } }, { status: 403 }) : undefined);
  await assert.rejects(a.drive.sendExport("x.wav", "audio/wav", big, "書き出し"), (e) => e instanceof RemoteError && e.trouble === "full");
});
