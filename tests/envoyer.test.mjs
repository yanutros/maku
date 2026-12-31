// Envoi sur main par une branche d'essai (scripts/envoyer.mjs), face à un git et un GitHub simulés, et ce que les
// workflows en attendent.
//   node --test tests/envoyer.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { bilan, envoyer } from "../scripts/envoyer.mjs";

const COMMIT = "c".repeat(40);
const BRANCHE = `verif/${"c".repeat(12)}`;
const lire = (chemin) => readFileSync(new URL(`../${chemin}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const controle = (name, conclusion, over = {}) => ({ name, status: conclusion ? "completed" : "in_progress", conclusion, head_branch: BRANCHE, html_url: "https://exemple.test", ...over });

/** Déroule un envoi. `etapes` : ce que GitHub répond à chaque question ; `mains` : où est main à chaque lecture. */
async function essai({ etapes = [], mains = ["m"], base = "m", existe = false } = {}) {
  const pousses = [];
  const dits = [];
  let heure = 0;
  const suivant = (l) => (l.length > 1 ? l.shift() : l[0]);
  const run = (programme, args) => {
    const ligne = args.join(" ");
    if (programme === "gh") {
      const e = suivant(etapes);
      if (e === "panne") throw new Error("réseau");
      return JSON.stringify({ workflow_runs: e });
    }
    if (ligne === "rev-parse HEAD") return COMMIT;
    if (ligne === "rev-parse origin/main") return suivant(mains);
    if (args[0] === "merge-base") return base;
    if (args[0] === "ls-remote") return existe ? "x" : "";
    if (args[0] === "push") pousses.push(args.slice(3).join(" "));
    return "";
  };
  const ok = await envoyer({ run, attendre: async (ms) => void (heure += ms), dire: (t) => dits.push(t), maintenant: () => heure });
  return { ok, pousses, dits: dits.join("\n") };
}
const ESSAI = `${COMMIT}:refs/heads/${BRANCHE}`;
const MAIN = `${COMMIT}:refs/heads/main`;

test("tout est vert : main avance, et la branche d'essai s'en va", async () => {
  const r = await essai({ etapes: [[], [controle("Tests"), controle("Android", "success")], [controle("Tests", "success"), controle("Android", "success")]] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.pousses, [ESSAI, MAIN, `--delete ${BRANCHE}`]);
});

test("un contrôle rouge, annulé ou expiré : main ne bouge pas", async () => {
  for (const c of ["failure", "cancelled", "timed_out"]) {
    const r = await essai({ etapes: [[controle("Tests", "success"), controle("Apple", c)]] });
    assert.deepEqual([r.ok, r.pousses], [false, [ESSAI]], c);
    assert.match(r.dits, /Apple/);
  }
});

test("les tests manquent ou un contrôle tourne encore : on attend, jusqu'à la limite", async () => {
  assert.equal(bilan([]).etat, "attente");
  assert.equal(bilan([controle("Android", "success")]).etat, "attente");
  assert.equal(bilan([controle("Tests", "success"), controle("Apple")]).etat, "attente");
  assert.deepEqual((await essai({ etapes: [[controle("Tests")]] })).pousses, [ESSAI]);
});

test("seuls comptent les contrôles de la branche d'essai", async () => {
  const r = await essai({ etapes: [[controle("Tests", "success", { head_branch: "autre" })]] });
  assert.deepEqual([r.ok, r.pousses], [false, [ESSAI]]);
});

test("main a avancé, avant ou pendant : rien n'y est poussé", async () => {
  assert.deepEqual((await essai({ base: "vieux" })).pousses, []);
  const pendant = await essai({ etapes: [[controle("Tests", "success")]], mains: ["m", "autre"] });
  assert.deepEqual([pendant.ok, pendant.pousses], [false, [ESSAI]]);
});

test("déjà envoyé, repris après une coupure, réseau en panne", async () => {
  const deja = await essai({ mains: [COMMIT] });
  assert.deepEqual([deja.ok, deja.pousses], [true, []]);
  const vert = [controle("Tests", "success")];
  assert.deepEqual((await essai({ existe: true, etapes: [vert] })).pousses, [MAIN, `--delete ${BRANCHE}`]);
  assert.equal((await essai({ etapes: ["panne", "panne", vert] })).ok, true);
});

test("workflows : la branche d'essai lance les contrôles, et main garde les noms que sa protection exige", () => {
  for (const f of ["tests", "android", "apple"]) assert.match(lire(`.github/workflows/${f}.yml`), /branches: \[main, "verif\/\*\*"\]/, f);
  const tests = lire(".github/workflows/tests.yml");
  assert.match(tests, /^name: Tests$/m);
  for (const nom of ["Versions, contrat, lint et types", "Interface (${{ matrix.appareil }})", "Application (cargo test)", "Maku Server (cargo test)"]) assert.ok(tests.includes(`    name: ${nom}\n`), nom);
  assert.ok(tests.includes("appareil: [pc, tv, telephone, safari]"));
});

test("workflows : chaque appareil passe toutes ses parties, et les tests ne sont sautés que sur main", () => {
  const tests = lire(".github/workflows/tests.yml");
  const parties = {};
  for (const [, appareil, partie, total] of tests.matchAll(/appareil: (\w+), navigateur: \w+, partie: (\d)\/(\d)/g)) (parties[appareil] ??= []).push([+partie, +total]);
  assert.deepEqual(Object.keys(parties).sort(), ["pc", "safari", "telephone", "tv"]);
  for (const [appareil, l] of Object.entries(parties)) assert.deepEqual(l, l.map((_, i) => [i + 1, l.length]), appareil);
  assert.ok(tests.includes("--shard=${{ matrix.partie }}"));
  assert.ok(tests.includes("if: ${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}"));
  assert.ok(tests.includes('startswith("verif/")'));
  assert.ok(tests.includes("if: ${{ needs.essais.result != 'success' && needs.deja.outputs.verts != 'true' }}"));
});

test("images de référence : tous les essais qui en comparent portent @images, pour les lancer seuls sous Windows", () => {
  const dossier = new URL("./", import.meta.url);
  let comparaisons = 0;
  for (const f of readdirSync(dossier).filter((n) => n.endsWith(".spec.ts"))) {
    for (const bloc of lire(`tests/${f}`).split(/^(?=\s*test\()/m)) {
      if (!bloc.includes("toHaveScreenshot(")) continue;
      comparaisons++;
      assert.match(bloc.split("\n")[0], /\{ tag: "@images" \}/, f);
    }
  }
  assert.ok(comparaisons > 0);
});
