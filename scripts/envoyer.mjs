// Envoie le dernier commit sur main, une fois tous les contrôles de GitHub réussis : il part d'abord sur une branche
// d'essai (« verif/… »), et main n'avance que si tout y est vert. Rouge, main ne bouge pas.
//   node scripts/envoyer.mjs        (ou npm run envoyer)
// Interrompu (PC éteint), le relancer reprend là où les contrôles en sont. Il faut gh, connecté à GitHub.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Contrôle toujours attendu : les autres (Android, Apple…) dépendent des fichiers changés. */
const TESTS = "Tests";
const PAUSE = 30_000;
const LIMITE = 120 * 60_000;

/** Où en sont les contrôles d'un commit : « attente », « vert », ou la liste de ceux qui ont échoué. */
export function bilan(runs) {
  const rates = runs.filter((r) => r.status === "completed" && !["success", "skipped"].includes(r.conclusion));
  if (rates.length) return { etat: "rouge", rates };
  // GitHub crée tous les contrôles d'un envoi ensemble : les tests finis, les autres sont là.
  const finis = runs.some((r) => r.name === TESTS) && runs.every((r) => r.status === "completed");
  return { etat: finis ? "vert" : "attente", rates };
}

/** `run(programme, arguments)` rend la sortie, ou lève une erreur ; `attendre(ms)` ; `dire(texte)`. Rend le succès. */
export async function envoyer({ run, attendre, dire, maintenant = Date.now }) {
  run("git", ["fetch", "--quiet", "origin"]);
  const commit = run("git", ["rev-parse", "HEAD"]);
  const enTete = () => {
    const main = run("git", ["rev-parse", "origin/main"]);
    return main === commit ? "envoye" : run("git", ["merge-base", "origin/main", commit]) === main ? "devant" : "depasse";
  };
  const place = enTete();
  if (place === "envoye") return dire("main contient déjà ce commit."), true;
  if (place === "depasse") return dire("main a avancé entre-temps : récupérez-la (git pull --rebase), puis relancez."), false;

  const branche = `verif/${commit.slice(0, 12)}`;
  if (run("git", ["ls-remote", "--heads", "origin", branche])) dire(`Reprise de ${branche}.`);
  else {
    run("git", ["push", "--quiet", "origin", `${commit}:refs/heads/${branche}`]);
    dire(`Contrôles lancés sur ${branche}.`);
  }

  const fin = maintenant() + LIMITE;
  for (let resultat, pannes = 0; ; await attendre(PAUSE)) {
    if (maintenant() > fin) return dire("Les contrôles durent trop longtemps : main n'a pas bougé."), false;
    try {
      const { workflow_runs } = JSON.parse(run("gh", ["api", `repos/{owner}/{repo}/actions/runs?head_sha=${commit}&event=push&per_page=100`]));
      resultat = bilan(workflow_runs.filter((r) => r.head_branch === branche));
      pannes = 0;
    } catch (e) {
      // Une coupure du réseau n'est pas un échec des contrôles.
      if (++pannes > 10) throw e;
      continue;
    }
    if (resultat.etat === "rouge") {
      for (const r of resultat.rates) dire(`${r.name} : ${r.conclusion} — ${r.html_url}`);
      dire(`main n'a pas bougé. ${branche} reste en place pour relancer un contrôle.`);
      return false;
    }
    if (resultat.etat === "vert") break;
  }

  run("git", ["fetch", "--quiet", "origin"]);
  if (enTete() !== "devant") return dire("Tout est vert, mais main a avancé entre-temps : récupérez-la, puis relancez."), false;
  // Sans forcer : GitHub refuse si main a bougé dans l'instant.
  run("git", ["push", "--quiet", "origin", `${commit}:refs/heads/main`]);
  run("git", ["push", "--quiet", "origin", "--delete", branche]);
  dire(`Tout est vert : main est à ${commit.slice(0, 7)}.`);
  return true;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const run = (programme, args) => {
    const r = spawnSync(programme, args, { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`${programme} ${args.join(" ")}\n${r.error?.message ?? r.stderr}`);
    return r.stdout.trim();
  };
  const ok = await envoyer({ run, attendre: (ms) => new Promise((r) => setTimeout(r, ms)), dire: console.log });
  process.exit(ok ? 0 : 1);
}
