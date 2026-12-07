import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("configures shadcn with the approved greenhouse token contract", async () => {
  const config = JSON.parse(
    await readFile(new URL("../../components.json", import.meta.url), "utf8"),
  );
  const css = await readFile(
    new URL("../../app/globals.css", import.meta.url),
    "utf8",
  );

  assert.equal(config.style, "new-york");
  assert.equal(config.rsc, true);
  assert.equal(config.tailwind.baseColor, "neutral");
  assert.equal(config.tailwind.cssVariables, true);
  assert.equal(config.iconLibrary, "lucide");
  assert.match(css, /--primary:\s*#193527;/i);
  assert.match(css, /--sidebar:\s*#193527;/i);
  assert.match(css, /--background:\s*#faf9f6;/i);
  assert.match(css, /--destructive:\s*#b9413a;/i);
  assert.match(
    css,
    /body\s*\{[^}]*font-family:\s*"Noto Sans Thai",\s*"Leelawadee UI",\s*Tahoma,\s*Arial,\s*sans-serif;/i,
  );

  const definedCustomProperties = new Set(
    [...css.matchAll(/(--[a-z0-9_-]+)\s*:/gi)].map((match) => match[1]),
  );
  const unresolvedCustomProperties = [
    ...new Set(
      [...css.matchAll(/var\((--[a-z0-9_-]+)/gi)]
        .map((match) => match[1])
        .filter((property) => !definedCustomProperties.has(property)),
    ),
  ].sort();

  assert.deepEqual(unresolvedCustomProperties, []);
});

test("keeps only the shadcn design system in the active application", async () => {
  const packageJson = JSON.parse(
    await readFile(new URL("../../package.json", import.meta.url), "utf8"),
  );
  const [layout, entry] = await Promise.all([
    readFile(new URL("../../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../components/greenhouse-dashboard.tsx", import.meta.url), "utf8"),
  ]);

  assert.equal(packageJson.dependencies["@astryxdesign/core"], undefined);
  assert.equal(packageJson.dependencies["@astryxdesign/theme-neutral"], undefined);
  assert.equal(packageJson.dependencies["@astryxdesign/cli"], undefined);
  assert.doesNotMatch(layout + entry, /@astryxdesign/);
});
