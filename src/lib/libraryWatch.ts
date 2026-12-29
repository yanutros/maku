// Un film téléchargé, un album trouvé par une analyse, un titre supprimé ailleurs : la page affichée se met à jour
// d'elle-même. Le serveur donne une marque par bibliothèque, qui change avec son contenu ; elle seule est demandée.
import { api } from "./api";
import { nav, onScopeChange, refreshShown } from "./nav.svelte";
import { player } from "./player.svelte";

/** Entre deux demandes. Plex tient ses marques prêtes ; Jellyfin et Emby doivent chercher le dernier ajout. */
const EVERY = 10_000;
const EVERY_SLOW = 30_000;
/** Une analyse vient d'être lancée d'ici : ses titres sont attendus. */
const EVERY_SCAN = 3_000;
const SCAN_MS = 120_000;

let scanUntil = 0;
let wake: (() => void) | null = null;

/** Une analyse vient d'être lancée depuis Maku : son résultat est guetté de près. */
export function expectChanges() {
  scanUntil = performance.now() + SCAN_MS;
  wake?.();
}

/** Les bibliothèques dont la marque a changé. Une qui apparaît ou manque (serveur éteint) n'a pas changé pour autant. */
export function changedMarks(before: Record<string, string>, now: Record<string, string>): string[] {
  return Object.keys(now).filter((key) => key in before && before[key] !== now[key]);
}

/** La page montre-t-elle l'une de ces bibliothèques ? « * » : tout le serveur ; « serveur|clé » : le mode unifié. */
function concerns(keys: string[]): boolean {
  const { view } = nav;
  return view.name !== "section" || keys.some((k) => k === view.key || k === "*" || k.includes("|"));
}

export function watchLibraries(): () => void {
  let marks: Record<string, string> = {};
  let turn = 0;
  let due = false;
  let pressed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Pas pendant un film, ni quand un geste ou un menu tient à ce qui est affiché : ce sera pour la fois suivante. */
  const away = () => document.hidden || (player.active && player.video);
  const held = () => pressed || !!(nav.menu || nav.tvMenu || nav.libraryMenu || nav.editing);

  function show() {
    if (!due || held()) return;
    due = false;
    refreshShown();
  }

  async function check() {
    clearTimeout(timer);
    const mine = ++turn;
    if (!away() && nav.serverId) {
      const now = await api.libraryMarks().catch(() => null);
      if (mine !== turn) return;
      if (now) {
        if (concerns(changedMarks(marks, now))) due ||= changedMarks(marks, now).length > 0;
        marks = { ...marks, ...now };
      }
      show();
    }
    const every = performance.now() < scanUntil ? EVERY_SCAN : nav.serverKind === "plex" && !nav.unified ? EVERY : EVERY_SLOW;
    timer = setTimeout(check, every);
  }

  const back = () => void (document.hidden || check());
  const press = () => (pressed = true);
  const release = () => (pressed = false);
  const offScope = onScopeChange(() => {
    // Un autre serveur : ses marques ne se comparent pas à celles du précédent.
    marks = {};
    due = false;
    void check();
  });
  wake = check;
  document.addEventListener("visibilitychange", back);
  addEventListener("pointerdown", press, true);
  for (const e of ["pointerup", "pointercancel", "blur"]) addEventListener(e, release, true);
  void check();
  return () => {
    turn++;
    clearTimeout(timer);
    offScope();
    wake = null;
    document.removeEventListener("visibilitychange", back);
    removeEventListener("pointerdown", press, true);
    for (const e of ["pointerup", "pointercancel", "blur"]) removeEventListener(e, release, true);
  };
}
