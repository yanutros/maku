// Envoi au Microsoft Store (scripts/submit-microsoft.mjs), face à une API simulée.
//   node --test tests/microsoft.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { readNotes } from "../scripts/submit-amazon.mjs";
import { NOTES, packageVersion, submit } from "../scripts/submit-microsoft.mjs";

const MB = 1024 * 1024;

/** API de Microsoft simulée : `over` remplace des réponses (« MÉTHODE chemin » → [statut, corps], ou une liste de réponses). */
function store(over = {}) {
  const calls = [];
  const waits = [];
  const warnings = [];
  const answers = {
    "POST /locataire/oauth2/token": [200, { access_token: "jeton" }],
    "GET /app": [200, { id: "app", lastPublishedApplicationSubmission: { id: "s1" } }],
    "GET /app/submissions/s1": [200, { applicationPackages: [{ version: "0.53.0.0" }] }],
    "POST /app/submissions": [201, {
      id: "s2",
      targetPublishMode: "Immediate",
      visibility: "Public",
      fileUploadUrl: "https://stockage.test/envoi?sig=a+b%2Fc&sp=rwl",
      applicationPackages: [{ id: "p1", fileName: "ancien.msix", fileStatus: "Uploaded", version: "0.53.0.0" }],
      listings: {
        "fr-fr": { baseListing: { title: "Maku", releaseNotes: "avant" }, platformOverrides: {} },
        de: { baseListing: { title: "Maku" } },
        "ja-jp": { baseListing: { title: "Maku" } },
      },
    }],
    "PUT /app/submissions/s2": [200, {}],
    "PUT bloc": [201, null],
    "PUT liste": [201, null],
    "POST /app/submissions/s2/commit": [202, { status: "CommitStarted" }],
    "GET /app/submissions/s2/status": [[200, { status: "CommitStarted" }], [200, { status: "PreProcessing" }]],
    "DELETE /app/submissions/s2": [204, null],
    ...over,
  };
  const http = async (url, { method = "GET", headers = {}, body: sent } = {}) => {
    const u = new URL(url);
    const path = u.host === "stockage.test" ? { block: "bloc", blocklist: "liste" }[u.searchParams.get("comp")] : u.pathname.replace("/v1.0/my/applications", "");
    const key = `${method} ${path}`;
    calls.push({ key, url, headers, sent });
    let answer = answers[key];
    assert.ok(answer, `appel inattendu : ${key}`);
    if (Array.isArray(answer[0])) answer = answer.length > 1 ? answer.shift() : answer[0];
    const [status, body] = answer;
    return new Response(body === null ? null : JSON.stringify(body), { status });
  };
  const zip = Buffer.alloc(9 * MB, "z");
  const run = () =>
    submit({
      productId: "app", tenantId: "locataire", clientId: "id", clientSecret: "secret", zip, name: "Maku.msix", version: "0.53.1.0",
      notes: { fr: "nouveau", en: "new", de: "neu" }, http, wait: async (ms) => waits.push(ms), warn: (m) => warnings.push(m),
    });
  return { run, calls, waits, warnings, zip, all: (key) => calls.filter((c) => c.key === key), did: (key) => calls.find((c) => c.key === key) };
}

test("la version du paquet est celle de build-msix.ps1", () => {
  assert.equal(packageVersion("v0.53.1"), "0.53.1.0");
  assert.throws(() => packageVersion("jellyfin-v1.4.0"), /invalide/);
  assert.throws(() => packageVersion(undefined), /invalide/);
});

test("le paquet est remplacé et la fiche gardée, avec les nouveautés de chaque langue", async () => {
  const s = store();
  assert.equal(await s.run(), "soumise");
  const sent = JSON.parse(s.did("PUT /app/submissions/s2").sent);
  assert.deepEqual(sent.applicationPackages, [
    { id: "p1", fileName: "ancien.msix", fileStatus: "PendingDelete", version: "0.53.0.0" },
    { fileName: "Maku.msix", fileStatus: "PendingUpload", minimumDirectXVersion: "None", minimumSystemRam: "None" },
  ]);
  assert.deepEqual(sent.listings["fr-fr"], { baseListing: { title: "Maku", releaseNotes: "nouveau" }, platformOverrides: {} });
  assert.equal(sent.listings.de.baseListing.releaseNotes, "neu");
  // Une langue sans traduction : l'anglais.
  assert.equal(sent.listings["ja-jp"].baseListing.releaseNotes, "new");
  assert.equal(sent.visibility, "Public");
  assert.equal(s.did("PUT /app/submissions/s2").headers.Authorization, "Bearer jeton");
  assert.deepEqual(s.warnings, []);
  assert.ok(!s.did("DELETE /app/submissions/s2"));
});

