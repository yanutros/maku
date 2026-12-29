// En tout premier : la clé du pont Android, avant les modules qui s'en servent (voir androidBridge.ts).
import "./lib/androidBridge";
// Le même pont, pour le lecteur vidéo de l'iPad et de l'iPhone (voir iosBridge.ts).
import "./lib/iosBridge";
// Puis le relevé des refus de la CSP, pour les noter dès le premier chargement (voir cspWatch.ts).
import "./lib/cspWatch";
import { smooth } from "./lib/motion";
// Et le secours des images que la page n'arrive pas à charger (voir imageRescue.ts).
import "./lib/imageRescue";
import "./app.css";
import "./glass.css";

// `?demo=<vue>` : interface de démonstration avec une bibliothèque fictive (captures du README).
async function start() {
  const demo = new URLSearchParams(location.search).get("demo");
  // La simulation doit être en place avant le chargement des modules qui écoutent le backend.
  const afterMount = demo !== null ? await (await import("./lib/demo")).installDemo(demo) : null;
  // Préférences de l'interface gardées par Maku : remises dans le stockage du navigateur avant le chargement des
  // modules qui les lisent (langue, menu, notes, accueil…).
  await (await import("./lib/prefs")).restorePrefs();
  // Les textes de la langue choisie, avant les modules qui en affichent.
  await (await import("./lib/i18n")).loadLanguage();
  const [{ mount }, { default: App }, { detectDevice, device }, { setupBackButton }, { enableSpatialNavigation }] =
    await Promise.all([
      import("svelte"),
      import("./App.svelte"),
      import("./lib/device"),
      import("./lib/nav.svelte"),
      import("./lib/spatial"),
    ]);
  await detectDevice();
  (await import("./lib/i18n")).initLanguage();
  // Dernière couleur et fond choisi, avant le premier affichage (sinon un éclair de jaune).
  const { applyBackground, applyTheme, lastTheme, savedBackground } = await import("./lib/theme");
  applyTheme(lastTheme());
  applyBackground(savedBackground());
  (await import("./lib/look.svelte")).applyLook();
  setupBackButton();
  // Linux : les listes déroulantes de Maku, à la place de celles du système.
  const { enableSelectMenu, needsSelectMenu } = await import("./lib/selectMenu");
  if (needsSelectMenu(device.os)) enableSelectMenu();
  // Sur téléviseur, les flèches de la télécommande déplacent le focus d'un élément à l'autre.
  if (device.tv) {
    // Le menu d'un titre (TvMenu) gère lui-même ses flèches ; le lecteur vidéo aussi quand ses commandes sont
    // effacées (la première flèche ne fait que les réafficher).
    enableSpatialNavigation(() => !!document.querySelector("[data-own-keys], .overlay.hidden"));
    (await import("./lib/longpress")).enableLongPress();
    (await import("./lib/sidebar.svelte")).collapseForTv();
  }
  // Téléphone : un onglet touché dans une bande qui défile (bibliothèques, musique, réglages)
  // vient se centrer, pour que son nom et ses voisins restent lisibles.
  if (device.phone) {
    document.addEventListener("click", (e) => {
      const tab = (e.target as HTMLElement).closest<HTMLElement>('[role="tablist"] > button, .settings .menu button');
      tab?.scrollIntoView({ inline: "center", block: "nearest", behavior: smooth() });
    });
  }
    mount(App, { target: document.getElementById("app")! });
  await afterMount?.();
}

start();
