// Construction des paquets d'une version (.github/workflows/paquets.yml) : quels jobs partent, selon les tests déjà
// passés et le choix fait au lancement, et ce que font ses scripts, face à un GitHub simulé.
//   node --test tests/paquets.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const yaml = readFileSync(new URL("../.github/workflows/paquets.yml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

/** Le texte de chaque job, par son nom. */
const jobs = Object.fromEntries(
  yaml.slice(yaml.indexOf("\njobs:\n") + 7).split(/^(?= {2}[a-z]+:\n)/m).filter((b) => /^ {2}[a-z]+:\n/.test(b)).map((b) => [b.slice(2, b.indexOf(":")), b]),
);
const needs = (job) => (/^ {4}needs: \[?([^\]\n]+)/m.exec(jobs[job])?.[1] ?? "").split(", ").filter(Boolean);

/** Déroule les jobs comme GitHub : `verts` (tests déjà passés), `paquets` (choix, vide pour une étiquette), `ratés`. */
function lance({ verts, paquets = "", rates = [] }) {
  const etat = {};
  for (const job of Object.keys(jobs)) {
    const avant = needs(job);
    for (const n of avant) assert.ok(etat[n], `${job} attend ${n}, qui doit le précéder`);
    const si = /^ {4}if: \$\{\{ (.+) \}\}$/m.exec(jobs[job])?.[1] ?? "true";
    const valeurs = Object.fromEntries(avant.map((n) => [n, { result: etat[n], outputs: { verts: String(verts), id: "7" } }]));
    // Sans fonction d'état, GitHub exige que tous les jobs attendus aient réussi.
    const suite = si.includes("cancelled()") || avant.every((n) => etat[n] === "success");
    const part = suite && new Function("needs", "inputs", "cancelled", `return ${si}`)(valeurs, { paquets }, () => false);
    etat[job] = !part ? "skipped" : rates.includes(job) ? "failure" : "success";
  }
  return Object.keys(etat).filter((j) => etat[j] !== "skipped");
}

test("tests déjà verts sur ce commit : pas refaits, et les trois systèmes partent", () => {
  assert.deepEqual(lance({ verts: true }), ["verifie", "brouillon", "macos", "linux", "windows"]);
});

test("tests pas encore verts : refaits d'abord ; s'ils ratent, rien ne se construit", () => {
  assert.deepEqual(lance({ verts: false }), ["verifie", "tests", "brouillon", "macos", "linux", "windows"]);
  assert.deepEqual(lance({ verts: false, rates: ["tests"] }), ["verifie", "tests"]);
});

test("numéro de version faux ou brouillon impossible : rien ne se construit", () => {
  assert.deepEqual(lance({ verts: true, rates: ["verifie"] }), ["verifie"]);
  assert.deepEqual(lance({ verts: true, rates: ["brouillon"] }), ["verifie", "brouillon"]);
});

test("le choix des paquets est respecté", () => {
  assert.deepEqual(lance({ verts: true, paquets: "macos" }), ["verifie", "brouillon", "macos"]);
  assert.deepEqual(lance({ verts: true, paquets: "sans-macos" }), ["verifie", "brouillon", "linux", "windows"]);
  assert.deepEqual(lance({ verts: true, paquets: "tous" }), ["verifie", "brouillon", "macos", "linux", "windows"]);
});

test("aucun système n'attend un autre, et tous remplissent la même version", () => {
  for (const job of ["macos", "linux", "windows"]) assert.deepEqual(needs(job), ["brouillon"]);
  assert.equal(yaml.match(/gh release create/g).length, 1);
  assert.equal(yaml.match(/uses: tauri-apps\/tauri-action/g).length, yaml.match(/releaseId: \$\{\{ needs\.brouillon\.outputs\.id \}\}/g).length);
  assert.ok(!yaml.includes("tagName:"));
});

// Sous Windows, « bash » peut être celui de WSL : celui de Git.
const BASH = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
const sansBash = process.platform === "win32" && !existsSync(BASH) && "Git Bash absent";

