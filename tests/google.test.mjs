// Envoi à Google Play (scripts/submit-google.mjs), face à une API simulée.
//   node --test tests/google.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { accessToken, MAX_NOTES, submit } from "../scripts/submit-google.mjs";

const online = (track, code = "57000", status = "completed") => ({ track, releases: [{ versionCodes: [code], status }] });

/** API de Google simulée : `over` remplace des réponses (« MÉTHODE chemin » → [statut, corps]). */
function google(over = {}, notes = { fr: "nouveau", en: "new", de: "neu" }) {
  const calls = [];
  const answers = {
    "POST /edits": [200, { id: "e1" }],
    "DELETE /edits/e1": [204, null],
    "GET /edits/e1/tracks": [200, { tracks: [online("production"), online("beta", "56000"), { track: "tv:production" }] }],
    "POST /upload/edits/e1/bundles?uploadType=media": [200, { versionCode: 58000 }],
    "GET /edits/e1/listings": [200, { listings: [{ language: "fr-FR" }, { language: "de-DE" }, { language: "ja-JP" }] }],
    "PUT /edits/e1/tracks/production": [200, {}],
    "PUT /edits/e1/tracks/tv%3Aproduction": [200, {}],
    "POST /edits/e1:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW": [200, { id: "e1" }],
    ...over,
  };
  const http = async (url, { method = "GET", headers = {}, body: sent } = {}) => {
    const u = new URL(url);
    const key = `${method} ${u.pathname.replace("/androidpublisher/v3/applications/app.test", "")}${u.search}`;
    calls.push({ key, headers, sent });
    assert.ok(answers[key], `appel inattendu : ${key}`);
    const [status, body] = answers[key];
    return new Response(body === null ? null : JSON.stringify(body), { status });
  };
  const run = (aab = Buffer.from("aab")) => submit({ packageName: "app.test", token: "jeton", aab, tag: "v0.58.0", notes, http });
  return { run, calls, did: (start) => calls.find((c) => c.key.startsWith(start)) };
}

test("sans clé : l'identité du workflow est échangée contre un jeton du compte de service", async () => {
  const calls = [];
  const answers = [{ value: "identité" }, { access_token: "fédéré" }, { accessToken: "jeton" }];
  const http = async (url, init) => {
    calls.push({ url, ...init, body: init.body && JSON.parse(init.body) });
    return new Response(JSON.stringify(answers[calls.length - 1]));
  };
  const provider = "projects/1/locations/global/workloadIdentityPools/github/providers/maku";
  const token = await accessToken({ provider, serviceAccount: "maku@exemple.test", request: { url: "https://github.test/id?v=1", token: "job" }, http });
  assert.equal(token, "jeton");
  const [id, sts, account] = calls;
  assert.equal(new URL(id.url).searchParams.get("audience"), `https://iam.googleapis.com/${provider}`);
  assert.equal(id.headers.Authorization, "Bearer job");
  assert.equal(sts.body.audience, `//iam.googleapis.com/${provider}`);
  assert.equal(sts.body.subjectToken, "identité");
  assert.match(account.url, /serviceAccounts\/maku%40exemple\.test:generateAccessToken$/);
  assert.equal(account.headers.Authorization, "Bearer fédéré");
  // Rien d'autre que la Play Console.
  assert.deepEqual(account.body.scope, ["https://www.googleapis.com/auth/androidpublisher"]);
});

test("un essai vérifie l'accès sans rien envoyer", async () => {
  const g = google();
  assert.match(await g.run(null), /production : 57000.*rien n'a été envoyé/);
  assert.ok(g.did("DELETE /edits/e1"));
  assert.ok(!g.did("POST /upload") && !g.did("PUT") && !g.did("POST /edits/e1:commit"));
});

test("le paquet est mis en production avec ses nouveautés, puis envoyé à l'examen", async () => {
  const g = google();
  assert.equal(await g.run(), "soumise");
  const [release] = JSON.parse(g.did("PUT /edits/e1/tracks/production").sent).releases;
  assert.deepEqual(release.versionCodes, ["58000"]);
  assert.equal(release.status, "completed");
  assert.equal(release.name, "0.58.0");
  // Une langue sans traduction : l'anglais.
  assert.deepEqual(release.releaseNotes, [{ language: "fr-FR", text: "nouveau" }, { language: "de-DE", text: "neu" }, { language: "ja-JP", text: "new" }]);
  assert.match(g.calls.at(-1).key, /^POST \/edits\/e1:commit/);
  assert.equal(g.calls.at(-1).headers.Authorization, "Bearer jeton");
  assert.ok(!g.did("PUT /edits/e1/tracks/tv"));
  assert.ok(!g.did("DELETE"));
});

test("Android TV reçoit aussi la version, s'il a son canal", async () => {
  const g = google({ "GET /edits/e1/tracks": [200, { tracks: [online("production"), online("tv:production")] }] });
  assert.equal(await g.run(), "soumise");
  assert.deepEqual(JSON.parse(g.did("PUT /edits/e1/tracks/tv").sent).releases[0].versionCodes, ["58000"]);
});

test("une version déjà en ligne n'est pas renvoyée", async () => {
  const g = google({ "GET /edits/e1/tracks": [200, { tracks: [online("production", "58000")] }] });
  assert.equal(await g.run(), "déjà en ligne");
  assert.ok(g.did("DELETE /edits/e1"));
  assert.ok(!g.did("POST /upload"));
});

test("un examen en cours est expliqué, et n'est pas annulé", async () => {
  const g = google({ "POST /edits/e1:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW": [400, { error: { details: [{ reason: "CHANGES_ALREADY_IN_REVIEW" }] } }] });
  await assert.rejects(g.run(), /examine encore/);
  assert.ok(g.did("DELETE /edits/e1"));
});

test("un échec supprime la modification et n'envoie rien", async () => {
  const tracks = (...t) => ({ "GET /edits/e1/tracks": [200, { tracks: t }] });
  for (const [over, message, notes] of [
    [tracks({ track: "production" }), /aucune version en production/],
    [tracks(online("production", "59000")), /déjà la version 59000/],
    [tracks(online("production", "57000", "draft")), /non terminée \(draft\)/],
    [tracks(online("production", "57000", "inProgress")), /non terminée/],
    [{ "POST /upload/edits/e1/bundles?uploadType=media": [403, null] }, /Envoi du paquet : HTTP 403/],
    [{ "POST /upload/edits/e1/bundles?uploadType=media": [200, { versionCode: 1 }] }, /58000 attendu/],
    [{}, /trop longues/, { en: "x".repeat(MAX_NOTES + 1) }],
  ]) {
    const g = google(over, notes);
    await assert.rejects(g.run(), message);
    assert.ok(g.did("DELETE /edits/e1"));
    assert.ok(!g.did("POST /edits/e1:commit"));
  }
});

test("un nettoyage raté ne masque pas l'erreur d'origine", async () => {
  const g = google({ "PUT /edits/e1/tracks/production": [403, null], "DELETE /edits/e1": [500, null] });
  await assert.rejects(g.run(), /« production » : HTTP 403/);
});

test("les nouveautés de la version actuelle tiennent dans la limite de Google Play", () => {
  const { version: _, ...notes } = JSON.parse(readFileSync(new URL("../scripts/amazon-nouveautes.json", import.meta.url), "utf8"));
  for (const [l, text] of Object.entries(notes)) assert.ok(text.length <= MAX_NOTES, `${l} : ${text.length}`);
});
