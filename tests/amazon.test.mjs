// Envoi à l'Amazon Appstore (scripts/submit-amazon.mjs), face à une API simulée.
//   node --test tests/amazon.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { notesFor, readNotes, submit, versionCode } from "../scripts/submit-amazon.mjs";

/** API d'Amazon simulée : `over` remplace des réponses (« MÉTHODE chemin » → [statut, corps]). */
function amazon(over = {}) {
  const calls = [];
  const answers = {
    "POST /auth/o2/token": [200, { access_token: "jeton" }],
    "GET /edits": [200, null],
    "POST /edits": [200, { id: "e1" }],
    "GET /edits/e1": [200, { id: "e1" }],
    "DELETE /edits/e1": [204, null],
    "GET /edits/e1/apks": [200, [{ id: "a1", versionCode: 53000 }]],
    "GET /edits/e1/apks/a1": [200, { id: "a1" }],
    "PUT /edits/e1/apks/a1/replace": [200, { id: "a1", versionCode: 53001 }],
    "GET /edits/e1/listings": [200, { listings: { "fr-FR": {}, "de-DE": {}, "ja-JP": {} } }],
    "GET /edits/e1/listings/fr-FR": [200, { language: "fr-FR", title: "Maku", keywords: ["films"] }],
    "PUT /edits/e1/listings/fr-FR": [200, {}],
    "GET /edits/e1/listings/de-DE": [200, { language: "de-DE", title: "Maku", recentChanges: "alt" }],
    "PUT /edits/e1/listings/de-DE": [200, {}],
    "GET /edits/e1/listings/ja-JP": [200, { language: "ja-JP", title: "Maku" }],
    "PUT /edits/e1/listings/ja-JP": [200, {}],
    "POST /edits/e1/commit": [200, { id: "e1" }],
    ...over,
  };
  const http = async (url, { method = "GET", headers = {}, body: sent } = {}) => {
    const path = new URL(url).pathname.replace("/api/appstore/v1/applications/app", "");
    const key = `${method} ${path}`;
    calls.push({ key, headers, sent });
    assert.ok(answers[key], `appel inattendu : ${key}`);
    const [status, body] = answers[key];
    return new Response(body === null ? null : JSON.stringify(body), { status, headers: { etag: `etag ${path}` } });
  };
  const run = () =>
    submit({ appId: "app", clientId: "id", clientSecret: "secret", apk: Buffer.from("apk"), name: "Maku.apk", code: 53001, notes: { fr: "nouveau", en: "new", de: "neu" }, http });
  return { run, calls, did: (key) => calls.find((c) => c.key === key) };
}

test("le versionCode est celui de Tauri", () => {
  assert.equal(versionCode("v0.53.1"), 53001);
  assert.equal(versionCode("v1.2.3"), 1002003);
  assert.throws(() => versionCode("jellyfin-v1.4.0"), /invalide/);
  assert.throws(() => versionCode(undefined), /invalide/);
});

test("l'APK est remplacé puis la version soumise, chacun avec son ETag", async () => {
  const a = amazon();
  assert.equal(await a.run(), "soumise");
  assert.equal(a.did("PUT /edits/e1/apks/a1/replace").headers["If-Match"], "etag /edits/e1/apks/a1");
  assert.equal(a.did("POST /edits/e1/commit").headers["If-Match"], "etag /edits/e1");
  assert.equal(a.did("POST /edits/e1/commit").headers.Authorization, "Bearer jeton");
  assert.ok(!a.did("DELETE /edits/e1"));
});

test("les nouveautés vont dans chaque langue de la fiche, sans toucher au reste, avant la soumission", async () => {
  const a = amazon();
  await a.run();
  const put = (l) => a.did(`PUT /edits/e1/listings/${l}`);
  assert.deepEqual(JSON.parse(put("fr-FR").sent), { language: "fr-FR", title: "Maku", keywords: ["films"], recentChanges: "nouveau" });
  assert.equal(JSON.parse(put("de-DE").sent).recentChanges, "neu");
  // Une langue sans traduction : l'anglais.
  assert.equal(JSON.parse(put("ja-JP").sent).recentChanges, "new");
  assert.equal(put("de-DE").headers["If-Match"], "etag /edits/e1/listings/de-DE");
  assert.equal(a.calls.at(-1).key, "POST /edits/e1/commit");
});

test("les nouveautés sont celles de la version envoyée", () => {
  assert.deepEqual(readNotes('{"version":"0.53.1","en":"new"}', "v0.53.1"), { en: "new" });
  assert.throws(() => readNotes('{"version":"0.53.0","en":"new"}', "v0.53.1"), /0\.53\.0, pas v0\.53\.1/);
  assert.throws(() => readNotes('{"version":"0.53.1","fr":"nouveau"}', "v0.53.1"), /anglais/);
});

// Au passage à une nouvelle version, ce test rappelle d'écrire ses nouveautés pour Amazon.
test("scripts/amazon-nouveautes.json décrit la version actuelle, dans les langues de Maku", () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const notes = readNotes(read("scripts/amazon-nouveautes.json"), `v${JSON.parse(read("package.json")).version}`);
  for (const l of ["fr", "en", "de", "es", "nl"]) assert.ok(notes[l]?.length > 20 && notes[l].length <= 1000, l);
  assert.equal(notesFor(notes, "de-DE"), notes.de);
});

test("une version déjà en ligne n'est pas renvoyée", async () => {
  const a = amazon({ "GET /edits/e1/apks": [200, [{ id: "a1", versionCode: 53001 }]] });
  assert.equal(await a.run(), "déjà en ligne");
  assert.ok(!a.did("PUT /edits/e1/apks/a1/replace"));
  assert.ok(a.did("DELETE /edits/e1"));
});

test("un brouillon ouvert dans la console n'est pas touché", async () => {
  const a = amazon({ "GET /edits": [200, { id: "autre" }] });
  await assert.rejects(a.run(), /brouillon est déjà ouvert/);
  assert.ok(a.calls.every((c) => c.key.startsWith("GET") || c.key === "POST /auth/o2/token"));
});

test("une version encore en validation est expliquée", async () => {
  await assert.rejects(amazon({ "POST /edits": [412, null] }).run(), /412.*validation/);
});

test("un échec supprime le brouillon et ne soumet rien", async () => {
  for (const [over, message] of [
    [{ "PUT /edits/e1/apks/a1/replace": [500, null] }, /Envoi de l'APK : HTTP 500/],
    [{ "PUT /edits/e1/apks/a1/replace": [200, { versionCode: 1 }] }, /53001 attendu/],
    [{ "GET /edits/e1/apks": [200, [{ id: "a1" }, { id: "a2" }]] }, /un seul APK attendu/],
    [{ "GET /edits/e1/apks": [200, [{ id: "a1", versionCode: 54000 }]] }, /plus récente/],
    [{ "PUT /edits/e1/listings/de-DE": [412, null] }, /Nouveautés de la fiche de-DE : HTTP 412/],
  ]) {
    const a = amazon(over);
    await assert.rejects(a.run(), message);
    assert.ok(a.did("DELETE /edits/e1"));
    assert.ok(!a.did("POST /edits/e1/commit"));
  }
});

test("un nettoyage raté ne masque pas l'erreur d'origine", async () => {
  const a = amazon({ "POST /edits/e1/commit": [403, { error: "fiche incomplète" }], "DELETE /edits/e1": [500, null] });
  await assert.rejects(a.run(), /Soumission : HTTP 403.*fiche incomplète/);
});
