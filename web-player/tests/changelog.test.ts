// The texts about what changed: their form, both languages, and the version of the app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changelog, changelogPage, checked, latest, releases } from "../scripts/changelog.ts";

const ja = "# 更新履歴\n\n## 0.1.1 (2027-01-02)\n\n- 追加: <b>\n- 修正: 乙\n", en = "# Release history\n\n## 0.1.1 (2027-01-02)\n\n- New: A\n- Fixed: B\n";

test("a text becomes versions, and what is not understood is an error", () => {
  assert.deepEqual(releases(en, "en"), [{ version: "0.1.1", date: "2027-01-02", changes: [{ kind: "New", text: "A" }, { kind: "Fixed", text: "B" }] }]);
  for (const wrong of ["- Added: A", "* New: A", "## 0.1 (2027-01-02)", "Some text"]) assert.throws(() => releases(`${en}${wrong}\n`, "en"), /changelog\/en\.md, line 7/);
});

test("both languages tell of the same changes, and the newest is the version of the app", () => {
  const both = (e: string) => ({ ja: releases(ja, "ja"), en: releases(e, "en") });
  assert.doesNotThrow(() => checked(both(en), "0.1.1"));
  for (const other of [en.replace("Fixed", "Changed"), en.replace("- New: A\n", ""), en.replace("01-02", "01-03")]) assert.throws(() => checked(both(other), "0.1.1"), /same changes/);
  assert.throws(() => checked(both(en), "0.1.2"), /package\.json has 0\.1\.2/);
});

test("the app takes only the newest version, and the page has them all", () => {
  const all = changelog();
  assert.deepEqual(latest(), { ja: all.ja[0], en: all.en[0] });
  for (const language of ["ja", "en"] as const) assert.deepEqual([...changelogPage(language).matchAll(/<h2 id="v([^"]+)"/g)].map((m) => m[1]), all[language].map((r) => r.version));
});
