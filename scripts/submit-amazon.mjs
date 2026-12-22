// Envoie une nouvelle version de Maku à l'Amazon Appstore (Fire TV), par l'App Submission API : l'APK de la version
// en ligne est remplacé, les nouveautés sont écrites dans chaque langue de la fiche (scripts/amazon-nouveautes.json),
// puis la version est soumise à la validation d'Amazon, qui la distribue ensuite.
//   node scripts/submit-amazon.mjs Maku_0.53.1_amazon.apk v0.53.1
// Variables : AMAZON_APP_ID, AMAZON_CLIENT_ID et AMAZON_CLIENT_SECRET (profil de sécurité de la console Amazon,
// rattaché à l'App Submission API). Documentation : https://developer.amazon.com/docs/app-submission-api/overview.html
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

const TOKEN = "https://api.amazon.com/auth/o2/token";
const API = "https://developer.amazon.com/api/appstore/v1/applications";

/** « v0.53.1 » → 53001 : le versionCode que Tauri donne à l'APK. */
export function versionCode(tag) {
  const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag ?? "");
  if (!m) throw new Error(`étiquette de version invalide : ${tag}`);
  return Number(m[1]) * 1_000_000 + Number(m[2]) * 1_000 + Number(m[3]);
}

/** Les nouveautés dans la langue d'une fiche (« de-DE » → « de »), sinon en anglais. */
export function notesFor(notes, language) {
  return notes[language.split("-")[0].toLowerCase()] ?? notes.en;
}

/**
 * Les nouveautés de la version envoyée (`file` : leur fichier, pour les messages). Celles d'une autre version sont
 * refusées : elles annonceraient des changements déjà connus.
 */
export function readNotes(json, tag, file = "scripts/amazon-nouveautes.json") {
  const { version, ...notes } = JSON.parse(json);
  if (`v${version}` !== tag) throw new Error(`${file} décrit la version ${version}, pas ${tag}`);
  if (!notes.en) throw new Error(`${file} : texte anglais absent`);
  return notes;
}

/**
 * Remplace l'APK, écrit les nouveautés et soumet la version. Renvoie « soumise », ou « déjà en ligne » si Amazon a déjà ce numéro.
 * Un brouillon déjà ouvert n'est pas touché (il peut venir de la console) ; celui créé ici est supprimé en cas d'échec,
 * pour que l'envoi puisse être relancé.
 */
export async function submit({ appId, clientId, clientSecret, apk, name, code, notes, http = fetch }) {
  const call = async (what, url, init = {}) => {
    const res = await http(url, init);
    const text = await res.text();
    if (!res.ok) {
      const hint = res.status === 412 ? " (une version est peut-être encore en validation chez Amazon : relancer ensuite)" : "";
      throw new Error(`${what} : HTTP ${res.status}${hint} ${text.slice(0, 2000)}`.trim());
    }
    return { body: text.trim() ? JSON.parse(text) : null, etag: res.headers.get("etag") };
  };

  const { body: token } = await call("Connexion à Amazon", TOKEN, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      scope: "appstore::apps:readwrite",
    }),
  });
  const auth = { Authorization: `Bearer ${token.access_token}` };
  const edits = `${API}/${encodeURIComponent(appId)}/edits`;
  // Chaque modification présente l'ETag que la lecture de la même ressource vient de donner.
  const etag = async (what, url) => {
    const { etag } = await call(what, url, { headers: auth });
    if (!etag) throw new Error(`${what} : ETag absent de la réponse`);
    return etag;
  };

  const { body: open } = await call("Recherche d'un brouillon", edits, { headers: auth });
  if (open?.id) throw new Error("un brouillon est déjà ouvert chez Amazon : le soumettre ou le supprimer dans la console, puis relancer");

  const { body: created } = await call("Création du brouillon", edits, { method: "POST", headers: auth });
  if (!created?.id) throw new Error("Création du brouillon : identifiant absent de la réponse");
  const edit = `${edits}/${created.id}`;
  const discard = async () =>
    call("Suppression du brouillon", edit, { method: "DELETE", headers: { ...auth, "If-Match": await etag("Lecture du brouillon", edit) } });

  try {
    const { body: apks } = await call("Liste des APK", `${edit}/apks`, { headers: auth });
    // Un seul APK, universel : avec plusieurs, on ne saurait pas lequel remplacer.
    if (apks?.length !== 1) throw new Error(`un seul APK attendu chez Amazon, ${apks?.length ?? 0} trouvé(s)`);
    const [current] = apks;
    if (current.versionCode === code) {
      await discard();
      return "déjà en ligne";
    }
    if (current.versionCode > code) throw new Error(`Amazon a déjà une version plus récente (${current.versionCode} > ${code})`);

    const url = `${edit}/apks/${current.id}`;
    const { body: replaced } = await call("Envoi de l'APK", `${url}/replace`, {
      method: "PUT",
      headers: {
        ...auth,
        "Content-Type": "application/vnd.android.package-archive",
        fileName: name,
        "If-Match": await etag("Lecture de l'APK", url),
      },
      body: apk,
    });
    if (replaced?.versionCode !== code) throw new Error(`Amazon a lu le versionCode ${replaced?.versionCode} dans l'APK, ${code} attendu`);

    // Amazon refuse une version sans nouveautés dans chaque langue de la fiche. Le reste de la fiche est renvoyé tel quel.
    const { body: all } = await call("Liste des fiches", `${edit}/listings`, { headers: auth });
    for (const language of Object.keys(all?.listings ?? {})) {
      const page = `${edit}/listings/${encodeURIComponent(language)}`;
      const { body: listing, etag: tag } = await call(`Lecture de la fiche ${language}`, page, { headers: auth });
      if (!listing || !tag) throw new Error(`Lecture de la fiche ${language} : réponse incomplète`);
      await call(`Nouveautés de la fiche ${language}`, page, {
        method: "PUT",
        headers: { ...auth, "Content-Type": "application/json", "If-Match": tag },
        body: JSON.stringify({ ...listing, recentChanges: notesFor(notes, language) }),
      });
    }

    await call("Soumission", `${edit}/commit`, {
      method: "POST",
      headers: { ...auth, "If-Match": await etag("Lecture du brouillon", edit) },
    });
    return "soumise";
  } catch (e) {
    // L'erreur d'origine compte plus qu'un nettoyage raté.
    await discard().catch((d) => console.error(`Amazon : brouillon à supprimer dans la console (${d.message})`));
    throw e;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const [path, tag] = process.argv.slice(2);
    if (!path || !tag) throw new Error("usage : node scripts/submit-amazon.mjs <apk> <étiquette>");
    const env = (key) => process.env[key] || (() => { throw new Error(`variable ${key} absente`); })();
    const result = await submit({
      appId: env("AMAZON_APP_ID"),
      clientId: env("AMAZON_CLIENT_ID"),
      clientSecret: env("AMAZON_CLIENT_SECRET"),
      apk: readFileSync(path),
      name: basename(path),
      code: versionCode(tag),
      notes: readNotes(readFileSync(new URL("./amazon-nouveautes.json", import.meta.url), "utf8"), tag),
    });
    console.log(`Amazon Appstore : ${tag} ${result}.`);
  } catch (e) {
    console.error(`Amazon : ${e.message}`);
    process.exit(1);
  }
}
