<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { listen } from "@tauri-apps/api/event";
  import { api, type Section, type Session } from "./lib/api";
  import { diag } from "./lib/player/bridge";
  import { serverChecker, setServerLost } from "./lib/serverCheck";
  import { setServerRoute } from "./lib/imageRescue";
  import { back, go, goTop, nav, onBack, reload, restoreSpot, scopeChanged, takeSpot, type SearchSection, type View } from "./lib/nav.svelte";
  import { topbar } from "./lib/topbar.svelte";
  import { checkSeerrManager, watchPending } from "./lib/seerrAdmin.svelte";
  import { watchLibraries } from "./lib/libraryWatch";
import { linkDevices } from "./lib/remoteLink.svelte";
  import { player, stop } from "./lib/player.svelte";
  import Login from "./views/Login.svelte";
  import ServerPicker from "./views/ServerPicker.svelte";
  import ProfilePicker from "./views/ProfilePicker.svelte";
  import Home from "./views/Home.svelte";
  import Library from "./views/Library.svelte";
  import MusicLibrary from "./views/MusicLibrary.svelte";
  import Toasts from "./components/Toasts.svelte";
  import ItemDetail from "./views/ItemDetail.svelte";
  import MixDetail from "./views/MixDetail.svelte";
  import Search from "./views/Search.svelte";
  import Libraries from "./views/Libraries.svelte";
  import Person from "./views/Person.svelte";
  import PhoneDock from "./components/PhoneDock.svelte";
  import { phoneBar } from "./lib/phoneBar.svelte";
  import Discover from "./views/Discover.svelte";
  import SeerrDetail from "./views/SeerrDetail.svelte";
  import Browse from "./views/Browse.svelte";
  import Settings from "./views/Settings.svelte";
  import Admin from "./views/Admin.svelte";
  import Stats from "./views/Stats.svelte";
  import Calendar from "./views/Calendar.svelte";
  import { calendarRange, loadCalendar } from "./lib/calendar";
  import { showPlexTheme, showServerTheme } from "./lib/theme";
  import Downloads from "./views/Downloads.svelte";
  import { checkOfflineAllowed, loadOffline, offlineAvailable, showDownloads, syncOffline } from "./lib/offline.svelte";
  import { ambient } from "./lib/ambient.svelte";
  import RequestDialog from "./components/RequestDialog.svelte";
  import ServiceSetup from "./components/ServiceSetup.svelte";
  import WelcomeGuide from "./components/WelcomeGuide.svelte";
  import { isAdmin, markWelcomed, setup, wasWelcomed } from "./lib/setup.svelte";
  import ReportDialog from "./components/ReportDialog.svelte";
  import PlayerOverlay from "./components/PlayerOverlay.svelte";
  import MusicBar from "./components/MusicBar.svelte";
  import FloatingPlayer from "./components/FloatingPlayer.svelte";
  import { floatPlayer } from "./lib/floatPlayer.svelte";
  import MiniPlayer from "./components/MiniPlayer.svelte";
  import WindowBar from "./components/WindowBar.svelte";
  import { mini } from "./lib/miniPlayer.svelte";
  import NowPlaying from "./components/NowPlaying.svelte";
  import TvNowPlaying from "./components/TvNowPlaying.svelte";
  import TvMiniPlayer from "./components/TvMiniPlayer.svelte";
  import Icon from "./components/Icon.svelte";
  import Logo from "./components/Logo.svelte";
  import Wordmark from "./components/Wordmark.svelte";
  import Sidebar from "./components/Sidebar.svelte";
  import CardMenu from "./components/CardMenu.svelte";
  import PlayHistory from "./views/PlayHistory.svelte";
  import LibraryMenu from "./components/LibraryMenu.svelte";
  import LibraryConfirm from "./components/LibraryConfirm.svelte";
  import LibraryEdit from "./components/LibraryEdit.svelte";
  import TvMenu from "./components/TvMenu.svelte";
  import EditDialog from "./components/EditDialog.svelte";
  import FixMatchDialog from "./components/FixMatchDialog.svelte";
  import ServerMessage from "./components/ServerMessage.svelte";
  import UpdateDialog from "./components/UpdateDialog.svelte";
  import TrailerOverlay from "./components/TrailerOverlay.svelte";
  import AddToCollection from "./components/AddToCollection.svelte";
  import AddToPlaylist from "./components/AddToPlaylist.svelte";
  import DeleteTitle from "./components/DeleteTitle.svelte";
  import SharePlaylist from "./components/SharePlaylist.svelte";
  import RemoveFromPlaylist from "./components/RemoveFromPlaylist.svelte";
  import TrackInfo from "./components/TrackInfo.svelte";
  import QrCode from "./components/QrCode.svelte";
  import { sidebar } from "./lib/sidebar.svelte";
  import { bendGlass } from "./lib/glassBend";
  import { device } from "./lib/device";
  import { bookLibraryId, bookSections, books } from "./lib/books.svelte";
  import BookLibrary from "./views/BookLibrary.svelte";
  import BookSearch from "./views/BookSearch.svelte";
  import BookSeries from "./views/BookSeries.svelte";
  import BookReader from "./components/BookReader.svelte";
  import EpubReader from "./components/EpubReader.svelte";
  import { t } from "./lib/i18n";

  let session = $state<Session | null>(null);
  let sections = $state<Section[]>([]);
  let query = $state("");
  let content = $state<HTMLElement>();
  /** Téléphone : le texte du bandeau de l'accueil arrive sous l'en-tête, posé sur l'image : il redevient plein. Sur une
   *  fiche, la page a défilé : son haut se fond sous l'en-tête (`.under-header`, app.css). */
  let scrolled = $state(false);
  // Tablette : la page a défilé sous la barre d'état, le bandeau flouté apparaît.
  let under = $state(false);
  function onTabletScroll() {
    under = (content?.scrollTop ?? 0) > 4;
  }
  function onPhoneScroll() {
    const text = content?.querySelector(".hero.bleed .hero-body");
    const bar = document.querySelector(".phone-header");
    if (!text) scrolled = CLEAR_VIEWS.includes(nav.view.name) && (content?.scrollTop ?? 0) > 4;
    else scrolled = !!bar && text.getBoundingClientRect().top < bar.getBoundingClientRect().bottom + 12;
  }
  // Barre du haut : la page ouverte y pose ses outils et ses onglets (voir inTopbar). Quand tout ne tient pas sur
  // la ligne de la recherche, les outils passent dessous (« tight »), puis les onglets aussi (« stack ») ; la page
  // commence alors sous la barre, dont la hauteur est mesurée.
  let header = $state<HTMLElement>();
  let headerHeight = $state(68);
  let tight = $state(false);
  let stack = $state(false);
  $effect(() => {
    const bar = header;
    if (!bar) return;
    const tools = bar.querySelector<HTMLElement>("#topbar-tools");
    const tabs = bar.querySelector<HTMLElement>("#topbar-slot");
    if (!tools || !tabs) return;
    const width = (slot: HTMLElement) => (slot.firstElementChild as HTMLElement | null)?.offsetWidth ?? 0;
    const fit = () => {
      const style = getComputedStyle(bar);
      const room = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      // Le retour (40 px), la recherche à sa largeur minimale (200 px), et 12 px entre chaque élément. Une série
      // Kavita n'a que le retour ; certaines pages n'ont ni l'un ni l'autre (voir noSearch).
      const base = bar.querySelector("header > .search") ? 40 + 12 + 200 + 12 : bar.querySelector("header > .btn") ? 40 + 12 : 0;
      const [w, o] = [width(tools), width(tabs)];
      stack = o > 0 && base + o > room;
      tight = w > 0 && (stack || base + w + (o ? 12 + o : 0) > room);
    };
    const sizes = new ResizeObserver(fit);
    sizes.observe(bar);
    // Un filtre choisi change la largeur de son bouton ; une page qui s'ouvre pose ou retire ses éléments.
    const changes = new MutationObserver(fit);
    for (const slot of [tools, tabs]) changes.observe(slot, { childList: true, subtree: true, characterData: true });
    fit();
    return () => {
      sizes.disconnect();
      changes.disconnect();
    };
  });
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  // Plex Home, ou plusieurs comptes Jellyfin ou Emby : « Qui regarde ? » une fois au lancement, sauf avec la connexion
  // automatique.
  let choosingProfile = $state(false);
  let profileAsked = false;

  /** Droit d'administration inconnu (plex.tv injoignable) : redemandé toutes les 30 s, tant que le serveur est le même. */
  let adminRetry: ReturnType<typeof setTimeout> | undefined;
  function retryAdmin(serverId: string, delay = 30_000) {
    clearTimeout(adminRetry);
    adminRetry = setTimeout(async () => {
      if (nav.serverId !== serverId) return;
      const admin = await api.isAdmin().catch(() => null);
      if (nav.serverId !== serverId) return;
      if (admin === null) retryAdmin(serverId, Math.min(delay * 2, 300_000));
      else setAdmin(admin);
    }, delay);
  }

  /** Droit d'administration du serveur : Plex (fiches, réglages, tableau de bord) ou Jellyfin et Emby (tableau de bord). */
  function setAdmin(admin: boolean) {
    nav.admin = admin && nav.serverKind !== "jellyfin";
    nav.jellyfinAdmin = admin && nav.serverKind === "jellyfin";
  }

  /** Un serveur vient d'être choisi : son administrateur sera accueilli (voir plus bas). */
  function connected() {
    // Ce qui a été trouvé pour le serveur d'avant ne dit rien du nouveau : c'est lui qui serait accueilli.
    setup.relay = undefined;
    setup.fresh = true;
    return refresh();
  }

  /** Maku Server relié depuis la fenêtre d'accueil : la même suite que s'il avait été trouvé tout seul. */
  async function linked() {
    await refresh();
    setup.welcome = "ready";
    goTop({ name: "settings", page: "interface" });
  }

  // Premier passage d'un administrateur sur ce serveur : Maku Server ou le plugin y est, Maku ouvre Réglages ›
  // Interface, avec ce qui est relié ; ni l'un ni l'autre, et rien de relié à la main : le guide d'installation. Parti
  // ailleurs entre-temps, il n'est pas dérangé.
  $effect(() => {
    if (!setup.fresh || setup.relay === undefined || !session?.serverName || session.unified || !isAdmin()) return;
    const { seerrUrl, tracearrUrl, serverId } = session;
    const found = !!setup.relay;
    untrack(() => {
      setup.fresh = false;
      if (wasWelcomed(serverId ?? "") || !["home", "settings"].includes(nav.view.name) || player.active) return;
      if (!found && (seerrUrl || tracearrUrl)) return;
      markWelcomed(serverId ?? "");
      setup.welcome = found ? "ready" : "guide";
      if (found) goTop({ name: "settings", page: "interface" });
    });
  });

  async function refresh() {
    session = await api.session();
    setServerRoute(session.serverRoute);
    nav.serverKind = session.serverKind;
    nav.serverBrand = session.serverBrand;
    nav.unified = !!session.unified;
    // Autre serveur que celui d'avant : ce qui était gardé en mémoire pour l'ancien est oublié.
    const serverId = session.serverId ?? "";
    if (serverId !== nav.serverId) {
      const first = nav.serverId === "";
      nav.serverId = serverId;
      setup.relay = undefined;
      setup.welcome = null;
      // Le calendrier est celui de son Maku Server : il revient s'il en a un (plus bas).
      nav.calendar = false;
      nav.menuSettled = false;
      if (!first) scopeChanged();
    }
    // Chaque serveur a sa couleur ; en changer, ou changer de serveur principal en mode unifié, change la teinte.
    if (serverId) showServerTheme(serverId, session.mainServerId);
    else if (session.loggedIn) showPlexTheme();
    // Bibliothèques et droit d'administration : demandés tout de suite, en même temps que les profils du compte, au
    // lieu de l'un après l'autre (le menu attendait deux allers-retours de plus).
    const wanted = session.serverName
      ? { sections: api.sections().catch(() => [] as Section[]), admin: api.isAdmin().catch(() => null) }
      : null;
    if (session.loggedIn && session.plexRemembered && session.serverKind === "plex") {
      const home = await api.homeUsers().catch(() => null);
      nav.homeProfiles = home?.users.length ?? 0;
      if (!profileAsked && !session.autoSignIn && nav.homeProfiles > 1) {
        profileAsked = true;
        choosingProfile = true;
        return;
      }
      profileAsked = true;
    } else if (session.loggedIn && session.serverKind === "jellyfin" && !session.unified) {
      const emby = session.serverBrand === "Emby";
      nav.homeProfiles = session.accounts.filter((a) => a.emby === emby).length;
      if (!profileAsked && !session.autoSignIn && nav.homeProfiles > 1) {
        profileAsked = true;
        choosingProfile = true;
        return;
      }
      profileAsked = true;
    } else if (session.loggedIn) nav.homeProfiles = 0;
    if (wanted) {
      let kavita: Promise<unknown> = Promise.resolve();
      sections = await wanted.sections;
      // Kavita : ses bibliothèques (livres, BD, mangas) à la suite des autres, sauf au téléviseur ; chargées à part,
      // pour ne pas retarder le menu.
      if (session.kavitaUrl && !device.tv) {
        const base = sections;
        kavita = bookSections().then((extra) => {
          if (extra.length && sections === base) sections = [...base, ...extra];
        });
      } else books.libraries = [];
      // Serveur joignable : la progression jouée hors ligne lui est renvoyée, les téléchargements reprennent.
      if (sections.length) {
        checkOfflineAllowed();
        syncOffline();
      }
      // Édition des métadonnées et réglages du serveur : réservés à son administrateur. Si plex.tv n'a pas répondu
      // (on ne sait pas), Maku redemande un peu plus tard, au lieu de cacher l'administration jusqu'au redémarrage.
      const admin = await wanted.admin;
      setAdmin(admin ?? false);
      if (admin === null) retryAdmin(session.serverId ?? "");
      // Administrateur de Seerr : la gestion des demandes (Admin › Demandes).
      const answers: Promise<unknown>[] = [kavita, checkSeerrManager(!!session.seerrUrl)];
      // Seerr ou Tracearr sans adresse : le relais Maku Server du serveur, s'il y en a un, les fournit.
      if (!session.seerrUrl || !session.tracearrUrl) {
        answers.push(api.relayDiscover().catch(() => null).then(async (r) => {
          if (nav.serverId !== serverId) return;
          if (r?.applied) {
            session = await api.session();
            await checkSeerrManager(!!session.seerrUrl);
          }
          // Rien à l'adresse du serveur : celui que l'administrateur a désigné lui-même reste.
          setup.relay = r ?? setup.relay ?? null;
        }));
      } else setup.fresh = false;
      // Calendrier des sorties : son entrée n'apparaît que si le Maku Server du serveur le propose (Radarr, Sonarr).
      // La plage demandée est celle que la page affichera : elle s'ouvrira sans attendre.
      const shown = calendarRange(device.phone ? "month" : "week", new Date());
      answers.push(loadCalendar(shown.from, shown.to).then((c) => {
        if (nav.serverId === serverId) nav.calendar = c !== null;
      }, () => {}));
      // Kavita par Maku Server : le compte Kavita de l'utilisateur, si l'administrateur lui a ouvert des bibliothèques ;
      // il passe avant un Kavita saisi à la main. Ses bibliothèques sont relues si l'accès a changé.
      if (!device.tv) {
        const had = !!session.kavitaUrl;
        answers.push(api.kavitaRelay().then(async (r) => {
          nav.kavitaAdmin = !!r?.admin;
          if (!r?.changed && (r || !had)) return;
          session = await api.session();
          const base = sections.filter((s) => s.kind !== "book");
          if (!session.kavitaUrl) books.libraries = [];
          sections = session.kavitaUrl ? [...base, ...(await bookSections())] : base;
        }, () => {}));
      }
      void Promise.allSettled(answers).then(() => {
        if (nav.serverId === serverId) nav.menuSettled = true;
      });
    }
  }

  // Retour dans l'application (téléphone surtout) ou réseau revenu : l'adresse du serveur a pu changer
  // (Wi-Fi ↔ 4G). Sans cette vérification, la page attendait une adresse injoignable et restait vide.
  // La page elle-même peut aussi avoir été rechargée par Android pendant l'absence : on vérifie d'abord.
  let hiddenAt = 0;
  // Les essais, leurs reprises après un échec et le journal sont dans serverCheck.ts.
  const checker = serverChecker({
    // Plex : son adresse a pu changer (Jellyfin et Emby n'en ont qu'une).
    reconnect: () => (session?.serverKind === "jellyfin" && !session.unified ? Promise.resolve(false) : api.reconnect()),
    changed: async () => {
      sections = await api.sections().catch(() => sections);
      reload();
    },
    // Avec tous les serveurs : ce qui a été regardé hors ligne lui est renvoyé, et les téléchargements reprennent.
    after: syncOffline,
    log: diag,
  });
  function checkServer(force = false, reason = "retour dans Maku", confirmed = false) {
    if (!session?.serverName) return;
    if (!force && Date.now() - hiddenAt < 15000) return;
    void checker.check(reason, confirmed);
  }

  /** Relit les bibliothèques du serveur ; celles de Kavita ne bougent pas. */
  async function refreshSections() {
    const books = sections.filter((s) => s.kind === "book");
    const next = await api.sections().catch(() => null);
    if (next) sections = [...next, ...books];
    return next;
  }
  nav.refreshSections = refreshSections;

  /**
   * Mode unifié : un serveur est revenu, a changé d'adresse, ou sa bibliothèque est arrivée après les autres. Les listes
   * sont relues, là où l'on en est ; une fiche ouverte ou une lecture ne sont pas dérangées.
   */
  async function unifiedChanged() {
    if (!session?.unified) return;
    if (!sections.length) return refresh();
    await refreshSections();
    if (["home", "section"].includes(nav.view.name) && !bookLibrary && !watching && !nav.menu && !nav.tvMenu) reload();
  }

  onMount(() => {
    const unified = listen("unified-changed", unifiedChanged);
    // Téléchargements de l'appareil : lisibles même sans réseau, avant toute réponse du serveur.
    if (offlineAvailable()) loadOffline().catch(() => {});
    api.reconnect().catch(() => false).finally(refresh);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else checkServer();
    };
    const onOnline = () => checkServer(true, "réseau revenu");
    document.addEventListener("visibilitychange", onVisibility);
    const stopPending = watchPending();
    const stopLibraries = watchLibraries();
    const stopLink = linkDevices();
    window.addEventListener("online", onOnline);
    // Android (MainActivity.kt) : retour dans l'application et changement de réseau. La vérification est
    // rapide quand l'adresse répond toujours, on la fait donc à chaque retour.
    const w = window as { __makuResume?: () => void; __makuNetwork?: () => void };
    w.__makuResume = () => checkServer(true);
    // Android prévient pendant que l'ancien réseau répond encore : la vérification est contrôlée de nouveau ensuite.
    w.__makuNetwork = () => checkServer(true, "changement de réseau", true);
    // Une progression de lecture non envoyée (player.svelte.ts) : l'adresse a peut-être changé sans signal.
    setServerLost((reason) => {
      if (session?.serverName) void checker.lost(reason);
    });
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stopPending();
      stopLibraries();
      stopLink();
      window.removeEventListener("online", onOnline);
      unified.then((f) => f());
    };
  });

  // Bouton Retour (Android, souris) : il ferme d'abord ce qui est ouvert par-dessus la page.
  onBack(() => {
    if (nav.closePlayerMenu) nav.closePlayerMenu();
    else if (nav.profiles) nav.profiles = false;
    else if (nav.collectionFor || nav.collectionBatch) nav.collectionFor = nav.collectionBatch = null;
    else if (nav.playlistFor) nav.playlistFor = null;
    else if (nav.removingFor) nav.removingFor = null;
    else if (nav.infoFor) nav.infoFor = null;
    else if (nav.trailer) nav.trailer = null;
    else if (nav.tvMenu) nav.tvMenu = null;
    else if (nav.menu) nav.menu = null;
    else if (nav.libraryMenu) nav.libraryMenu = null;
    else if (nav.editing) nav.editing = null;
    else if (nav.matching) nav.matching = null;
    else if (nav.requesting) nav.requesting = null;
    else if (nav.reporting) nav.reporting = null;
    else if (setup.welcome === "guide") setup.welcome = null;
    // Téléviseur : le QR code de la connexion à Tracearr.
    else if (nav.authUrl) nav.authUrl = null;
    else if (player.active && player.video) stop();
    else if (player.expanded) player.expanded = false;
    else return false;
    return true;
  });

  const watching = $derived(player.active && player.video);
  const listening = $derived(player.active && !player.video);
  // Détachée, la barre de musique laisse sa place (le temps du geste, elle le tient encore) ; à l'ordinateur et sur
  // tablette, elle revient sous l'écran de lecture, dont elle porte les commandes.
  const barred = $derived(listening && !mini.on && (!floatPlayer.on || floatPlayer.dragging || (player.expanded && !device.phone)));
  const floating = $derived(listening && !mini.on && floatPlayer.on && !player.expanded);

  // La vidéo est dessinée sous la page : on rend le fond transparent pendant la lecture. Sur ordinateur,
  // seulement quand mpv affiche l'image : avant, la fenêtre transparente laisserait voir le bureau.
  $effect(() => {
    document.documentElement.classList.toggle("playing", watching && player.embedded && (player.web || player.videoReady));
  });

  // Largeur de la barre latérale, reprise par les fonds plein écran des fiches.
  $effect(() => {
    document.documentElement.style.setProperty("--sidebar-w", device.phone ? "0px" : sidebar.collapsed || device.tv ? "73px" : "237px");
  });

  // Chaque nouvelle vue repart du haut ; une page rechargée ou retrouvée (Retour) reprend où on l'avait quittée.
  $effect(() => {
    void nav.view;
    if (!content) return;
    const spot = takeSpot();
    if (spot) restoreSpot(content, spot);
    else content.scrollTo({ top: 0 });
  });

  // Style Liquid Glass : les vitres courbent la page derrière elles.
  $effect(bendGlass);

  // Téléviseur : OK sur le champ de recherche l'ouvre vide, prêt pour une nouvelle recherche. Jusque-là, la
  // recherche précédente reste (en revenant d'une fiche ou d'une demande) ; ses résultats restent affichés
  // jusqu'à ce que la nouvelle soit tapée.
  function clearOnTvEdit(input: HTMLInputElement) {
    const clear = () => {
      clearTimeout(searchTimer);
      query = "";
    };
    input.addEventListener("tvedit", clear);
    return { destroy: () => input.removeEventListener("tvedit", clear) };
  }

  // Sur téléviseur et téléphone, la page de recherche s'ouvre sur le champ de saisie.
  function tvAutofocus(input: HTMLInputElement) {
    if ((device.tv || device.phone) && !query) input.focus();
  }

  // Téléphone : les rubriques des onglets n'ont pas de bouton Retour (le bouton d'Android suffit), sauf sorties de la
  // barre : elles s'ouvrent alors de l'onglet Bibliothèques.
  const TAB_VIEWS = ["home", "libraries", "discover", "stats", "settings"];
  /** Téléphone : pages dont le fond (image ou couleur) passe derrière l'en-tête, transparent. */
  const CLEAR_VIEWS = ["stats", "item", "mix", "seerr", "book"];
  // Pages Kavita, sauf au téléphone : la recherche du haut (films, séries, artistes) n'y sert pas. Une bibliothèque a la sienne, et le bouton retour à côté de son titre : pas de barre du haut ; une série garde le retour seul, sur
  // son fond, comme la fiche d'un film.
  const bookLibrary = $derived(nav.view.name === "section" && nav.view.kind === "book");
  const bookPage = $derived(bookLibrary || nav.view.name === "book");
  // Téléphone : le nom de la page ouverte, écrit dans l'en-tête à la place de « MAKU » (la page ne le répète pas).
  // Rien pour l'accueil et les fiches, qui gardent le nom de Maku.
  const pageName = $derived.by(() => {
    const v = nav.view;
    if (v.name === "section") return v.title;
    if (v.name === "downloads") return t("offline.title");
    if (v.name === "libraries") return t("phone.libraries");
    if (v.name === "discover" || v.name === "browse") return t("discover.title");
    if (v.name === "stats") return t("stats.title");
    if (v.name === "calendar") return t("calendar.title");
    if (v.name === "settings") return t("sidebar.settings");
    if (v.name === "history") return t("dashboard.history");
    if (v.name === "admin") return t(v.page === "dashboard" ? "admin.dashboard" : v.page === "requests" ? "admin.requests" : v.page === "books" ? "admin.books" : "admin.serverSettings");
    return undefined;
  });

  /** Téléphone : la bibliothèque de livres où l'on cherche, sinon rien. */
  const bookSearch = $derived(nav.view.name === "search" && nav.view.section?.kind === "book" ? nav.view.section : null);
  /** Téléphone, la loupe : partout, ou dans la bibliothèque de livres ouverte (la recherche générale ne les connaît pas). */
  function openSearch() {
    const v = nav.view;
    go({ name: "search", query: "", section: v.name === "section" && v.kind === "book" ? { key: v.key, title: v.title, kind: v.kind } : undefined });
  }

  function onSearchInput() {
    clearTimeout(searchTimer);
    // Téléchargements : la page se filtre elle-même, au fil de la saisie.
    if (nav.view.name === "downloads") return;
    searchTimer = setTimeout(() => {
      const q = query.trim();
      if (q.length < 2) return;
      // Depuis une bibliothèque, la recherche ne montre que ses titres, et depuis Découvrir ceux de Seerr ; ailleurs,
      // elle cherche partout.
      const section = searched ?? undefined;
      if (nav.view.name === "search") nav.view = { name: "search", query: q, section };
      else go({ name: "search", query: q, section });
    }, 350);
  }

  /** La bibliothèque (ou Seerr) où cherche la barre du haut ; aucune : partout. */
  const searched = $derived.by((): SearchSection | null => {
    // Une fiche garde la bibliothèque (ou Découvrir) d'où l'on vient, même de fiche en fiche ; celles de la musique en
    // cours, seulement si c'est une bibliothèque musicale.
    const DETAILS = ["item", "mix", "seerr", "person"];
    let v = nav.view;
    let playing = false;
    for (let i = nav.history.length - 1; DETAILS.includes(v.name) && i >= 0; i--) {
      playing ||= v.name === "item" && !!v.playing;
      v = nav.history[i];
    }
    const from = searchedOn(v);
    return playing && from?.kind !== "artist" ? null : from;
  });

  function searchedOn(v: View): SearchSection | null {
    if (v.name === "section" && v.kind !== "book") return { key: v.key, title: v.title, kind: v.kind };
    if (session?.seerrUrl && (v.name === "discover" || v.name === "browse")) return { key: "seerr", title: t("discover.title"), kind: "seerr" };
    return (v.name === "search" && v.section) || null;
  }
  const searchHint = $derived.by(() => {
    const title = nav.view.name === "downloads" ? t("offline.title") : searched?.title;
    return title ? t("app.searchIn", { title }) : t("app.searchPlaceholder");
  });

  /** Ordinateur : rien à chercher dans le calendrier, les statistiques, l'administration ni les réglages. */
  const noSearch = $derived(!device.phone && !device.tv && ["calendar", "stats", "admin", "settings", "history"].includes(nav.view.name));
  /** Ni retour : ces pages s'ouvrent du menu. Sauf l'historique des lectures, ouvert depuis le tableau de bord. */
  const noBack = $derived(noSearch && nav.view.name !== "history");
  /** Barre du haut sans rien (pas même les onglets de la page) : elle s'efface, et la page commence en haut. */
  const emptyHeader = $derived(noBack && !topbar.filled);
  /** Windows : la page passe derrière la barre transparente de la fenêtre. Les statistiques ont leur propre fondu, dans leur
   *  fond coloré. */
  let behind = $state(false);
  $effect(() => {
    if (!device.framed || !emptyHeader || !content) return;
    const el = content;
    const read = () => (behind = el.scrollTop > 4);
    read();
    el.addEventListener("scroll", read, { passive: true });
    return () => el.removeEventListener("scroll", read);
  });

  // Le champ suit la page : vide en ouvrant une bibliothèque, Découvrir, les téléchargements ou la recherche du menu, et
  // la recherche affichée quand on y revient. Pas pendant la saisie, que la page suit de son côté.
  let shown = "";
  $effect(() => {
    const v = nav.view;
    const page = v.name === "section" ? `section/${v.key}` : v.name === "search" ? `search/${v.section?.key ?? ""}/${v.query}` : v.name;
    if (page === shown) return;
    shown = page;
    if (!["section", "search", "discover", "browse", "downloads"].includes(v.name)) return;
    if (v.name === "search" && v.query && document.activeElement?.matches('header input[type="search"]')) return;
    clearTimeout(searchTimer);
    query = v.name === "search" ? v.query : "";
  });
