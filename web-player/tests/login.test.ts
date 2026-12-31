import assert from "node:assert/strict";
import { test } from "node:test";
import { SCOPES } from "../src/core/sync/drive.ts";
import { askUrl, keyIn, troubleIn } from "../src/core/sync/login.ts";

const answer = (o: Record<string, string> = {}) => `#${new URLSearchParams({ state: "s", access_token: "a", token_type: "Bearer", expires_in: "3600", scope: SCOPES, ...o })}`;
test("the question to Google shows nothing to the user and names the account", () => {
  const q = new URL(askUrl("id", "https://soraoto.app/", "s", "a@example.com")).searchParams;
  assert.deepEqual(Object.fromEntries(q), { client_id: "id", redirect_uri: "https://soraoto.app/", response_type: "token", scope: SCOPES, state: "s", prompt: "none", login_hint: "a@example.com" });
  assert.equal(new URL(askUrl("id", "https://soraoto.app/", "s", "")).searchParams.has("login_hint"), false);
});
test("a question that the user asked for may show the page of Google", () => {
  assert.equal(new URL(askUrl("id", "https://soraoto.app/", "s", "", false)).searchParams.has("prompt"), false);
});
test("Google that has to ask the user is no failure", () => {
  const of = (o: Record<string, string>) => troubleIn(new URLSearchParams(o));
  assert.equal(of({ error: "interaction_required" }), "");
  assert.equal(of({ error: "access_denied" }), "failed");
  assert.equal(of({ access_token: "a" }), "scopes");
});
test("only a whole answer to our own question is a key", () => {
  assert.deepEqual(keyIn(answer(), "s", 1000), { token: "a", until: 1000 + 3540_000 });
  assert.equal(keyIn(answer(), "other"), null);
  assert.equal(keyIn(answer(), null), null);
  assert.equal(keyIn(answer({ scope: SCOPES.split(" ")[0] }), "s"), null);
  assert.equal(keyIn(answer({ expires_in: "" }), "s"), null);
  assert.equal(keyIn("#error=interaction_required&state=s", "s"), null);
});
