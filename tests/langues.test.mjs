// Les cinq langues de l'interface ont exactement les mêmes clés et les mêmes variables : Maku ne charge que la langue
// choisie, sans langue de repli (src/lib/i18n.ts). De même pour les messages du moteur (src-tauri/locales).
//   node --test tests/langues.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** Clé → variables `{{nom}}` du texte, triées. */
export function keys(node, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === "string") out.set(prefix + k, [...v.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort().join(","));
    else keys(v, prefix + k + ".", out);
  }
  return out;
}

/** Écarts d'une langue avec la référence : clés absentes, en trop, vides, ou variables différentes. */
export function gaps(reference, other) {
  const out = [];
  for (const [k, vars] of reference) {
    if (!other.has(k)) out.push(`absente : ${k}`);
    // Une forme du pluriel peut taire le nombre (« un livre ») : seules les variables inconnues sont une erreur.
    else if (other.get(k).split(",").some((v) => v && !vars.split(",").includes(v))) out.push(`variable inconnue : ${k}`);
  }
  for (const k of other.keys()) if (!reference.has(k)) out.push(`en trop : ${k}`);
  return out;
}

const read = (dir, lang) => JSON.parse(readFileSync(new URL(`../${dir}/${lang}.json`, import.meta.url), "utf8"));
const empty = (node) => Object.values(node).some((v) => (typeof v === "string" ? v.trim() === "" : empty(v)));

test("la comparaison voit une clé absente, en trop, ou une variable inconnue", () => {
  const ref = keys({ a: { b: "Bonjour {{nom}}", c: "x" } });
  assert.deepEqual(gaps(ref, keys({ a: { b: "Hello {{nom}}", c: "y" } })), []);
  assert.deepEqual(gaps(ref, keys({ a: { b: "Hello" , c: "y" } })), []);
  assert.deepEqual(gaps(ref, keys({ a: { b: "Hello {{nom}}" } })), ["absente : a.c"]);
  assert.deepEqual(gaps(ref, keys({ a: { b: "Hello {{name}}", c: "y", d: "z" } })), ["variable inconnue : a.b", "en trop : a.d"]);
});

for (const dir of ["src/locales", "src-tauri/locales"]) {
  const langs = ["en", "es", "de", "nl"];
  const fr = read(dir, "fr");
  test(`${dir} : aucun texte vide en français`, () => assert.equal(empty(fr), false));
  for (const lang of langs) {
    test(`${dir} : ${lang} a les clés du français`, () => {
      const other = read(dir, lang);
      assert.deepEqual(gaps(keys(fr), keys(other)), []);
      assert.equal(empty(other), false);
    });
  }
}