test("l'archive est envoyée entière, par morceaux, avant la soumission", async () => {
  const s = store();
  await s.run();
  const blocks = s.all("PUT bloc");
  assert.deepEqual(blocks.map((b) => b.sent.length), [4 * MB, 4 * MB, MB]);
  assert.ok(Buffer.concat(blocks.map((b) => b.sent)).equals(s.zip));
  const ids = blocks.map((b) => new URL(b.url).searchParams.get("blockid"));
  const list = s.did("PUT liste");
  assert.deepEqual([...list.sent.matchAll(/<Latest>(.*?)<\/Latest>/g)].map((m) => m[1]), ids);
  assert.equal(new Set(ids).size, 3);
  // Le « + » de la signature est gardé, et le jeton de l'API n'est pas donné au stockage.
  for (const c of [...blocks, list]) {
    assert.equal(new URL(c.url).searchParams.get("sig"), "a+b/c");
    assert.equal(c.headers.Authorization, undefined);
  }
  const order = s.calls.map((c) => c.key);
  assert.ok(order.indexOf("PUT liste") > order.lastIndexOf("PUT bloc"));
  assert.ok(order.indexOf("POST /app/submissions/s2/commit") > order.indexOf("PUT liste"));
});

test("le résultat attend la vérification de Microsoft", async () => {
  const s = store();
  await s.run();
  assert.equal(s.all("GET /app/submissions/s2/status").length, 2);
  assert.deepEqual(s.waits, [15_000, 15_000]);
});

test("une soumission déjà en cours n'est pas touchée", async () => {
  const s = store({ "GET /app": [200, { pendingApplicationSubmission: { id: "autre" }, lastPublishedApplicationSubmission: { id: "s1" } }] });
  await assert.rejects(s.run(), /déjà en cours/);
  assert.equal(s.calls.length, 2);
});

test("une version déjà en ligne, ou plus ancienne, n'est pas envoyée", async () => {
  const online = (version) => store({ "GET /app/submissions/s1": [200, { applicationPackages: [{ version }] }] });
  const same = online("0.53.1.0");
  assert.equal(await same.run(), "déjà en ligne");
  const newer = online("0.100.0.0");
  await assert.rejects(newer.run(), /plus récente/);
  for (const s of [same, newer]) assert.ok(!s.did("POST /app/submissions"));
  assert.equal(await online("0.9.0.0").run(), "soumise");
});

test("une publication différée est signalée", async () => {
  const s = store();
  const draft = { id: "s2", targetPublishMode: "Manual", fileUploadUrl: "https://stockage.test/envoi?sig=a", listings: { fr: {} } };
  const t = store({ "POST /app/submissions": [201, draft] });
  assert.equal(await t.run(), "soumise");
  assert.match(t.warnings[0], /Manual/);
  assert.deepEqual(s.warnings, []);
});

test("un échec avant la soumission, ou un refus, supprime la soumission créée", async () => {
  for (const [over, message] of [
    [{ "PUT /app/submissions/s2": [400, { code: "InvalidParameterValue" }] }, /Mise à jour de la soumission : HTTP 400.*InvalidParameterValue/],
    [{ "PUT bloc": [403, null] }, /Envoi du paquet : HTTP 403/],
    [{ "PUT liste": [400, null] }, /Assemblage du paquet : HTTP 400/],
    [{ "POST /app/submissions/s2/commit": [409, null] }, /Soumission : HTTP 409/],
    [{ "POST /app/submissions": [201, { id: "s2", fileUploadUrl: "https://stockage.test/envoi?sig=a" }] }, /fiche absente/],
    [{ "GET /app/submissions/s2/status": [200, { status: "CommitFailed", statusDetails: { errors: [{ code: "InvalidState", details: "paquet refusé" }] } }] }, /CommitFailed.*InvalidState : paquet refusé/],
  ]) {
    const s = store(over);
    await assert.rejects(s.run(), message);
    assert.ok(s.did("DELETE /app/submissions/s2"), String(message));
  }
});

test("une fois soumise, la version n'est jamais supprimée faute de connaître son état", async () => {
  const lost = store({ "GET /app/submissions/s2/status": [500, null] });
  await assert.rejects(lost.run(), /État de la soumission : HTTP 500/);
  const slow = store({ "GET /app/submissions/s2/status": [200, { status: "CommitStarted" }] });
  await assert.rejects(slow.run(), /vérifie encore/);
  assert.equal(slow.waits.length, 80);
  for (const s of [lost, slow]) assert.ok(!s.did("DELETE /app/submissions/s2"));
});

test("un nettoyage raté ne masque pas l'erreur d'origine", async () => {
  const s = store({ "PUT bloc": [403, null], "DELETE /app/submissions/s2": [500, null] });
  await assert.rejects(s.run(), /Envoi du paquet : HTTP 403/);
  assert.match(s.warnings[0], /à supprimer/);
});

// Au passage à une nouvelle version, ce test rappelle d'écrire ses nouveautés pour le Store.
test("scripts/microsoft-nouveautes.json décrit la version actuelle, dans les langues de Maku", () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const notes = readNotes(read(NOTES), `v${JSON.parse(read("package.json")).version}`, NOTES);
  // 1 500 caractères : la limite du Store.
  for (const l of ["fr", "en", "de", "es", "nl"]) assert.ok(notes[l]?.length > 20 && notes[l].length <= 1500, l);
  assert.throws(() => readNotes('{"version":"0.1.0","en":"new"}', "v0.53.1", NOTES), /microsoft-nouveautes\.json/);
});
