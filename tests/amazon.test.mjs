// Envoi à l'Amazon Appstore (scripts/submit-amazon.mjs), face à une API simulée.
//   node --test tests/amazon.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { submit, versionCode } from "../scripts/submit-amazon.mjs";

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
    "POST /edits/e1/commit": [200, { id: "e1" }],
    ...over,
  };
  const http = async (url, { method = "GET", headers = {} } = {}) => {
    const path = new URL(url).pathname.replace("/api/appstore/v1/applications/app", "");
    const key = `${method} ${path}`;
    calls.push({ key, headers });
    assert.ok(answers[key], `appel inattendu : ${key}`);
    const [status, body] = answers[key];
    return new Response(body === null ? null : JSON.stringify(body), { status, headers: { etag: `etag ${path}` } });
  };
  const run = () =>
    submit({ appId: "app", clientId: "id", clientSecret: "secret", apk: Buffer.from("apk"), name: "Maku.apk", code: 53001, http });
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
