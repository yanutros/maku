// Une couleur de l'interface va avec ses icônes : celles de la fenêtre (Rust), du lanceur et de la télé (Android).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const there = (file) => assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${file} manque`);
const names = (source, pattern) => [...source.match(pattern)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);

const page = read("src/lib/theme.ts");
const themes = names(page, /THEMES = \[([^\]]+)\]/);
const css = read("src/app.css");
const android = "src-tauri/gen/android/app/src/main";

test("chaque couleur a son style et son icône de fenêtre", () => {
  const rust = read("src-tauri/src/commands/app.rs");
  for (const theme of themes) {
    there(`src-tauri/icons/themes/${theme}.png`);
    // Le jaune est la couleur par défaut : celle de :root, et de la dernière branche du Rust.
    if (theme === "jaune") continue;
    assert.ok(css.includes(`[data-theme="${theme}"]`), `${theme} : pas de style`);
    assert.ok(rust.includes(`"${theme}" => include_bytes!("../../icons/themes/${theme}.png")`), `${theme} : icône absente du Rust`);
  }
});

test("chaque couleur a son entrée du lanceur, ses icônes et sa bannière sur Android", () => {
  assert.deepEqual(names(read(`${android}/java/io/github/yanutros/plexr/PlaybackRules.kt`), /THEMES = listOf\(([^)]+)\)/).sort(), [...themes].sort());
  const manifest = read(`${android}/AndroidManifest.xml`);
  for (const theme of themes.filter((t) => t !== "jaune")) {
    const alias = manifest.split("<activity-alias").find((part) => part.includes(`".Icon${theme[0].toUpperCase()}${theme.slice(1)}"`));
    assert.ok(alias, `${theme} : pas d'entrée du lanceur`);
    for (const icon of [`@mipmap/ic_launcher_${theme}"`, `@mipmap/ic_launcher_round_${theme}"`, `@drawable/banner_${theme}"`]) assert.ok(alias.includes(icon), `${theme} : ${icon}`);
    there(`${android}/res/drawable-xhdpi/banner_${theme}.png`);
    there(`${android}/res/mipmap-anydpi-v26/ic_launcher_${theme}.xml`);
    for (const density of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"])
      for (const kind of ["", "_round", "_foreground"]) there(`${android}/res/mipmap-${density}/ic_launcher${kind}_${theme}.png`);
  }
});

test("chaque fond a son style, à la teinte de sa pastille", () => {
  for (const background of names(page, /BACKGROUNDS = \[([^\]]+)\]/).filter((b) => b !== "nuit")) {
    const color = page.match(new RegExp(`  ${background}: "(#\\w+)"`))[1];
    assert.ok(css.includes(`[data-background="${background}"] {`), `${background} : pas de style`);
    assert.match(css.split(`[data-background="${background}"] {`)[1].split("}")[0], new RegExp(`--bg: ${color};`));
  }
});
