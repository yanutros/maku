// Envoie une nouvelle version de Maku à Google Play, par la Google Play Developer API : le paquet .aab est ajouté, mis
// en production pour tout le monde avec ses nouveautés (scripts/amazon-nouveautes.json, les mêmes que pour Amazon), puis
// envoyé à l'examen de Google, qui le distribue ensuite.
//   node scripts/submit-google.mjs Maku_0.58.0_play.aab v0.58.0
// Avec « --essai », vérifie l'accès et l'état des canaux sans rien envoyer.
// Aucune clé : Google fait confiance au workflow .github/workflows/google.yml de ce dépôt, et lui prête une heure le compte
// de service invité dans la Play Console. Variables : GOOGLE_PLAY_PACKAGE (identifiant de l'application),
// GOOGLE_PLAY_PROVIDER (fournisseur d'identité, « projects/…/providers/… ») et GOOGLE_PLAY_SERVICE_ACCOUNT (adresse du
// compte de service). Documentation : https://developers.google.com/android-publisher
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { notesFor, readNotes, versionCode } from "./submit-amazon.mjs";

const HOST = "https://androidpublisher.googleapis.com";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
/** Google refuse des nouveautés plus longues, dans chaque langue. */
export const MAX_NOTES = 500;

/** Appel d'une API : son corps JSON, ou une erreur qui dit laquelle a échoué. */
const caller = (http) => async (what, url, init = {}) => {
  const res = await http(url, init);
  const text = await res.text();
  if (!res.ok) {
    const hint = text.includes("CHANGES_ALREADY_IN_REVIEW") ? " (Google examine encore la version précédente : relancer ensuite)" : "";
    throw new Error(`${what} : HTTP ${res.status}${hint} ${text.slice(0, 2000)}`.trim());
  }
  return text.trim() ? JSON.parse(text) : null;
};

/**
 * Jeton d'une heure pour la Play Console : GitHub atteste quel workflow tourne (`request` : l'adresse et le jeton qu'il
 * donne au job), Google le vérifie, puis prête le compte de service.
 */
export async function accessToken({ provider, serviceAccount, request, http = fetch }) {
  const call = caller(http);
  const json = { "Content-Type": "application/json" };
  const { value } = await call("Identité GitHub", `${request.url}&audience=${encodeURIComponent(`https://iam.googleapis.com/${provider}`)}`, {
    headers: { Authorization: `Bearer ${request.token}` },
  });
  const { access_token } = await call("Connexion à Google", "https://sts.googleapis.com/v1/token", {
    method: "POST",
    headers: json,
    body: JSON.stringify({
      audience: `//iam.googleapis.com/${provider}`,
      grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
      requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
      subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
      subjectToken: value,
      scope: "https://www.googleapis.com/auth/cloud-platform",
    }),
  });
  const url = `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(serviceAccount)}:generateAccessToken`;
  const { accessToken } = await call("Compte de service", url, {
    method: "POST",
    headers: { ...json, Authorization: `Bearer ${access_token}` },
    body: JSON.stringify({ scope: [SCOPE], lifetime: "3600s" }),
  });
  return accessToken;
}

/**
 * Canaux à mettre à jour : la production, et celle d'Android TV si la Play Console lui a donné un canal à part (elle ne
 * reçoit alors plus rien par le canal principal).
 */
export function targets(tracks) {
  const production = tracks.find((t) => t.track === "production");
  if (!production?.releases?.length) throw new Error("aucune version en production sur Google Play : la première se publie dans la Play Console");
  return [production, ...tracks.filter((t) => t.track === "tv:production" && t.releases?.length)];
}

/**
 * Ajoute le paquet, le met en production et l'envoie à l'examen. Renvoie « soumise », ou « déjà en ligne » si Google a
 * déjà ce numéro. Ni un brouillon de la console, ni un examen en cours ne sont touchés. Rien n'est visible avant la
 * dernière étape ; en cas d'échec, la modification est supprimée et l'envoi peut être relancé. Sans `aab`, s'arrête après
 * les vérifications.
 */
