// Envoie une nouvelle version de Maku au Microsoft Store (Windows), par l'API de soumission : le paquet MSIX de la
// version en ligne est remplacé, les nouveautés sont écrites dans chaque langue de la fiche
// (scripts/microsoft-nouveautes.json), puis la version est soumise à la certification de Microsoft, qui la signe et
// la distribue ensuite.
//   node scripts/submit-microsoft.mjs Maku_0.53.1.0_x64.zip Maku_0.53.1.0_x64.msix v0.53.1
// Le premier fichier est l'archive ZIP du second : Microsoft n'accepte les paquets que sous cette forme.
// Variables : MICROSOFT_PRODUCT_ID (identifiant de Maku dans le Store), AZURE_AD_TENANT_ID,
// AZURE_AD_APPLICATION_CLIENT_ID et AZURE_AD_APPLICATION_SECRET (application Microsoft Entra au rôle « Gestionnaire »
// dans l'Espace partenaires).
// Documentation : https://learn.microsoft.com/en-us/windows/uwp/monetize/manage-app-submissions
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { notesFor, readNotes } from "./submit-amazon.mjs";

const API = "https://manage.devcenter.microsoft.com";
export const NOTES = "scripts/microsoft-nouveautes.json";
/** Taille des morceaux envoyés : la plus grande que toutes les versions du stockage de Microsoft acceptent. */
const BLOCK = 4 * 1024 * 1024;
/** Lectures de l'état après la soumission, toutes les 15 secondes (20 minutes en tout). */
const POLLS = 80;

/** « v0.53.1 » → « 0.53.1.0 » : la version du paquet MSIX (voir build-msix.ps1). */
export function packageVersion(tag) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? "")) throw new Error(`étiquette de version invalide : ${tag}`);
  return `${tag.slice(1)}.0`;
}

