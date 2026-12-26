import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the introduction page has the icon of the app", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.equal(read("../../site/public/icon.svg"), read("../public/icons/icon.svg"));
});
