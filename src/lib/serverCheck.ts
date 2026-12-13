/**
 * Revérification de l'adresse du serveur (retour dans l'application, changement de réseau, demande qui échoue).
 *
 * Quand le téléphone quitte le Wi-Fi, le signal arrive souvent avant que le réseau mobile soit utilisable : une
 * seule tentative échouait, et Maku gardait l'adresse de la maison jusqu'au retour dans l'application. Elle est
 * donc refaite après un échec (3 s, 10 s, puis 30 s), et chaque essai est noté au journal de diagnostic.
 */

/** Attentes avant chaque nouvel essai, après un échec. */
export const RETRY_DELAYS = [3000, 10000, 30000];

/** Une demande qui échoue ne relance la revérification qu'une fois par demi-minute. */
export const LOST_GAP = 30000;

export interface ServerCheckOptions {
  /** Demande à Maku de revérifier l'adresse ; vrai si elle a changé. Échoue si aucune adresse ne répond. */
  reconnect: () => Promise<boolean>;
  /** L'adresse a changé : la page relit ce qu'elle affiche. */
  changed: () => unknown;
  /** Le serveur répond : ce qui attendait son retour peut partir. */
  after: () => void;
  log: (message: string) => void;
  timer?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
  now?: () => number;
}

const clean = (e: unknown) => String(e).replace(/https?:\/\/\S+/g, "(adresse)").slice(0, 200);

export function serverChecker(o: ServerCheckOptions) {
  const timer = o.timer ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = o.cancel ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = o.now ?? (() => Date.now());
  let running = false;
  let retry: unknown;
  let attempt = 0;
  let lastLost = -Infinity;

  async function run(reason: string) {
    if (running) return;
    running = true;
    try {
      const moved = await o.reconnect();
      o.log(`Serveur : adresse revérifiée (${reason}) : ${moved ? "elle a changé" : "inchangée"}`);
      attempt = 0;
      if (moved) await o.changed();
      o.after();
    } catch (e) {
      const delay = RETRY_DELAYS[attempt++];
      o.log(`Serveur : adresse non revérifiée (${reason}) : ${clean(e)} ; ${delay ? `nouvel essai dans ${delay / 1000} s` : "abandon"}`);
      if (delay) {
        retry = timer(() => {
          retry = undefined;
          void run(reason);
        }, delay);
      } else {
        attempt = 0;
      }
    } finally {
      running = false;
    }
  }

  return {
    /** Retour dans l'application ou changement de réseau : on repart de zéro, l'essai en attente est oublié. */
    check(reason: string) {
      if (retry !== undefined) cancel(retry);
      retry = undefined;
      attempt = 0;
      return run(reason);
    },
    /** Une demande au serveur vient d'échouer : rien si un essai est en cours ou prévu, ni plus d'une fois par demi-minute. */
    lost(reason: string) {
      if (running || retry !== undefined || now() - lastLost < LOST_GAP) return;
      lastLost = now();
      return run(reason);
    },
  };
}

let onLost: (reason: string) => void = () => {};

/** L'application dit comment revérifier l'adresse (App.svelte). */
export function setServerLost(fn: (reason: string) => void) {
  onLost = fn;
}

/** Une demande au serveur a échoué (progression de lecture non envoyée) : l'adresse a peut-être changé. */
export function serverLost(reason: string) {
  onLost(reason);
}
