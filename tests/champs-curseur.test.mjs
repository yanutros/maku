// Un champ sans marge à gauche, posé dans une pilule (recherche…), ne doit pas garder l'arrondi commun des champs
// (app.css) : il rogne le curseur et la première lettre.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const fichiers = (dossier) =>
  readdirSync(dossier, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? fichiers(join(dossier, e.name)) : [join(dossier, e.name)]));

test("les champs de saisie sans marge n'ont pas de coins arrondis", () => {
  let vus = 0;
  for (const f of fichiers("src").filter((f) => f.endsWith(".svelte"))) {
    const source = readFileSync(f, "utf8");
    const style = source.slice(source.lastIndexOf("<style")).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selecteur, regles] of style.matchAll(/([^{}]*\binput\s*)\{([^{}]*)\}/g)) {
      // Les curseurs de volume ne se saisissent pas.
      if (selecteur.includes(".volume") || !/padding:\s*(0|\d+px 0);/.test(regles)) continue;
      vus++;
      assert.match(regles, /border-radius:\s*0;/, `${f} : ${selecteur.trim()}`);
    }
  }
  assert.ok(vus >= 4, `${vus} champs trouvés`);
});
