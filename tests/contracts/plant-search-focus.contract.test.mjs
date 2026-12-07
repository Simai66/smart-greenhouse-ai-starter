import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("routes global plant search to one-time detail focus without changing other destinations", async () => {
  const app = await readFile(
    new URL("../../components/greenhouse/greenhouse-app.tsx", import.meta.url),
    "utf8",
  );

  assert.match(app, /setPlantFocusId\(result\.plantId\)/);
  assert.match(app, /plantFocusId=\{plantFocusId\}/);
  assert.match(app, /onPlantFocusHandled=\{\(\) => setPlantFocusId\(null\)\}/);
  assert.match(app, /if \(result\.alertId\)/);
  assert.match(app, /navigate\(result\.page\)/);
});

test("opens focused plant details and avoids presenting a fallback as a stale search match", async () => {
  const [app, plants] = await Promise.all([
    readFile(new URL("../../components/greenhouse/greenhouse-app.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../components/greenhouse/views/plants-view.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(plants, /plantFocusId\?: string \| null/);
  assert.match(plants, /onPlantFocusHandled: \(\) => void/);
  assert.match(app, /key=\{plantFocusRevision\}/);
  assert.match(app, /setPlantFocusRevision\(\(revision\) => revision \+ 1\)/);
  assert.match(plants, /useState<"zone" \| "plant">\(\(\) => plantFocusId \? "plant" : "zone"\)/);
  assert.match(plants, /useState\(\(\) => Boolean\(plantFocusId\)\)/);
  assert.match(plants, /plantFocusId \? undefined : plants\[0\]/);
  assert.match(plants, /<Sheet open=\{Boolean\(isMobile && sheetOpen && selected\)\}/);
  assert.match(plants, /hidden lg:block/);
  assert.match(plants, /disabled=\{plant\.confidence === null\}/);
});

test("separates dynamic Thai evidence and device names with spaces", async () => {
  const [plants, dialog] = await Promise.all([
    readFile(new URL("../../components/greenhouse/views/plants-view.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../components/greenhouse/device-command-dialog.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(plants, /ยังไม่มีหลักฐานภาพของ \{plant\.name\}/);
  assert.match(plants, /alt=\{"หลักฐานภาพของ " \+ plant\.name\}/);
  assert.match(dialog, /ยืนยันการ\{pending\?\.nextActive \? "เปิด" : "ปิด"\} \{pending\?\.device\.name\}/);
});

test("hands mobile search selection to its destination after the search dialog closes", async () => {
  const app = await readFile(
    new URL("../../components/greenhouse/greenhouse-app.tsx", import.meta.url),
    "utf8",
  );

  assert.ok(/event\.preventDefault\(\);\s+document\.getElementById\("main-content"\)\?\.focus\(\{ preventScroll: true \}\);\s+chooseSearch\(result\);/.test(app), "Expected keyboard focus to reach main for results without a destination dialog");
  assert.match(app, /onCloseAutoFocus=\{completeMobileSearch\}/);
  assert.match(app, /idPrefix="mobile-search"[^\n]+onChoose=\{queueMobileSearch\}/);
});