export async function submit({ packageName, token, aab, tag, notes, http = fetch }) {
  const code = versionCode(tag);
  const call = caller(http);
  const auth = { Authorization: `Bearer ${token}` };
  const json = { ...auth, "Content-Type": "application/json" };
  const edits = `/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/edits`;

  const created = await call("Ouverture d'une modification", HOST + edits, { method: "POST", headers: json, body: "{}" });
  if (!created?.id) throw new Error("Ouverture d'une modification : identifiant absent de la réponse");
  const edit = `${edits}/${encodeURIComponent(created.id)}`;
  const discard = () => call("Suppression de la modification", HOST + edit, { method: "DELETE", headers: auth });

  try {
    const { tracks = [] } = await call("Liste des canaux", `${HOST}${edit}/tracks`, { headers: auth });
    const chosen = targets(tracks);
    const known = chosen.map((t) => Math.max(...t.releases.flatMap((r) => (r.versionCodes ?? []).map(Number)), 0));
    if (known.every((k) => k === code)) {
      await discard();
      return "déjà en ligne";
    }
    for (const [i, t] of chosen.entries()) {
      if (known[i] >= code) throw new Error(`Google a déjà la version ${known[i]} dans « ${t.track} », ${code} à envoyer`);
      // Brouillon, déploiement progressif ou arrêté : décidé dans la console, il serait écrasé.
      const open = t.releases.find((r) => r.status !== "completed");
      if (open) throw new Error(`« ${t.track} » a une version non terminée (${open.status}) : la publier ou la supprimer dans la Play Console, puis relancer`);
    }

    if (!aab) {
      await discard();
      return `prête à partir (${chosen.map((t, i) => `${t.track} : ${known[i]}`).join(", ")}), rien n'a été envoyé`;
    }

    const bundle = await call("Envoi du paquet", `${HOST}/upload${edit}/bundles?uploadType=media`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/octet-stream" },
      body: aab,
    });
    if (bundle?.versionCode !== code) throw new Error(`Google a lu le versionCode ${bundle?.versionCode} dans le paquet, ${code} attendu`);

    // Les nouveautés, dans chaque langue de la fiche.
    const { listings = [] } = await call("Liste des fiches", `${HOST}${edit}/listings`, { headers: auth });
    const releaseNotes = listings.map(({ language }) => ({ language, text: notesFor(notes, language) }));
    for (const n of releaseNotes) {
      if (n.text.length > MAX_NOTES) throw new Error(`nouveautés trop longues pour Google Play (${n.language} : ${n.text.length} caractères, ${MAX_NOTES} au plus)`);
    }
    for (const { track } of chosen) {
      await call(`Version dans « ${track} »`, `${HOST}${edit}/tracks/${encodeURIComponent(track)}`, {
        method: "PUT",
        headers: json,
        body: JSON.stringify({ track, releases: [{ name: tag.slice(1), versionCodes: [String(code)], status: "completed", releaseNotes }] }),
      });
    }

    // Par défaut, Google annulerait l'examen en cours pour le remplacer par celui-ci.
    await call("Envoi à l'examen", `${HOST}${edit}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`, { method: "POST", headers: auth });
    return "soumise";
  } catch (e) {
    // L'erreur d'origine compte plus qu'un nettoyage raté (une modification abandonnée expire toute seule).
    await discard().catch((d) => console.error(`Google Play : ${d.message}`));
    throw e;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const [path, tag] = process.argv.slice(2);
    if (!path || !tag) throw new Error("usage : node scripts/submit-google.mjs <aab | --essai> <étiquette>");
    const env = (key) => process.env[key] || (() => { throw new Error(`variable ${key} absente`); })();
    const result = await submit({
      packageName: env("GOOGLE_PLAY_PACKAGE"),
      token: await accessToken({
        provider: env("GOOGLE_PLAY_PROVIDER"),
        serviceAccount: env("GOOGLE_PLAY_SERVICE_ACCOUNT"),
        // Données par GitHub au job qui a le droit « id-token: write ».
        request: { url: env("ACTIONS_ID_TOKEN_REQUEST_URL"), token: env("ACTIONS_ID_TOKEN_REQUEST_TOKEN") },
      }),
      aab: path === "--essai" ? undefined : readFileSync(path),
      tag,
      notes: readNotes(readFileSync(new URL("./amazon-nouveautes.json", import.meta.url), "utf8"), tag),
    });
    console.log(`Google Play : ${tag} ${result}.`);
  } catch (e) {
    console.error(`Google Play : ${e.message}`);
    process.exit(1);
  }
}
