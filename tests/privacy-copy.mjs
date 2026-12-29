// The listing summary and first-run page must not contradict optional sharing.
import assert from "node:assert/strict";
import fs from "node:fs";
import { STR } from "../assets/i18n.js";

for (const [lang, background] of [["en", /background check/i], ["ru", /фонов\S* провер/i]]) {
  const { welcomeLead, welcomeH2, sharedText, sharedHint } = STR[lang];
  const locale = JSON.parse(fs.readFileSync(new URL(`../_locales/${lang}/messages.json`, import.meta.url)));
  assert.doesNotMatch(locale.extDescription.message + " " + welcomeLead,
    /data stays on your device|all data stays|данные только в браузере|все данные хранятся/i);
  for (const surface of [welcomeH2, sharedText, sharedHint]) assert.match(surface, background);
}
console.log("privacy-copy: 8/8 passed");