/** Compare deux versions « a.b.c.d » : négatif si la première est la plus ancienne. */
function compare(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/**
 * Remplace le paquet, écrit les nouveautés et soumet la version. Renvoie « soumise », ou « déjà en ligne » si le Store a
 * déjà ce numéro. Une soumission déjà ouverte n'est pas touchée (elle peut venir de l'Espace partenaires) ; celle créée
 * ici est supprimée en cas d'échec, pour que l'envoi puisse être relancé.
 */
export async function submit({ productId, tenantId, clientId, clientSecret, zip, name, version, notes, http = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), warn = console.warn }) {
  const call = async (what, url, init = {}) => {
    const res = await http(url, init);
    const text = await res.text();
    if (!res.ok) throw new Error(`${what} : HTTP ${res.status} ${text.slice(0, 2000)}`.trim());
    return text;
  };

  const { access_token } = JSON.parse(
    await call("Connexion à Microsoft", `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret, resource: API }),
    }),
  );
  const api = async (what, url, method = "GET", body) => {
    const headers = { Authorization: `Bearer ${access_token}`, ...(body && { "Content-Type": "application/json" }) };
    const text = await call(what, url, { method, headers, ...(body && { body: JSON.stringify(body) }) });
    return text.trim() ? JSON.parse(text) : null;
  };

  const app = `${API}/v1.0/my/applications/${encodeURIComponent(productId)}`;
  const submissions = `${app}/submissions`;
  const info = await api("Lecture de l'application", app);
  if (info?.pendingApplicationSubmission?.id)
    throw new Error("une soumission est déjà en cours dans le Store (brouillon, ou version en certification) : attendre sa publication ou la supprimer dans l'Espace partenaires, puis relancer");
  const last = info?.lastPublishedApplicationSubmission?.id;
  if (!last) throw new Error("aucune version publiée dans le Store : la première se soumet depuis l'Espace partenaires");

  const online = await api("Lecture de la version en ligne", `${submissions}/${last}`);
  for (const p of online?.applicationPackages ?? []) {
    if (!p.version) continue;
    const order = compare(p.version, version);
    if (order === 0) return "déjà en ligne";
    if (order > 0) throw new Error(`le Store a déjà une version plus récente (${p.version} > ${version})`);
  }

  // Une copie de la version en ligne : fiche, prix et réglages restent les mêmes.
  const draft = await api("Création de la soumission", submissions, "POST");
  if (!draft?.id) throw new Error("Création de la soumission : identifiant absent de la réponse");
  const url = `${submissions}/${draft.id}`;
  // Une fois soumise, la version appartient à Microsoft : une erreur de lecture de son état ne doit pas la supprimer.
  let discard = true;

  try {
    if (!draft.fileUploadUrl) throw new Error("Création de la soumission : adresse d'envoi absente de la réponse");
    if (!Object.keys(draft.listings ?? {}).length) throw new Error("Création de la soumission : fiche absente de la réponse");
    if (draft.targetPublishMode !== "Immediate")
      warn(`Microsoft Store : la version ne sera pas publiée dès sa certification (réglage « ${draft.targetPublishMode} » de la version en ligne)`);

    for (const p of draft.applicationPackages ?? []) p.fileStatus = "PendingDelete";
    draft.applicationPackages = [
      ...(draft.applicationPackages ?? []),
      { fileName: name, fileStatus: "PendingUpload", minimumDirectXVersion: "None", minimumSystemRam: "None" },
    ];
    for (const [language, listing] of Object.entries(draft.listings)) {
      listing.baseListing = { ...listing.baseListing, releaseNotes: notesFor(notes, language) };
    }
    await api("Mise à jour de la soumission", url, "PUT", draft);

    // L'adresse porte sa propre autorisation ; ses « + » doivent être encodés, sinon ils seraient lus comme des espaces.
    const blob = draft.fileUploadUrl.replaceAll("+", "%2B");
    const ids = [];
    for (let at = 0; at < zip.length; at += BLOCK) {
      const id = Buffer.from(String(ids.length).padStart(6, "0")).toString("base64");
      ids.push(id);
      await call("Envoi du paquet", `${blob}&comp=block&blockid=${encodeURIComponent(id)}`, { method: "PUT", body: zip.subarray(at, at + BLOCK) });
    }
    await call("Assemblage du paquet", `${blob}&comp=blocklist`, {
      method: "PUT",
      headers: { "x-ms-blob-content-type": "application/zip" },
      body: `<?xml version="1.0" encoding="utf-8"?><BlockList>${ids.map((id) => `<Latest>${id}</Latest>`).join("")}</BlockList>`,
    });

    await api("Soumission", `${url}/commit`, "POST");
    discard = false;
    // Microsoft vérifie d'abord le paquet et la fiche ; la certification, plus longue, ne commence qu'ensuite.
    for (let i = 0; i < POLLS; i++) {
      await wait(15_000);
      const { status, statusDetails } = await api("État de la soumission", `${url}/status`);
      if (status === "CommitStarted") continue;
      if (/Failed$|^Canceled$/.test(status)) {
        discard = true;
        const errors = (statusDetails?.errors ?? []).map((e) => `${e.code} : ${e.details}`).join(" ; ");
        throw new Error(`Microsoft a refusé la soumission (${status}) ${errors}`.trim());
      }
      return "soumise";
    }
    throw new Error("Microsoft vérifie encore la soumission après 20 minutes : suivre son état dans l'Espace partenaires");
  } catch (e) {
    // L'erreur d'origine compte plus qu'un nettoyage raté.
    if (discard)
      await api("Suppression de la soumission", url, "DELETE").catch((d) => warn(`Microsoft Store : soumission à supprimer dans l'Espace partenaires (${d.message})`));
    throw e;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const [zip, name, tag] = process.argv.slice(2);
    if (!zip || !name || !tag) throw new Error("usage : node scripts/submit-microsoft.mjs <zip> <nom du msix> <étiquette>");
    const env = (key) => process.env[key] || (() => { throw new Error(`variable ${key} absente`); })();
    const result = await submit({
      productId: env("MICROSOFT_PRODUCT_ID"),
      tenantId: env("AZURE_AD_TENANT_ID"),
      clientId: env("AZURE_AD_APPLICATION_CLIENT_ID"),
      clientSecret: env("AZURE_AD_APPLICATION_SECRET"),
      zip: readFileSync(zip),
      name,
      version: packageVersion(tag),
      notes: readNotes(readFileSync(new URL(`../${NOTES}`, import.meta.url), "utf8"), tag, NOTES),
    });
    console.log(`Microsoft Store : ${tag} ${result}.`);
  } catch (e) {
    console.error(`Microsoft Store : ${e.message}`);
    process.exit(1);
  }
}