</script>

{#if !session}
  <div class="center muted">{t("common.c1.loading")}</div>
{:else if !session.loggedIn}
  <Login onDone={connected} />
{:else if (choosingProfile || nav.profiles) && session.serverKind === "jellyfin"}
  <Login
    current={session.accountKey}
    cancel={choosingProfile ? undefined : () => (nav.profiles = false)}
    onLeave={() => {
      choosingProfile = true;
      nav.profiles = false;
    }}
    onDone={(switched) => {
      choosingProfile = false;
      nav.profiles = false;
      if (!switched) return refresh();
      nav.history = [];
      nav.view = { name: "home" };
      // Autre compte, parfois du même serveur : son état « vu » et ses reprises ne sont pas ceux du précédent.
      scopeChanged();
      void connected();
    }}
  />
{:else if choosingProfile || nav.profiles}
  <!-- Nouveau profil : on repart de l'accueil, avec ses bibliothèques et ses droits. -->
  <ProfilePicker
    cancel={choosingProfile ? undefined : () => (nav.profiles = false)}
    onDone={(switched) => {
      choosingProfile = false;
      nav.profiles = false;
      if (switched) {
        nav.history = [];
        nav.view = { name: "home" };
        // Autre profil : son état « vu » et ses reprises ne sont pas ceux du précédent.
        scopeChanged();
      }
      refresh();
    }}
  />
{:else if !session.serverName}
  <ServerPicker onDone={connected} />
{:else}
  <!-- Derrière le mini lecteur, la page garde sa taille : elle est là, au même endroit, quand la grande fenêtre revient. -->
  <div class="app" class:listening class:away={mini.on} style:width={mini.on ? `${mini.pageW}px` : null} style:height={mini.on ? `${mini.pageH}px` : null} inert={mini.on}>
  <!-- Téléviseur : fond flouté de la page (musique, statistiques), derrière le menu translucide. -->
  {#if device.tv}
    {#key ambient.image}
      {#if ambient.image}<div class="tv-ambient" aria-hidden="true"><div style:background-image={`url("${ambient.image}")`}></div></div>{/if}
    {/key}
  {/if}
  <div class="shell" class:behind={watching} class:collapsed={sidebar.collapsed} class:phone={device.phone}>
    {#if !device.phone}<Sidebar {sections} serverName={session.serverName} />{/if}

    <main data-nav-zone>
      {#if device.phone}
        <!-- Téléphone : en-tête compact (logo et recherche), sous la barre d'état. -->
        <!-- Le nom est au milieu de l'écran : les deux côtés (retour, loupe) ont la même largeur, même vides. -->
        <header class="phone-header" class:searching={nav.view.name === "search"} class:clear={CLEAR_VIEWS.includes(nav.view.name)} class:scrolled>
          <span class="side">
            {#if nav.history.length && !(TAB_VIEWS.includes(nav.view.name) && phoneBar(sections).some((x) => x.id === nav.view.name))}
              <button class="icon-btn" onclick={back} aria-label={t("common.c1.back")}><Icon name="back" /></button>
            {/if}
          </span>
          {#if nav.view.name === "search"}
            <label class="search">
              <Icon name="search" size={18} />
              <input type="search" placeholder={bookSearch ? t("books.searchHint") : t("app.searchPlaceholder")} aria-label={bookSearch ? t("books.search", { library: bookSearch.title }) : undefined} bind:value={query} oninput={onSearchInput} use:tvAutofocus use:clearOnTvEdit />
            </label>
          {:else}
            <!-- Hors de l'accueil et des fiches, le nom de la page à la place de celui de Maku, dans la même
                 écriture : la page ne le répète pas. -->
            <span class="brand">
              <Logo size={30} bare />
              <Wordmark size={30} text={pageName} />
            </span>
            <!-- Dans une bibliothèque de livres, la loupe ne cherche que là ; pas de loupe sur la fiche d'une série. -->
            <span class="side end">
              {#if nav.view.name !== "book"}
                <button class="icon-btn" onclick={openSearch} aria-label={t("phone.search")}>
                  <Icon name="search" />
                </button>
              {/if}
            </span>
          {/if}
        </header>
      {/if}
      <!-- Tablette : ce qui défile sous l'heure et la batterie (et sous la barre du haut) est flouté. -->
      {#if device.tablet}
        <div class="status-band" class:on={under} style:height={bookLibrary || emptyHeader ? null : `${headerHeight}px`} aria-hidden="true"></div>
      {/if}
      <!-- Sur téléviseur, la recherche passe par le menu : la barre n'apparaît que sur sa page. -->
      {#if !device.phone && (!device.tv || nav.view.name === "search") && !bookLibrary}
      <header data-nav-low bind:this={header} bind:offsetHeight={headerHeight} class:tight class:stack class:bare={noSearch} class:empty={emptyHeader} class:banded={device.tablet && under} class:clear={nav.view.name === "item" || nav.view.name === "mix" || nav.view.name === "seerr" || nav.view.name === "book"}>
        {#if !noBack}
          <button class="btn round ghost" disabled={!nav.history.length} onclick={back} aria-label={t("common.c1.back")}>
            <Icon name="back" />
          </button>
        {/if}
        {#if !bookPage && !noSearch}
          <label class="search">
            <Icon name="search" size={18} />
            <input type="search" placeholder={searchHint} bind:value={query} oninput={onSearchInput} use:tvAutofocus use:clearOnTvEdit />
          </label>
        {/if}
        <!-- Les outils (filtres, boutons) et les onglets de la page ouverte, sur la ligne de la recherche : voir
             inTopbar. -->
        {#if !device.tv}
          <div class="slot tools" id="topbar-tools"></div>
          <div class="slot tabs-slot" id="topbar-slot"></div>
        {/if}
      </header>
      {/if}
      <div class="content" class:headless={!device.phone && (bookLibrary || emptyHeader)} class:tabbed={topbar.filled && !device.phone} style:padding-top={topbar.filled && !device.phone ? `${headerHeight}px` : null} bind:this={content} onscroll={device.phone ? onPhoneScroll : device.tablet ? onTabletScroll : undefined}>
        {#key nav.view}
          {#if nav.view.name === "home"}
            <Home {sections} />
          {:else if nav.view.name === "libraries"}
            <Libraries {sections} />
          {:else if nav.view.name === "section" && nav.view.kind === "book"}
            <BookLibrary libraryId={bookLibraryId(nav.view.key) ?? 0} title={nav.view.title} />
          {:else if nav.view.name === "book"}
            <BookSeries id={nav.view.id} />
          {:else if nav.view.name === "section" && nav.view.kind === "artist"}
            <MusicLibrary sectionKey={nav.view.key} title={nav.view.title} />
          {:else if nav.view.name === "section"}
            <Library
              sectionKey={nav.view.key}
              title={nav.view.title}
              kind={nav.view.kind}
              initialTab={nav.view.tab}
              initialGenre={nav.view.genre}
              initialFocus={nav.view.focusKey}
              initialScroll={nav.view.scroll}
              initialLoaded={nav.view.loaded}
              smart={nav.view.smart}
            />
          {:else if nav.view.name === "item"}
            <ItemDetail ratingKey={nav.view.ratingKey} />
          {:else if nav.view.name === "mix"}
            <MixDetail id={nav.view.id} />
          {:else if nav.view.name === "person"}
            <Person id={nav.view.id} name={nav.view.personName} photo={nav.view.photo} seerr={nav.view.seerr ?? false} />
          {:else if nav.view.name === "search" && nav.view.section?.kind === "book"}
            <BookSearch libraryId={bookLibraryId(nav.view.section.key) ?? 0} title={nav.view.section.title} query={nav.view.query} />
          {:else if nav.view.name === "search"}
            <Search query={nav.view.query} section={nav.view.section} hasSeerr={!!session.seerrUrl} />
          {:else if nav.view.name === "discover"}
            {#if session.seerrUrl}<Discover />{:else}<div class="page"><ServiceSetup service="seerr" {session} onChange={refresh} /></div>{/if}
          {:else if nav.view.name === "browse"}
            <Browse view={nav.view} />
          {:else if nav.view.name === "seerr"}
            <SeerrDetail mediaType={nav.view.mediaType} tmdbId={nav.view.tmdbId} />
          {:else if nav.view.name === "stats"}
            <Stats {session} onChange={refresh} />
          {:else if nav.view.name === "calendar"}
            <Calendar seerr={!!session.seerrUrl} />
          {:else if nav.view.name === "downloads"}
            <!-- Sans le droit de télécharger, la page n'existe pas (même ouverte avant que le droit ne soit retiré). -->
            {#if showDownloads()}<Downloads search={device.phone || device.tv ? "" : query} />{/if}
          {:else if nav.view.name === "settings"}
            {#key nav.view.page}<Settings {session} onChange={refresh} initialPage={nav.view.page} />{/key}
          {:else if nav.view.name === "history"}
            <PlayHistory view={nav.view} />
          {:else if nav.view.name === "admin"}
            {#key nav.view.page}<Admin page={nav.view.page} initialTab={nav.view.tab} />{/key}
          {/if}
        {/key}
      </div>
      <!-- Ordinateur : la barre musique sous le contenu seulement, le menu de gauche garde toute la hauteur. -->
      {#if barred && !device.tv && !device.phone}<MusicBar />{/if}
    </main>
  </div>
  {#if listening && device.tv}<TvMiniPlayer />{/if}
  {#if device.phone && !watching}<PhoneDock {sections} listening={barred} />{/if}
  </div>
{/if}

{#if floating && !device.tv}<FloatingPlayer />{/if}

{#if listening && player.expanded}
  {#if device.tv}<TvNowPlaying />{:else}<NowPlaying />{/if}
{/if}

{#if device.framed && !mini.on}<WindowBar veiled={behind && emptyHeader && nav.view.name !== "stats" && !player.expanded && !watching} />{/if}

{#if mini.on}
  <MiniPlayer />
{:else if watching}
  <PlayerOverlay />
{/if}

<!-- Lecteur de BD et de mangas (Kavita), par-dessus tout. -->
{#if books.reading}{#key books.reading}{#if books.reading.format === "epub"}<EpubReader />{:else}<BookReader />{/if}{/key}{/if}

<!-- Bande-annonce YouTube : s'ouvre par-dessus la fiche, sans lecture en cours. -->
<TrailerOverlay />

{#if nav.tvMenu}
  <TvMenu />
{/if}
{#if nav.menu}
  <CardMenu />
{/if}
{#if nav.libraryMenu}
  <LibraryMenu />
{/if}
{#if nav.libraryConfirm}
  <LibraryConfirm />
{/if}
{#if nav.libraryEditing}
  <LibraryEdit />
{/if}

{#if nav.editing}
  <EditDialog />
{/if}

{#if nav.matching}
  <FixMatchDialog />
{/if}

{#if nav.collectionFor || nav.collectionBatch}
  <AddToCollection />
{/if}

{#if nav.playlistFor}
  <AddToPlaylist />
{/if}

{#if nav.removingFor}
  <RemoveFromPlaylist />
{/if}

{#if nav.deleting}
  <DeleteTitle />
{/if}

{#if nav.sharing}
  <SharePlaylist />
{/if}

{#if nav.infoFor}
  <TrackInfo />
{/if}

{#if nav.requesting}
  <RequestDialog media={nav.requesting} />
{/if}

{#if nav.reporting}
  <ReportDialog />
{/if}

{#if setup.welcome === "guide" && session?.serverName}
  <WelcomeGuide serverName={session.serverName} onlinked={linked} />
{/if}

<!-- Téléviseur : la validation Tracearr se fait sur le téléphone, depuis ce QR code. -->
<svelte:window onkeydown={(e) => e.key === "Escape" && nav.authUrl && (nav.authUrl = null)} />
{#if nav.authUrl}
  <div class="auth-qr" role="dialog" aria-label={t("app.authTracearr")}>
    <div class="auth-card">
      <QrCode text={nav.authUrl} size={260} />
      <div>
        <h2>{t("app.authTracearr")}</h2>
        <p class="muted">{t("app.authScan")}</p>
        <button class="btn" onclick={() => (nav.authUrl = null)}>{t("common.c1.cancel")}</button>
      </div>
    </div>
  </div>
{/if}

<UpdateDialog />

<ServerMessage film={watching} />

<Toasts raised={barred && !device.phone} film={watching} />

<style>
  /* La barre musique, quand elle est affichée, prend sa hauteur sous l'application. */
  .app {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto auto;
    height: 100%;
  }

  .app.away {
    visibility: hidden;
  }

  /* Le flou se fait sur un calque dix fois plus petit, agrandi ensuite : même rendu qu'un grand flou,
     pour une fraction du travail du processeur graphique de la TV. */
  .tv-ambient {
    position: fixed;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
    animation: ambient-in 0.5s ease-out;
  }

  .tv-ambient div {
    position: absolute;
    top: -1%;
    left: -1%;
    width: 10.2%;
    height: 10.2%;
    background-position: center;
    background-size: cover;
    filter: blur(5px) saturate(1.5) brightness(0.42);
    transform: scale(10);
    transform-origin: 0 0;
  }

  @keyframes ambient-in {
    from {
      opacity: 0;
    }
  }

  :global(html.tv) .shell {
    position: relative;
    z-index: 1;
  }

  /* minmax(0, …) : sans ça, la grille grandit avec le contenu et la page ne défile plus. */
  .shell {
    display: grid;
    grid-template-columns: 236px minmax(0, 1fr);
    transition: grid-template-columns 0.25s var(--ease);
    grid-template-rows: minmax(0, 1fr);
    min-height: 0;
  }

  .shell.collapsed {
    grid-template-columns: 72px minmax(0, 1fr);
  }

  /* Téléviseur : la colonne du menu ne change jamais. Menu déplié, la page glisse vers la droite (une
     translation, que la TV anime sans recalculer la mise en page) au lieu de rétrécir. */
  :global(html.tv) .shell {
    grid-template-columns: 72px minmax(0, 1fr);
    transition: none;
    overflow: hidden;
  }

  /* translateX(0) plutôt que rien : la page reste le repère de ses fonds fixés (fiches, chargement de l'accueil),
     menu plié, déplié ou en train de se replier. Sans cela, ils changeaient de repère à la fin du repli et l'on
     voyait le fond noir une demi-seconde. */
  :global(html.tv) main {
    transform: translateX(0);
    transition: transform 0.25s var(--ease);
  }

  :global(html.tv) .shell:not(.collapsed) main {
    transform: translateX(164px);
  }

  /* La page glissée dépasse de l'écran d'autant à droite. Les pages dont le bord droit compte (Réglages, calendrier,
     titre en face des onglets de la musique) s'en écartent avec cette variable, au lieu d'y être rognées. */
  :global(html.tv) .shell:not(.collapsed) {
    --menu-shift: 164px;
  }

  /* Téléphone : pas de menu latéral (les onglets sont en bas). */
  .shell.phone {
    grid-template-columns: minmax(0, 1fr);
  }

  /* En flux normal (l'en-tête de l'ordinateur, lui, flotte au-dessus du contenu). */
  .phone-header {
    position: relative;
    z-index: 10;
    display: grid;
    grid-template-columns: minmax(40px, 1fr) auto minmax(40px, 1fr);
    align-items: center;
    gap: 8px;
    min-height: 56px;
    padding: calc(var(--safe-top) + 6px) 12px 6px;
    background: var(--bg);
  }

  /* Statistiques et fiches : le fond de la page passe derrière l'en-tête, comme derrière le menu de l'ordinateur. */
  .phone-header.clear {
    background: none;
  }

  /* Accueil : l'image du bandeau monte sous l'en-tête, jusqu'en haut de l'écran. Quand le texte du bandeau
     l'atteint, il redevient plein, d'un bord fondu : la page passerait derrière le logo. Sans bandeau (hors ligne…), il garde sa place. */
  main:has(:global(.content > :is(.hero.bleed, .hero-skeleton))) > .phone-header {
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    transition: background-color 0.2s;
  }

  main:has(:global(.content > :is(.hero.bleed, .hero-skeleton))) > .phone-header:not(.scrolled) {
    background-color: transparent;
  }

  main:has(:global(.content > :is(.hero.bleed, .hero-skeleton))) > .phone-header::after {
    content: "";
    position: absolute;
    top: 100%;
    right: 0;
    left: 0;
    height: 24px;
    background: linear-gradient(var(--bg), transparent);
    pointer-events: none;
    transition: opacity 0.2s;
  }

  main:has(:global(.content > :is(.hero.bleed, .hero-skeleton))) > .phone-header:not(.scrolled)::after {
    opacity: 0;
  }

  /* Page de recherche : le retour, puis le champ sur toute la place. */
  .phone-header.searching {
    grid-template-columns: auto 1fr;
  }

  .phone-header .side {
    display: flex;
    min-width: 0;
  }

  .phone-header .side.end {
    justify-content: flex-end;
  }

  .phone-header .search {
    flex: 1;
    width: auto;
  }

  .brand {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 9px;
    font-size: 20px;
    font-weight: 800;
    letter-spacing: -0.02em;
  }

  .icon-btn {
    display: grid;
    flex: none;
    place-items: center;
    width: 42px;
    height: 42px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text);
  }

  /* La fin de la page reste au-dessus des onglets, qui flottent sur elle. */
  .shell.phone .content {
    padding-top: 0;
    padding-bottom: var(--phone-tabs);
    scroll-padding-bottom: var(--phone-tabs);
  }

  /* Elle s'éteint peu à peu derrière eux : sans ce fondu, ses textes se liraient autour de la pilule. */
  .shell.phone main::after {
    content: "";
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 5;
    height: calc(var(--phone-tabs) + 16px);
    background: linear-gradient(to bottom, transparent, color-mix(in srgb, var(--bg) 88%, transparent) 60%, var(--bg));
    pointer-events: none;
  }

  /* Masqué mais conservé pendant la lecture, pour retrouver la page au retour. */
  .shell.behind {
    visibility: hidden;
  }

  main {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  header {
    position: absolute;
    z-index: 10;
    top: 0;
    left: 0;
    right: 0;
    display: flex;
    gap: 12px;
    padding: calc(14px + var(--bar)) 40px 14px;
    background: linear-gradient(var(--bg) 0%, color-mix(in srgb, var(--bg) 0%, transparent) 100%);
    pointer-events: none;
  }

  /* Fiches et séries Kavita : le fond de la page couvre toute la fenêtre, menu compris ; le dégradé du haut, qui ne
     couvre que la page, y faisait une marque sombre en haut à gauche, contre le menu. Les fiches ont leur propre
     ombre en haut de l'image. */
  header.clear,
  header.banded {
    background: none;
  }

  /* Toute la largeur de l'écran, derrière le menu. Sans barre du haut, il ne couvre que la barre d'état. */
  .status-band {
    position: fixed;
    inset: 0 0 auto;
    z-index: 9;
    height: var(--safe-top);
    background: color-mix(in srgb, var(--bg) 62%, transparent);
    -webkit-backdrop-filter: blur(24px) saturate(1.5);
    backdrop-filter: blur(24px) saturate(1.5);
    opacity: 0;
    transition: opacity 0.2s;
    pointer-events: none;
  }

  .status-band.on {
    opacity: 1;
  }

  header > :global(*) {
    pointer-events: auto;
  }

  .ghost {
    background: #00000059;
    backdrop-filter: blur(10px);
  }

  .search {
    display: flex;
    align-items: center;
    gap: 10px;
    width: min(460px, 100%);
    height: 40px;
    padding: 0 16px;
    border: 1px solid var(--border);
    border-radius: 20px;
    background: #0000006b;
    backdrop-filter: blur(10px);
    color: var(--text-dim);
    transition: border-color 0.15s;
  }

  .search:focus-within {
    border-color: var(--accent);
  }

  /* Les onglets de la page, à droite : même hauteur et même fond vitré que la recherche, qui rétrécit pour eux. */
  /* Le retour garde sa taille : sans cela il rétrécissait à côté des onglets, et la recherche se décalait. */
  header > :global(.btn) {
    flex: none;
  }

  header .search {
    flex: 0 1 460px;
    min-width: 200px;
  }

  .slot {
    display: flex;
    flex: none;
    min-width: 0;
  }

  .slot > :global(*) {
    flex: none;
  }

  .tabs-slot {
    margin-left: auto;
  }

  .slot:empty {
    display: none;
  }

  .slot > :global(.tabs.tabs) {
    margin: 0;
    padding: 3px;
    border: 1px solid var(--border);
    background: #0000006b;
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
  }

  .slot > :global(.tabs.tabs button) {
    height: 32px;
    padding: 0 16px;
  }

  /* Fenêtre étroite : tout ne tient plus sur la ligne de la recherche. Les outils passent dessous d'abord, les
     onglets ensuite ; la recherche garde alors au moins 200 px. */
  header.tight,
  header.stack {
    flex-wrap: wrap;
  }

  header.tight .search,
  header.stack .search {
    flex: 1 1 200px;
    max-width: 460px;
  }

  header.tight .tools {
    order: 2;
    flex-basis: 100%;
  }

  header.empty {
    display: none;
  }

  /* Calendrier : ses flèches ouvrent la ligne, même quand le reste passe dessous. */
  header.bare.tight .tools {
    order: 0;
  }

  header.stack .tabs-slot {
    order: 1;
    flex-basis: 100%;
    margin-left: 0;
  }

  /* Télécommande : la pilule s'entoure, pas le champ qu'elle contient. */
  :global(html.tv) .search:focus-within {
    box-shadow: 0 0 0 2px var(--accent);
  }

  :global(html.tv) .search input:focus-visible {
    outline: none;
  }

  .search input {
    flex: 1;
    padding: 0;
    border: none;
    /* L'arrondi commun des champs rognerait le curseur et la première lettre : ici, c'est la pilule qui est ronde. */
    border-radius: 0;
    background: none;
  }

  /* Retour sur une page : elle n'est montrée qu'une fois à l'endroit quitté (voir restoreSpot). */
  .content:global(.placing) {
    opacity: 0;
  }

  .content:global(.placing) :global(*) {
    transition: none !important;
    animation: none !important;
  }

  .content {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-top: var(--page-top);
  }

  /* Sans barre du haut (bibliothèque Kavita, statistiques, accès aux livres) : la page commence en haut, le retour et la recherche de la
     bibliothèque à la place de ceux de la barre (14 px du bord, avec les 8 px de la page). */
  .content.headless {
    padding-top: calc(6px + var(--bar));
  }

  .auth-qr {
    position: fixed;
    inset: 0;
    z-index: 900;
    display: grid;
    place-items: center;
    background: #000000b8;
  }

  .auth-card {
    display: flex;
    align-items: center;
    gap: 32px;
    padding: 28px;
    border-radius: 18px;
    background: var(--bg-elev);
  }

  .auth-card h2 {
    margin: 0 0 6px;
  }

  .auth-card p {
    max-width: 280px;
    margin: 0 0 18px;
  }

</style>