/** Lance le script d'une étape avec un faux `gh`, écrit en shell. Rend sa réussite, ses sorties et les appels à `gh`. */
function script(job, etape, gh, env = {}) {
  const debut = jobs[job].indexOf(`- name: ${etape}\n        id:`);
  assert.ok(debut >= 0, `étape « ${etape} » introuvable`);
  const [, corps] = / {8}run: \|\n((?:(?: {10}.*)?\n)+)/.exec(jobs[job].slice(debut));
  const dossier = mkdtempSync(join(tmpdir(), "paquets-"));
  try {
    copyFileSync(new URL("../package.json", import.meta.url), join(dossier, "package.json"));
    writeFileSync(join(dossier, "etape.sh"), `gh() { echo "$*" >> appels; ${gh}\n}\n${corps.replace(/^ {10}/gm, "")}`);
    const r = spawnSync(BASH, ["-e", "etape.sh"], {
      cwd: dossier,
      encoding: "utf8",
      env: { ...process.env, GITHUB_REPOSITORY: "a/b", GITHUB_SHA: "abc", GITHUB_OUTPUT: "sorties", GITHUB_STEP_SUMMARY: "resume", PAQUETS: "tous", ...env },
    });
    const lire = (f) => (existsSync(join(dossier, f)) ? readFileSync(join(dossier, f), "utf8") : "");
    return { ok: r.status === 0, sorties: lire("sorties").trim(), appels: lire("appels"), notes: lire("notes.md"), dit: r.stdout + r.stderr };
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

test("tests de ce commit : verts seulement si GitHub en a trouvé ; muet, ils sont refaits", { skip: sansBash }, () => {
  const verts = (gh) => script("verifie", "Tests de ce commit", gh);
  assert.equal(verts("echo 1").sorties, "verts=true");
  assert.equal(verts("echo 0").sorties, "verts=false");
  const panne = verts("return 1");
  assert.deepEqual([panne.ok, panne.sorties], [true, "verts=false"]);
  // Le même commit, sur main, entièrement vert ; pas une pull request.
  for (const filtre of ["head_sha=abc", "event=push", "branch=main", "status=success"]) assert.ok(panne.appels.includes(filtre), filtre);
});

/** Le faux `gh` du brouillon : le commit de l'étiquette, puis la version telle qu'elle est (`vue`, une commande). */
const github = (vue, commit = "abc") => `case "$*" in
    api*) echo ${commit} ;;
    *isDraft*) ${vue} ;;
    *databaseId*) echo 7 ;;
  esac`;
const ABSENTE = "echo 'release not found' >&2; return 1";

test("brouillon : créé s'il manque, repris s'il existe", { skip: sansBash }, () => {
  const cree = script("brouillon", "Version", github(ABSENTE));
  assert.deepEqual([cree.ok, cree.sorties], [true, "id=7"], cree.dit);
  assert.match(cree.appels, new RegExp(`release create v${VERSION} --draft --verify-tag`));
  assert.match(cree.notes, new RegExp(`^Paquets de Maku v${VERSION}\\.\\n\\n- \\*\\*Windows\\*\\* : \`Maku_`));
  const repris = script("brouillon", "Version", github("echo true"));
  assert.deepEqual([repris.ok, repris.sorties], [true, "id=7"]);
  assert.ok(!repris.appels.includes("create"));
});

test("version déjà publiée : ses paquets ne sont pas remplacés, macOS seul s'y ajoute", { skip: sansBash }, () => {
  const tous = script("brouillon", "Version", github("echo false"));
  assert.deepEqual([tous.ok, tous.sorties], [false, ""]);
  assert.equal(script("brouillon", "Version", github("echo false"), { PAQUETS: "sans-macos" }).ok, false);
  const macos = script("brouillon", "Version", github("echo false"), { PAQUETS: "macos" });
  assert.deepEqual([macos.ok, macos.sorties], [true, "id=7"]);
});

test("autre commit que l'étiquette, ou GitHub en panne : aucune version n'est créée", { skip: sansBash }, () => {
  for (const gh of [github(ABSENTE, "autre"), github("echo 'HTTP 502' >&2; return 1")]) {
    const r = script("brouillon", "Version", gh);
    assert.deepEqual([r.ok, r.sorties], [false, ""]);
    assert.ok(!r.appels.includes("create"));
  }
});
