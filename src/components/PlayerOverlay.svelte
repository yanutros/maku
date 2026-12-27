<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { api, errorText } from "../lib/api";
  import { reportItem } from "../lib/issues";
  import { playbackReport } from "../lib/playbackReport";
  import { nav, toast } from "../lib/nav.svelte";
  import {
    QUALITIES,
    activeMarker,
    attachVideo,
    hasEndScreen,
    mediaCommand,
    openEndScreen,
    detachVideo,
    mpv,
    play,
    player,
    playOriginal,
    qualityLabel,
    setQuality,
    setServerStream,
    stop,
    trackLabel,
    unstall,
    useAddedSubtitle,
  } from "../lib/player.svelte";
  import Icon from "./Icon.svelte";
  import EndScreen from "./EndScreen.svelte";
  import SubtitleSearch from "./SubtitleSearch.svelte";
  import { locale, t } from "../lib/i18n";
  import { rememberTrack } from "../lib/trackPrefs";
  import { device } from "../lib/device";
  import { playerBar } from "../lib/playerBar.svelte";
  import { canMini, openMini } from "../lib/miniPlayer.svelte";

  // Téléphone : la vidéo passe en paysage et en plein écran (barres système masquées), comme Plex.
  const android = (window as { PlexrDevice?: { setVideoMode?(on: boolean): void } }).PlexrDevice;

  const appWindow = getCurrentWindow();

  let visible = $state(true);
  let fullscreen = $state(false);
  let menu = $state<"audio" | "sub" | "subsearch" | "quality" | "settings" | null>(null);
  // Téléviseur : la liste ouverte l'a été depuis le panneau « Réglages » (Retour y revient), et celle qu'on vient
  // de quitter (sa ligne reprend la sélection).
  let fromSettings = $state(false);
  let leftPanel: string | null = null;
  let side = $state<HTMLElement>();
  let hoverTime = $state<number | null>(null);
  let hoverX = $state(0);
  let dragging = $state(false);
  let bar = $state<HTMLElement>();
  // Sur mobile et TV, la vidéo est lue par cet élément plutôt que par mpv.
  let videoEl = $state<HTMLVideoElement>();
  $effect(() => {
    if (!videoEl) return;
    attachVideo(videoEl);
    return detachVideo;
  });
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let clickTimer: ReturnType<typeof setTimeout> | undefined;

  const audioTracks = $derived(player.tracks.filter((t) => t.type === "audio"));
  const subTracks = $derived(player.tracks.filter((t) => t.type === "sub"));
  const currentAudio = $derived(audioTracks.find((t) => t.id === player.aid));
  const currentSub = $derived(subTracks.find((t) => t.id === player.sid));
  // Vidéo convertie par le serveur : les pistes sont celles du serveur, choisies en relançant la conversion.
  const serverAudioId = $derived(player.streams.audioStream ?? player.serverAudio.find((t) => t.selected)?.id ?? null);
  const serverSubId = $derived(player.streams.subtitleStream ?? player.serverSubs.find((t) => t.selected)?.id ?? 0);
  const audioName = $derived(player.transcoded ? player.serverAudio.find((t) => t.id === serverAudioId)?.label : currentAudio && trackLabel(currentAudio));
  const audioLabel = $derived(audioName ?? t("player.audio"));
  const subLabel = $derived(
    player.transcoded
      ? (player.serverSubs.find((t) => t.id === serverSubId)?.label ?? t("player.none"))
      : currentSub
        ? trackLabel(currentSub)
        : t("player.none"),
  );
  // « Rechercher des sous-titres » : le compte peut en ajouter sur ce serveur (pas pour un téléchargement lu hors ligne).
  const canSearchSubs = $derived(!!player.subSearch?.allowed && !player.offline && !!player.ratingKey);
  const progress = $derived(player.duration ? (player.position / player.duration) * 100 : 0);
  const buffered = $derived(player.duration ? Math.min(100, (player.bufferedUntil / player.duration) * 100) : 0);

  function fmt(s: number) {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  }

  /*
   * Comme dans Plex, les commandes s'effacent pour laisser toute la place à l'image :
   * - pendant la lecture, après 4 s sans bouger la souris ni toucher la télécommande ;
   * - en pause, sur ordinateur et téléphone, elles restent tant que la souris est dans la fenêtre (elles partent
   *   quand elle en sort) ; à la télécommande, elles partent après 8 s sans rien toucher (le temps d'aller
   *   chercher à boire, l'image reste seule).
   * Jamais avec un menu ouvert, pendant qu'on glisse la tête de lecture, ni avec une fenêtre mpv séparée (cette
   * page lui sert alors de télécommande).
   */
  const HIDE_PLAYING = 4000;
  const HIDE_PAUSED_TV = 8000;

  function canHide() {
    return !menu && !dragging && !nav.reporting && player.embedded && !player.stalled;
  }

  function poke() {
    visible = true;
    clearTimeout(hideTimer);
    if (player.paused && !device.tv) return;
    hideTimer = setTimeout(() => {
      if (canHide()) hide();
    }, player.paused ? HIDE_PAUSED_TV : HIDE_PLAYING);
  }

  /** Les commandes s'effacent. Téléviseur : la sélection revient sur la barre de progression, d'où elle repartira. */
  function hide() {
    clearTimeout(hideTimer);
    visible = false;
    if (device.tv && document.activeElement !== skipEl) bar?.focus({ preventScroll: true });
  }

  /*
   * Téléviseur : gauche et droite reculent et avancent dans le film, depuis la barre de progression ou sans
   * même l'afficher. Un appui recule de 10 s ou avance de 30 s, et les appuis s'additionnent (le total s'affiche
   * sur l'image). Touche maintenue, la tête de lecture file de plus en plus vite le long de la barre, avec son
   * aperçu. Le film ne saute qu'une fois la télécommande au repos : une seule recherche, et non une par appui
   * (une vidéo convertie repartirait du serveur à chaque fois).
   */
  const STEP_BACK = 10;
  const STEP_FORWARD = 30;
  const SCRUB_REST = 400;
  let scrubTo: number | null = null;
  let scrubTimer: ReturnType<typeof setTimeout> | undefined;
  let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
  let holdSince = 0;
  let holdLast = 0;
  let nudge = $state<{ dir: -1 | 1; total: number } | null>(null);

  function scrub(dir: -1 | 1, e: KeyboardEvent) {
    if (!player.duration) return;
    let by = dir < 0 ? STEP_BACK : STEP_FORWARD;
    if (e.repeat) {
      // Secondes de film par seconde de maintien : une minute, puis cinq après une seconde et demie.
      by = (e.timeStamp - holdSince < 1500 ? 60 : 300) * Math.min(0.25, (e.timeStamp - holdLast) / 1000);
      poke();
    } else {
      holdSince = e.timeStamp;
    }
    holdLast = e.timeStamp;
    const from = scrubTo ?? player.position;
    // Pas jusqu'au bout : le film se terminerait sous le doigt.
    scrubTo = Math.max(0, Math.min(player.duration - 5, from + dir * by));
    player.scrubbing = true;
    player.position = scrubTo;
    hoverTime = scrubTo;
    if (bar) hoverX = (scrubTo / player.duration) * bar.clientWidth;
    nudge = { dir, total: (nudge?.dir === dir ? nudge.total : 0) + Math.abs(scrubTo - from) };
    clearTimeout(scrubTimer);
    clearTimeout(nudgeTimer);
    scrubTimer = setTimeout(() => {
      mpv("seek", scrubTo, "absolute");
      scrubTo = null;
      player.scrubbing = false;
      hoverTime = null;
    }, SCRUB_REST);
    nudgeTimer = setTimeout(() => (nudge = null), 1200);
  }

  // Retour (télécommande, Android) avec un menu de pistes ouvert : il se ferme, la sélection revient à son bouton, et
  // le film continue (sinon Retour quittait le film).
  // Téléviseur, sans menu : Retour efface d'abord les commandes affichées, le suivant quitte le film.
  $effect(() => {
    if (menu) {
      nav.closePlayerMenu = () => {
        // Une liste ouverte depuis « Réglages » : Retour revient au panneau, sur sa ligne.
        if (fromSettings && menu !== "settings" && menu !== "subsearch") {
          leftPanel = menu;
          menu = "settings";
          return;
        }
        const opener = document.querySelector<HTMLElement>(".overlay .pill.on");
        menu = null;
        opener?.focus({ preventScroll: true });
        poke();
      };
    } else if (device.tv && visible && canHide() && !player.endScreen) {
      nav.closePlayerMenu = hide;
    } else {
      nav.closePlayerMenu = null;
      return;
    }
    return () => (nav.closePlayerMenu = null);
  });

  // Téléviseur : un panneau qui s'ouvre prend la sélection, sur le choix en cours (ou la ligne qu'on vient de quitter).
  $effect(() => {
    if (!side) return;
    const from = menu === "settings" ? side.querySelector<HTMLElement>(`[data-panel="${leftPanel}"]`) : side.querySelector<HTMLElement>(".selected");
    (from ?? side.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  });

  function openSettings() {
    fromSettings = true;
    leftPanel = null;
    menu = "settings";
  }

  function openSubtitles() {
    fromSettings = false;
    menu = "sub";
  }

  // Téléviseur : l'heure, et celle où le film se terminera, en haut à droite.
  let now = $state(Date.now());
  const clock = (ms: number) => new Date(ms).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

  /** Ordinateur : la souris sort de la fenêtre, les commandes partent aussitôt (en pause comme en lecture). */
  function onPointerLeave(e: PointerEvent) {
    if (device.tv || e.pointerType === "touch") return;
    clearTimeout(hideTimer);
    if (canHide()) visible = false;
  }

  // Pause ou reprise : les commandes reviennent, puis repartent selon le nouvel état.
  $effect(() => {
    void player.paused;
    poke();
  });

  /**
   * Télécommande, commandes effacées : le premier appui (OK ou une flèche) ne fait que les réafficher, comme dans
   * Plex. OK ne met donc pas en pause par surprise, et l'on voit le temps restant sans arrêter le film. Le bouton
   * « Passer » (intro, générique), lui, reste à un seul OK.
   */
  function onKeyCapture(e: KeyboardEvent) {
    if (!device.tv || visible || player.endScreen || player.stalled || nav.reporting) return;
    if (e.key !== "Enter" && e.key !== " " && !e.key.startsWith("Arrow")) return;
    if (skipEl && document.activeElement === skipEl && e.key === "Enter") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // Gauche et droite reculent et avancent sans afficher les commandes.
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") return scrub(e.key === "ArrowRight" ? 1 : -1, e);
    poke();
  }

  // Linux, vidéo dans Maku : mpv est en plein écran dans sa propre fenêtre, sans ses commandes. Dès qu'il affiche
  // l'image, la fenêtre de Maku passe en plein écran et devant lui ; une seconde fois un peu plus tard, mpv
  // redemandant lui-même le plein écran une fois le film chargé (ce qui peut le ramener devant).
  $effect(() => {
    if (!player.under || !player.videoReady) return;
    const raise = () => {
      fullscreen = true;
      appWindow.setFullscreen(true).then(() => appWindow.setFocus()).catch(() => {});
    };
    raise();
    const again = setTimeout(raise, 1200);
    return () => clearTimeout(again);
  });

  async function toggleFullscreen() {
    // Sous la fenêtre de Maku, le film est toujours en plein écran : en sortir laisserait les commandes dans une
    // petite fenêtre, loin de l'image.
    if (player.under) return;
    try {
      fullscreen = !(await appWindow.isFullscreen());
      await appWindow.setFullscreen(fullscreen);
    } catch {
      // Sur mobile, l'application occupe déjà tout l'écran.
    }
  }

  async function close() {
    if (fullscreen) await appWindow.setFullscreen(false);
    stop();
    player.active = false;
  }

  /*
   * « Signaler un problème » depuis la vidéo : le relevé est pris à l'instant du clic, puis la vidéo attend que la
   * fenêtre se ferme pour repartir (seulement si elle jouait).
   */
  const canReport = $derived(nav.canReport && !!player.ratingKey);
  let preparing = $state(false);
  let reported = false;
  let resume = false;

  async function report() {
    if (preparing) return;
    preparing = true;
    menu = null;
    const playback = playbackReport();
    resume = !player.paused;
    if (resume) mediaCommand("pause");
    try {
      reportItem(await api.metadata(player.ratingKey), playback);
    } catch (e) {
      toast(errorText(e), true);
      afterReport();
    } finally {
      preparing = false;
    }
  }

  function afterReport() {
    if (resume) mediaCommand("play");
    resume = false;
    poke();
  }

  $effect(() => {
    if (nav.reporting) {
      reported = true;
      return;
    }
    if (!reported) return;
    reported = false;
    if (device.tv) document.querySelector<HTMLElement>(".overlay .report")?.focus({ preventScroll: true });
    afterReport();
  });

  // Épisode précédent ou suivant de la série.
  function goTo(key: string | null) {
    if (key) play(key).catch((e) => toast(errorText(e), true));
  }

  /** Dernier appui sur l'image : fait au doigt ? Et les commandes étaient-elles affichées à ce moment-là ? */
  let touched = false;
  let shownAtTouch = false;

  function onStageDown(e: PointerEvent) {
    touched = e.pointerType === "touch";
    shownAtTouch = visible;
  }

  // Un clic sur la vidéo met en pause ; un double clic bascule le plein écran.
  //
  // Au doigt, l'image ne met jamais en pause : sans souris, toucher l'écran est le seul moyen de faire venir les
  // commandes, et le film s'arrêtait à chaque fois qu'on voulait voir l'heure ou changer une option. Le premier appui
  // les affiche, le suivant les efface ; la pause a son bouton.
  function onStageClick() {
    if (menu) {
      menu = null;
      return;
    }
    if (touched) {
      clearTimeout(hideTimer);
      if (!shownAtTouch) poke();
      else if (canHide()) visible = false;
      return;
    }
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => mpv("cycle", "pause"), 220);
  }

  function onStageDblClick() {
    clearTimeout(clickTimer);
    toggleFullscreen();
  }

  function timeAt(clientX: number) {
    const rect = bar!.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    hoverX = ratio * rect.width;
    return ratio * player.duration;
  }

  // Aperçu au-dessus de la barre : la miniature du serveur la plus proche de l'instant survolé.
  const PREVIEW_W = 240;
  const preview = $derived.by(() => {
    const p = player.previews;
    if (!p || hoverTime === null || !bar) return null;
    const ms = Math.max(0, hoverTime * 1000);
    const width = PREVIEW_W;
    const height = Math.round((PREVIEW_W * (p.height || 9)) / (p.width || 16));
    // Centré sur la tête de lecture, sans dépasser des bords de la barre.
    const left = Math.min(Math.max(hoverX, width / 2), bar.clientWidth - width / 2);
    if (p.kind === "frame") {
      const at = Math.round(ms / p.intervalMs) * p.intervalMs;
      return { left, width, height, style: `background-image: url("${p.url.replace("{ms}", String(at))}"); background-size: cover` };
    }
    // Planches de vignettes (Jellyfin) : la bonne planche, puis la bonne case.
    const per = p.columns * p.rows;
    const i = Math.min(Math.floor(ms / p.intervalMs), Math.max(0, p.count - 1));
    const sheet = Math.floor(i / per);
    const cell = i % per;
    const x = (cell % p.columns) * width;
    const y = Math.floor(cell / p.columns) * height;
    return {
      left,
      width,
      height,
      style:
        `background-image: url("${p.url.replace("{index}", String(sheet))}");` +
        ` background-size: ${p.columns * width}px ${p.rows * height}px; background-position: -${x}px -${y}px`,
    };
  });

  function onBarDown(e: PointerEvent) {
    dragging = true;
    player.scrubbing = true;
    bar!.setPointerCapture(e.pointerId);
    player.position = timeAt(e.clientX);
  }

  function onBarMove(e: PointerEvent) {
    hoverTime = timeAt(e.clientX);
    if (dragging) player.position = hoverTime;
  }

  function onBarUp(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    player.scrubbing = false;
    mpv("seek", timeAt(e.clientX), "absolute");
  }

  function setVolume(e: Event) {
    const v = Number((e.target as HTMLInputElement).value);
    mpv("set_property", "volume", v);
    if (player.muted && v > 0) mpv("set_property", "mute", false);
  }

  function selectTrack(kind: "aid" | "sid", id: number | "no") {
    mpv("set_property", kind, id);
    menu = null;
    // Retenu pour ce titre, par la langue de la piste (les numéros du lecteur ne sont pas ceux du serveur).
    const type = kind === "aid" ? "audio" : "sub";
    const lang = id === "no" ? "off" : player.tracks.find((tr) => tr.type === type && tr.id === id)?.lang;
    if (lang) rememberTrack(player.ratingKey, kind === "aid" ? "audio" : "subtitle", { lang });
  }

  function selectServerTrack(kind: "audio" | "subtitle", id: number) {
    menu = null;
    if (id === (kind === "audio" ? serverAudioId : serverSubId)) return;
    rememberTrack(player.ratingKey, kind, { stream: id });
    setServerStream(kind, id)?.catch((e) => toast(errorText(e), true));
  }

  /** Sous-titres ajoutés sur le serveur : la vidéo repart au même endroit avec eux. */
  function onSubtitleAdded(stream: number) {
    menu = null;
    toast(t("subtitleSearch.added"));
    useAddedSubtitle(stream)?.catch((e) => toast(errorText(e), true));
  }

  function selectQuality(kbps: number) {
    menu = null;
    // Converti parce que l'appareil ne lisait pas le fichier : « Originale » le relit tel quel.
    if (kbps === 0 && player.autoConverted) {
      playOriginal()?.catch((e) => toast(errorText(e), true));
      return;
    }
    setQuality(kbps)?.catch((e) => toast(errorText(e), true));
  }

  /** La qualité affichée : « Convertie » quand l'appareil ne lit pas le fichier tel quel. */
  const shownQuality = (kbps: number) => (kbps === 0 && player.autoConverted ? t("player.qualityConverted") : qualityLabel(kbps));
  const qualitySelected = (kbps: number) => player.quality === kbps && !(kbps === 0 && player.autoConverted);

  // Hauteur des commandes du bas : « Passer » se pose juste au-dessus quand elles sont affichées.
  let controlsHeight = $state(0);
  /** Largeur du bouton « Passer », selon la langue et la police : le titre s'arrête avant lui. */
  let skipWidth = $state(0);

  // Repère (intro, générique) sous la tête de lecture : le bouton « Passer », qui prend le focus sur
  // téléviseur pour qu'un simple OK suffise. Le générique d'un épisode qui a une suite mène à l'écran de fin.
  const skip = $derived(activeMarker());
  let skipEl = $state<HTMLButtonElement>();

  // Vidéo figée : les commandes restent affichées, et sur téléviseur la sélection va sur « Réessayer ».
  let stalledEl = $state<HTMLDivElement>();
  $effect(() => {
    if (!player.stalled || !stalledEl) return;
    poke();
    if (device.tv) stalledEl.querySelector<HTMLButtonElement>("button")?.focus();
  });
  $effect(() => {
    if (skip && skipEl && document.documentElement.classList.contains("tv")) skipEl.focus();
  });

  function onKey(e: KeyboardEvent) {
    // « Signaler un problème » ouvert : les touches sont pour lui (une espace tapée ne relance pas la vidéo).
    if (nav.reporting) return;
    poke();
    // Écran de fin : ses boutons seulement ; Échap le ferme (fin de la lecture).
    if (player.endScreen) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
      return;
    }
    // Recherche de sous-titres ouverte : les touches vont à ses champs (une lettre tapée ne met pas en pause) ; Échap la ferme.
    if (menu === "subsearch") {
      if (e.key === "Escape") {
        e.preventDefault();
        menu = null;
      }
      return;
    }
    if (device.tv) {
      // Sélection sur la barre de progression : gauche et droite déplacent la tête de lecture, OK met en pause
      // ou relance, haut rejoint les boutons. Sur un bouton, les flèches passent de l'un à l'autre.
      if (e.target === bar) {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") scrub(e.key === "ArrowRight" ? 1 : -1, e);
        else if (e.key === "ArrowUp") document.querySelector<HTMLElement>(".overlay .tv-actions button")?.focus({ preventScroll: true });
        else if (e.key === "Enter") mpv("cycle", "pause");
        else if (e.key !== "ArrowDown") return onPlainKey(e);
        e.preventDefault();
        return;
      }
      if (e.key.startsWith("Arrow")) return;
    }
    onPlainKey(e);
  }

  function onPlainKey(e: KeyboardEvent) {
    switch (e.key) {
      case "MediaPlayPause":
        mpv("cycle", "pause");
        break;
      case "MediaTrackNext":
        if (player.nextKey) goTo(player.nextKey);
        break;
      case "MediaTrackPrevious":
        if (player.prevKey) goTo(player.prevKey);
        break;
      case " ":
      case "k":
        mpv("cycle", "pause");
        break;
      case "ArrowLeft":
        mpv("seek", -10, "relative");
        break;
      case "ArrowRight":
        mpv("seek", 10, "relative");
        break;
      case "ArrowUp":
        mpv("add", "volume", 5);
        break;
      case "ArrowDown":
        mpv("add", "volume", -5);
        break;
      case "m":
        mpv("cycle", "mute");
        break;
      case "f":
        toggleFullscreen();
        break;
      case "Escape":
        if (menu) menu = null;
        else if (fullscreen && !player.under) toggleFullscreen();
        else close();
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  let clockTimer: ReturnType<typeof setInterval> | undefined;

  onMount(async () => {
    poke();
    if (device.tv) clockTimer = setInterval(() => (now = Date.now()), 10000);
    // Le focus part du bouton lecture. Sur téléviseur, sans ce bouton, la navigation à la télécommande le pose sur
    // le premier élément du lecteur : la barre de progression.
    document.querySelector<HTMLElement>(".overlay .icon-btn.main")?.focus();
    if (device.phone) android?.setVideoMode?.(true);
    fullscreen = await appWindow.isFullscreen().catch(() => false);
  });

  onDestroy(() => {
    // Fin du film, bouton précédent de la souris, touche Stop, « Fermer » de l'écran de fin : la vidéo se ferme sans
    // passer par `close`. La fenêtre ne reste pas en plein écran, d'où plus rien ne permettrait de sortir.
    if (fullscreen) appWindow.setFullscreen(false).catch(() => {});
    if (device.phone) android?.setVideoMode?.(false);
    clearTimeout(hideTimer);
    clearTimeout(clickTimer);
    // Fermé en plein déplacement : le saut prévu n'a plus lieu, et la vidéo suivante garde la main sur sa position.
    clearTimeout(scrubTimer);
    clearInterval(clockTimer);
    player.scrubbing = false;
  });
</script>

<svelte:window onkeydown={onKey} onkeydowncapture={onKeyCapture} />

<!-- Les listes de la qualité, des sous-titres et de l'audio : sous leur pastille, ou dans le panneau de la télé. -->
{#snippet qualityMenu()}
    <div class="menu">
      <div class="menu-title">{t("player.quality")}</div>
      {#if player.autoConverted && !player.quality}
        <div class="menu-note">{t(player.networkConverted ? "player.networkConvertedHint" : "player.qualityConvertedHint")}</div>
      {/if}
      {#each QUALITIES as kbps (kbps)}
        <button class:selected={qualitySelected(kbps)} onclick={() => selectQuality(kbps)}>
          <span class="tick">{#if qualitySelected(kbps)}<Icon name="check" size={16} />{/if}</span>
          {kbps === 0 && player.autoConverted ? t("player.playOriginal") : qualityLabel(kbps)}
        </button>
      {/each}
    </div>
{/snippet}

{#snippet subMenu()}
  {#if player.transcoded}
    <div class="menu">
      <div class="menu-title">{t("player.subtitles")}</div>
      <button class:selected={serverSubId === 0} onclick={() => selectServerTrack("subtitle", 0)}>
        <span class="tick">{#if serverSubId === 0}<Icon name="check" size={16} />{/if}</span>
        {t("player.none")}
      </button>
      {#each player.serverSubs as track (track.id)}
        <button class:selected={serverSubId === track.id} onclick={() => selectServerTrack("subtitle", track.id)}>
          <span class="tick">{#if serverSubId === track.id}<Icon name="check" size={16} />{/if}</span>
          {track.label}
        </button>
      {/each}
      {#if canSearchSubs}
        <button class="search-subs" onclick={() => (menu = "subsearch")}>
          <span class="tick"><Icon name="search" size={16} /></span>
          {t("subtitleSearch.open")}
        </button>
      {/if}
    </div>
  {:else}
    <div class="menu">
      <div class="menu-title">{t("player.subtitles")}</div>
      <button class:selected={player.sid === null} onclick={() => selectTrack("sid", "no")}>
        <span class="tick">{#if player.sid === null}<Icon name="check" size={16} />{/if}</span>
        {t("player.none")}
      </button>
      {#each subTracks as track (track.id)}
        <button class:selected={player.sid === track.id} onclick={() => selectTrack("sid", track.id)}>
          <span class="tick">{#if player.sid === track.id}<Icon name="check" size={16} />{/if}</span>
          {trackLabel(track)}
        </button>
      {/each}
      {#if canSearchSubs}
        <button class="search-subs" onclick={() => (menu = "subsearch")}>
          <span class="tick"><Icon name="search" size={16} /></span>
          {t("subtitleSearch.open")}
        </button>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet audioMenu()}
  {#if player.transcoded}
    <div class="menu">
      <div class="menu-title">{t("player.audio")}</div>
      {#each player.serverAudio as track (track.id)}
        <button class:selected={serverAudioId === track.id} onclick={() => selectServerTrack("audio", track.id)}>
          <span class="tick">{#if serverAudioId === track.id}<Icon name="check" size={16} />{/if}</span>
          {track.label}
        </button>
      {/each}
    </div>
  {:else}
    <div class="menu">
      <div class="menu-title">{t("player.audio")}</div>
      {#each audioTracks as track (track.id)}
        <button class:selected={player.aid === track.id} onclick={() => selectTrack("aid", track.id)}>
          <span class="tick">{#if player.aid === track.id}<Icon name="check" size={16} />{/if}</span>
          {trackLabel(track)}
        </button>
      {/each}
    </div>
  {/if}
{/snippet}

<!-- Qualité, sous-titres et audio : en pastilles avec la piste en cours (barre complète), ou en icônes seules
     (barre minimaliste, la piste dans l'infobulle). -->
{#snippet reportButton(size: number)}
  {#if canReport}
    <button class="pill compact report" disabled={preparing} onclick={report} aria-label={t("issues.report")} title={t("issues.report")}>
      <Icon name="alert" {size} />
    </button>
  {/if}
{/snippet}

{#snippet pickers(compact: boolean)}
    <div class="menu-anchor">
      <button
        class="pill"
        class:compact
        class:on={menu === "quality"}
        onclick={() => (menu = menu === "quality" ? null : "quality")}
        aria-label={t("player.quality")}
        title={t("player.quality")}
      >
        <Icon name="sliders" size={16} />
        {#if !compact}<span>{shownQuality(player.quality)}</span>{/if}
      </button>
      {#if menu === "quality"}{@render qualityMenu()}{/if}
    </div>
    <div class="menu-anchor">
      <button
        class="pill"
        class:compact
        class:on={menu === "sub" || menu === "subsearch"}
        onclick={() => (menu = menu === "sub" ? null : "sub")}
        aria-label={t("player.subtitles")}
        title={t("player.subtitles")}
      >
        <Icon name="subtitles" size={16} />
        {#if !compact}<span>{subLabel}</span>{/if}
      </button>
      {#if menu === "sub"}{@render subMenu()}{/if}
    </div>
    <div class="menu-anchor">
      <button
        class="pill"
        class:compact
        class:on={menu === "audio"}
        onclick={() => (menu = menu === "audio" ? null : "audio")}
        aria-label={t("player.audioTracks")}
        title={t("player.audioTracks")}
      >
        <Icon name="audio" size={16} />
        {#if !compact}<span>{audioLabel}</span>{/if}
      </button>
      {#if menu === "audio"}{@render audioMenu()}{/if}
    </div>
{/snippet}

{#snippet seekBar()}
    <div
      class="bar"
      bind:this={bar}
      onpointerdown={onBarDown}
      onpointermove={onBarMove}
      onpointerup={onBarUp}
      onpointerleave={() => (hoverTime = null)}
      role="slider"
      tabindex={device.tv ? 0 : -1}
      data-nav-grid={device.tv ? "" : undefined}
      aria-label={t("player.position")}
      aria-valuemin={0}
      aria-valuemax={player.duration}
      aria-valuenow={player.position}
    >
      <div class="track">
        <div class="buffered" style:width="{buffered}%"></div>
        <div class="played" style:width="{progress}%"></div>
      </div>
      <div class="thumb" style:left="{progress}%"></div>
      {#if preview}
        <div class="preview" style:left="{preview.left}px" style:width="{preview.width}px" style:height="{preview.height}px" style={preview.style}>
          <span>{fmt(hoverTime ?? 0)}</span>
        </div>
      {:else if hoverTime !== null}
        <div class="hover-time" style:left="{hoverX}px">{fmt(hoverTime)}</div>
      {/if}
    </div>{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="overlay" class:hidden={!visible} class:slim={device.tv || playerBar.style === "minimal"} style:--controls="{controlsHeight}px" style:--skip="{skipWidth}px" class:remote={!player.embedded} class:web={player.web && !player.native} class:loading={!player.web && player.embedded && !player.videoReady} onpointermove={poke} onpointerleave={onPointerLeave}>
  <!-- Android : la vidéo est dessinée sous la page par le lecteur natif ; sinon par cet élément. -->
  {#if player.web && !player.native}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video class="web-video" bind:this={videoEl} playsinline></video>
  {/if}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="stage" onpointerdown={onStageDown} onclick={onStageClick} ondblclick={onStageDblClick}></div>

  {#if !player.embedded}
    <div class="center remote-note">
      <Icon name="fullscreen" size={40} />
      <p>{t("player.remoteNote")}<br />{t("player.remoteNote2")}</p>
    </div>
  {:else if player.buffering}
    <div class="center"><div class="spinner"></div></div>
  {:else if player.paused}
    <div class="center"><div class="big-play"><Icon name="play" size={76} filled /></div></div>
  {/if}

  <!-- Coins de l'image : fermer à gauche ; volume et plein écran à droite, en boutons ronds translucides.
       Pas sur téléviseur : la télécommande a ses touches Retour et volume, et l'image y est déjà plein écran. -->
  {#if !device.tv}
  <div class="top">
    <button class="icon-btn glass" onclick={close} aria-label={t("player.close")} title={t("player.close")}>
      <Icon name="arrowLeft" size={22} />
    </button>
    {#if playerBar.style !== "minimal"}
    <div class="corner">
      <div class="volume glass">
        <input
          type="range"
          min="0"
          max="130"
          value={player.muted ? 0 : player.volume}
          oninput={setVolume}
          aria-label={t("player.volume")}
        />
        <button class="icon-btn" onclick={() => mpv("cycle", "mute")} aria-label={t("player.mute")}>
          <Icon name={player.muted || player.volume === 0 ? "mute" : "volume"} size={20} />
        </button>
      </div>
      {#if canMini()}
        <button class="icon-btn glass" onclick={openMini} aria-label={t("mini.open")} title={t("mini.open")}><Icon name="mini" size={20} /></button>
      {/if}
      <button class="icon-btn glass" onclick={toggleFullscreen} aria-label={t("player.fullscreen")}>
        <Icon name={fullscreen ? "exitFullscreen" : "fullscreen"} size={20} />
      </button>
    </div>
    {/if}
  </div>
  {/if}

  <!-- Téléviseur : le titre à gauche ; l'heure et celle de la fin du film à droite. -->
  {#if device.tv}
    <div class="top tv-top">
      <div class="tv-title">
        <strong>{player.title}</strong>
        {#if player.subtitle}<span>{player.subtitle}</span>{/if}
      </div>
      <div class="tv-clock">
        <strong>{clock(now)}</strong>
        {#if player.duration}<span>{t("item.endsAt", { time: clock(now + (player.duration - player.position) * 1000) })}</span>{/if}
      </div>
    </div>
  {/if}

  <!-- Téléviseur : ce que les appuis sur gauche ou droite viennent de reculer ou d'avancer, du côté de la flèche. -->
  {#if nudge}
    <div class="nudge" class:back={nudge.dir < 0} role="status">
      <Icon name={nudge.dir < 0 ? "backward" : "forward"} size={30} filled />
      <span>{nudge.dir < 0 ? "−" : "+"}{fmt(nudge.total)}</span>
    </div>
  {/if}

  <!-- Téléviseur : les sous-titres et les réglages s'ouvrent en panneau sur le côté droit. -->
  {#if device.tv && menu && menu !== "subsearch"}
    <div class="side" role="dialog" aria-label={menu === "sub" ? t("player.subtitles") : menu === "audio" ? t("player.audio") : menu === "quality" ? t("player.quality") : t("sidebar.settings")} bind:this={side}>
      {#if menu === "settings"}
        <div class="menu">
          <div class="menu-title">{t("sidebar.settings")}</div>
          <button data-panel="quality" onclick={() => (menu = "quality")}>
            {t("player.quality")}<span class="value">{shownQuality(player.quality)}</span>
          </button>
          <button data-panel="sub" onclick={() => (menu = "sub")}>
            {t("player.subtitles")}<span class="value">{subLabel}</span>
          </button>
          <button data-panel="audio" onclick={() => (menu = "audio")}>
            {t("player.audio")}<span class="value">{audioName}</span>
          </button>
        </div>
      {:else if menu === "quality"}{@render qualityMenu()}
      {:else if menu === "sub"}{@render subMenu()}
      {:else}{@render audioMenu()}
      {/if}
    </div>
  {/if}

  <!-- Vidéo figée (Android) : prévenir au lieu de rester bloqué sans rien dire, avec de quoi repartir. -->
  {#if player.stalled && !player.endScreen}
    <div class="stalled" role="dialog" aria-label={t("player.stalled", { time: fmt(player.stalled.at) })} bind:this={stalledEl}>
      <strong>{t("player.stalled", { time: fmt(player.stalled.at) })}</strong>
      <p>{t("player.stalledHint")}</p>
      <div class="stalled-actions">
        <button class="btn primary" onclick={() => unstall("retry")}><Icon name="restart" size={18} /> {t("player.stalledRetry")}</button>
        <button class="btn" onclick={() => mpv("seek", 10, "relative")}><Icon name="forward10" size={18} /> {t("player.stalledSkip")}</button>
        {#if player.stalled.passthrough}
          <button class="btn" onclick={() => unstall("decodeAudio")}><Icon name="audio" size={18} /> {t("player.stalledDecode")}</button>
        {/if}
        <!-- Le fichier d'origine : le serveur peut le convertir (pas pour un téléchargement, ni déjà converti). -->
        {#if !player.transcoded && !player.offline}
          <button class="btn" onclick={() => unstall("transcode")}><Icon name="server" size={18} /> {t("player.stalledTranscode")}</button>
        {/if}
      </div>
    </div>
  {/if}

  {#if menu === "subsearch" && player.subSearch}
    <SubtitleSearch
      ratingKey={player.ratingKey}
      mediaIndex={player.mediaIndex}
      query={player.subSearch.query}
      onclose={() => nav.closePlayerMenu?.()}
      onadded={onSubtitleAdded}
    />
  {/if}

  <!-- Repère en cours (intro, générique) : un bouton pour le passer, comme dans Plex et Netflix. -->
  {#if skip && !player.endScreen}
    <button class="btn skip" bind:this={skipEl} bind:offsetWidth={skipWidth} onclick={() => (skip.kind === "credits" && hasEndScreen() ? openEndScreen() : mpv("seek", skip.endMs / 1000, "absolute"))}>
      {skip.kind === "credits" ? t("player.skipCredits") : t("player.skipIntro")}
      <Icon name="skipNext" size={18} filled />
    </button>
  {/if}

  {#if device.tv}
  <!-- Téléviseur : la sélection vit sur la barre de progression (gauche et droite reculent et avancent, OK met en
       pause ou relance), et deux boutons au-dessus à droite — sous-titres, réglages — plus l'épisode suivant d'une série. -->
  <div class="bottom minimal" bind:clientHeight={controlsHeight}>
    <div class="mini tv-bar">
      <div class="mini-row">
        <span class="time">{fmt(player.position)}</span>
        <div class="mini-bar">{@render seekBar()}</div>
        <span class="time end">−{fmt(player.duration - player.position)}</span>
      </div>
      <div class="tv-actions">
        <button class="pill compact" class:on={!fromSettings && (menu === "sub" || menu === "subsearch")} onclick={openSubtitles} aria-label={t("player.subtitles")}>
          <Icon name="subtitles" size={22} />
        </button>
        <button class="pill compact" class:on={fromSettings && !!menu} onclick={openSettings} aria-label={t("sidebar.settings")}>
          <Icon name="settings" size={22} />
        </button>
        {#if player.nextKey}
          <button class="pill compact" onclick={() => goTo(player.nextKey)} aria-label={t("player.nextEpisode")}>
            <Icon name="skipNext" size={20} filled />
          </button>
        {/if}
        <!-- En dernier : la flèche haut mène d'abord aux sous-titres. -->
        {@render reportButton(22)}
      </div>
    </div>
  </div>
  {:else if playerBar.style === "minimal"}
  <!-- Barre minimaliste (Réglages → Interface) : sans cadre, sur un dégradé, le titre en petit puis une seule
       rangée — lecture, ±10 s, épisode suivant, arrêt, progression, temps restant, pistes, volume et plein écran. -->
  <div class="bottom minimal" bind:clientHeight={controlsHeight}>
    <div class="mini">
      <div class="mini-title">{player.title}{#if player.subtitle}<span>{" · "}{player.subtitle}</span>{/if}</div>
      <div class="mini-row">
        <button class="icon-btn main" class:paused={player.paused} onclick={() => mpv("cycle", "pause")} aria-label={player.paused ? t("player.play") : t("player.pause")}>
          <Icon name={player.paused ? "play" : "pause"} size={24} filled />
        </button>
        <button class="icon-btn" onclick={() => mpv("seek", -10, "relative")} aria-label={t("player.back10")} title={t("player.back10")}>
          <Icon name="replay10" size={22} />
        </button>
        <button class="icon-btn" onclick={() => mpv("seek", 10, "relative")} aria-label={t("player.forward10")} title={t("player.forward10")}>
          <Icon name="forward10" size={22} />
        </button>
        {#if player.nextKey}
          <button class="icon-btn" onclick={() => goTo(player.nextKey)} aria-label={t("player.nextEpisode")} title={t("player.nextEpisode")}>
            <Icon name="skipNext" size={20} filled />
          </button>
        {/if}
        <!-- Arrêter : la lecture s'arrête et le lecteur se ferme (la reprise reste enregistrée). -->
        <button class="icon-btn" onclick={close} aria-label={t("common.c1.stop")} title={t("common.c1.stop")}>
          <Icon name="stop" size={22} filled />
        </button>
        <div class="mini-bar">{@render seekBar()}</div>
        <span class="time end">−{fmt(player.duration - player.position)}</span>
        <div class="pills">{@render reportButton(18)}{@render pickers(true)}</div>
        <!-- Téléphone : ses touches font le volume, et la vidéo est déjà plein écran. -->
        {#if device.phone}
          <!-- rien de plus -->
        {:else if !device.tv}
          <div class="volume">
            <input type="range" min="0" max="130" value={player.muted ? 0 : player.volume} oninput={setVolume} aria-label={t("player.volume")} />
            <button class="icon-btn" onclick={() => mpv("cycle", "mute")} aria-label={t("player.mute")}>
              <Icon name={player.muted || player.volume === 0 ? "mute" : "volume"} size={20} />
            </button>
          </div>
          {#if canMini()}
            <button class="icon-btn" onclick={openMini} aria-label={t("mini.open")} title={t("mini.open")}><Icon name="mini" size={20} /></button>
          {/if}
          <button class="icon-btn" onclick={toggleFullscreen} aria-label={t("player.fullscreen")} title={t("player.fullscreen")}>
            <Icon name={fullscreen ? "exitFullscreen" : "fullscreen"} size={20} />
          </button>
        {/if}
      </div>
    </div>
  </div>
  {:else}
  <!-- Capsule flottante, façon Apple TV : titre et pistes, progression, puis commandes de lecture. -->
  <div class="bottom" bind:clientHeight={controlsHeight}>
    <div class="capsule">
      <div class="head">
        <div class="titles">
          {#if player.subtitle}<div class="subtitle">{player.subtitle}</div>{/if}
          <div class="title">{player.title}</div>
        </div>
        <!-- Qualité, sous-titres et audio. Une vidéo convertie par le serveur change de piste ou de qualité
             en relançant la conversion au même endroit. -->
        <div class="pills">
            {@render reportButton(16)}{@render pickers(false)}
          </div>
      </div>

      {@render seekBar()}

      <div class="controls">
        <span class="time">{fmt(player.position)}</span>
        <div class="transport">
          <!-- Contrepoids du bouton stop, pour garder lecture/pause au centre. -->
          <span class="spacer" aria-hidden="true"></span>
          {#if player.prevKey || player.nextKey}
            <button class="icon-btn" disabled={!player.prevKey} onclick={() => goTo(player.prevKey)} aria-label={t("player.prevEpisode")} title={t("player.prevEpisode")}>
              <Icon name="skipPrev" size={20} filled />
            </button>
          {/if}
          <button class="icon-btn" onclick={() => mpv("seek", -10, "relative")} aria-label={t("player.back10")} title={t("player.back10")}>
            <Icon name="replay10" size={24} />
          </button>
          <button class="icon-btn main" class:paused={player.paused} onclick={() => mpv("cycle", "pause")} aria-label={player.paused ? t("player.play") : t("player.pause")}>
            <Icon name={player.paused ? "play" : "pause"} size={26} filled />
          </button>
          <button class="icon-btn" onclick={() => mpv("seek", 10, "relative")} aria-label={t("player.forward10")} title={t("player.forward10")}>
            <Icon name="forward10" size={24} />
          </button>
          {#if player.prevKey || player.nextKey}
            <button class="icon-btn" disabled={!player.nextKey} onclick={() => goTo(player.nextKey)} aria-label={t("player.nextEpisode")} title={t("player.nextEpisode")}>
              <Icon name="skipNext" size={20} filled />
            </button>
          {/if}
          <!-- Arrêter : la lecture s'arrête et le lecteur se ferme (la reprise reste enregistrée). -->
          <button class="icon-btn" onclick={close} aria-label={t("common.c1.stop")} title={t("common.c1.stop")}>
            <Icon name="stop" size={28} filled />
          </button>
        </div>
        <!-- Temps restant, comme sur Apple TV. -->
        <span class="time end">−{fmt(player.duration - player.position)}</span>
      </div>
    </div>
  </div>
  {/if}
  {#if player.endScreen && player.upNext}<EndScreen />{/if}
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 40;
    color: #fff;
    user-select: none;
  }

  /* Ordinateur, avant la première image de mpv : fond noir, la roue de chargement au milieu. */
  .overlay.loading {
    background: #000;
  }

  /* Fenêtre mpv séparée : fond opaque, la page sert de télécommande. */
  .overlay.remote {
    background:
      radial-gradient(60% 60% at 50% 40%, color-mix(in srgb, var(--accent) 10%, transparent), transparent 70%),
      var(--bg);
  }

  .remote-note {
    display: grid;
    gap: 12px;
    justify-items: center;
    align-content: center;
    color: var(--text-dim);
    text-align: center;
    font-size: 15px;
  }

  .remote-note p {
    margin: 0;
  }

  /* Lecteur du système : la vidéo est dans la page, sur fond noir. */
  .overlay.web {
    background: #000;
  }

  .web-video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #000;
  }

  .overlay.hidden {
    cursor: none;
  }

  .stage {
    position: absolute;
    inset: 0;
  }

  .top,
  .bottom {
    position: absolute;
    left: 0;
    right: 0;
    transition: opacity 0.25s ease, transform 0.25s ease;
  }

  .stalled {
    position: absolute;
    top: 50%;
    left: 50%;
    z-index: 2;
    display: grid;
    gap: 10px;
    width: min(560px, calc(100% - 48px));
    padding: 22px 24px;
    border: 1px solid #ffffff33;
    border-radius: 18px;
    background: #000000cc;
    backdrop-filter: blur(10px);
    text-align: center;
    transform: translate(-50%, -50%);
  }

  .stalled strong {
    font-size: 19px;
  }

  .stalled p {
    margin: 0;
    color: #ffffffbb;
  }

  .stalled-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 6px;
  }

  .skip {
    position: absolute;
    right: var(--corner);
    bottom: var(--above);
    transition: bottom 0.25s ease;
    height: 46px;
    padding: 0 20px;
    border-color: #ffffff55;
    background: #000000aa;
    font-size: 15px;
    font-weight: 600;
    backdrop-filter: blur(8px);
  }

  /* « Passer » : toujours dans le coin en bas à droite. Quand les commandes sont affichées, il monte juste ce qu'il
     faut pour ne pas les couvrir, sans jamais bouger de côté. */
  .overlay {
    --corner: 28px;
    --above: calc(var(--controls) + 12px);
  }

  /* Barre minimaliste : ses 70 premiers pixels ne sont qu'un dégradé, et le titre, à gauche, laisse la place. */
  .overlay.slim {
    --above: calc(var(--controls) - 86px);
  }

  .slim .skip {
    z-index: 1;
  }

  .overlay:has(> .skip) .mini-title {
    max-width: calc(100% - var(--skip) - 22px);
  }

  .slim .menu {
    z-index: 2;
  }

  /* Téléviseur : aligné sur la barre, au-dessus de ses boutons. */
  :global(html.tv) .overlay {
    --corner: 48px;
    --above: calc(var(--controls) - 58px);
  }

  /* Écran large : la capsule (1100 px, centrée) laisse le coin libre, le bouton n'a pas à bouger. */
  @media (min-width: 1600px) {
    .overlay:not(.slim) {
      --above: var(--corner);
    }

    /* Devant la zone vide à côté de la capsule, qui prenait le clic. */
    .skip {
      z-index: 1;
    }
  }

  .overlay.hidden {
    --above: var(--corner);
  }

  .skip:hover,
  :global(html.tv) .skip:focus {
    background: var(--accent);
    color: var(--accent-text);
  }

  .hidden .top,
  .hidden .bottom {
    opacity: 0;
    pointer-events: none;
  }

  .hidden .bottom {
    transform: translateY(12px);
  }

  .top {
    top: 0;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: calc(20px + var(--bar)) 28px 20px;
  }

  .corner {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  /* Boutons ronds translucides des coins de l'image. */
  .glass,
  .icon-btn.glass {
    background: #1c1f24b3;
    border: 1px solid #ffffff1f;
    backdrop-filter: blur(16px);
  }

  .icon-btn.glass:hover {
    background: #2a2e35d9;
  }

  .bottom {
    bottom: 0;
    padding: 0 28px 22px;
  }

  /* La capsule : une carte translucide qui flotte au-dessus du bas de l'image. */
  .capsule {
    max-width: 1100px;
    margin: 0 auto;
    padding: 16px 22px 12px;
    border-radius: 22px;
    background: #1c1f24d9;
    border: 1px solid #ffffff1f;
    backdrop-filter: blur(24px) saturate(1.4);
    box-shadow: 0 20px 50px #0009;
  }

  .head {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 16px;
    margin-bottom: 8px;
  }

  .titles {
    min-width: 0;
  }

  .title {
    font-size: 19px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .subtitle {
    color: #fff9;
    font-size: 13px;
  }

  .pills {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }

  /* Piste audio et sous-titres en cours, lisibles sans ouvrir de menu. */
  .pill {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: 200px;
    height: 32px;
    padding: 0 12px;
    border: none;
    border-radius: 999px;
    background: #ffffff1f;
    color: #fffe;
    font-size: 13px;
    transition: background 0.15s;
  }

  .pill span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pill:hover,
  .pill.on {
    background: #ffffff38;
  }

  .bar {
    position: relative;
    height: 22px;
    display: flex;
    align-items: center;
    cursor: pointer;
    touch-action: none;
  }

  .track {
    position: relative;
    width: 100%;
    height: 5px;
    border-radius: 3px;
    background: #ffffff2e;
    overflow: hidden;
    transition: height 0.15s;
  }

  .bar:hover .track {
    height: 8px;
  }

  .buffered,
  .played {
    position: absolute;
    inset: 0 auto 0 0;
  }

  .buffered {
    background: #ffffff33;
  }

  .played {
    background: #fff;
  }

  .thumb {
    position: absolute;
    width: 14px;
    height: 14px;
    margin-left: -7px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 2px 8px #0008;
    transform: scale(0);
    transition: transform 0.15s;
  }

  .bar:hover .thumb {
    transform: scale(1);
  }

  .hover-time {
    position: absolute;
    bottom: 24px;
    transform: translateX(-50%);
    background: #000c;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }

  /* Miniature d'aperçu, l'heure posée en bas, comme dans Plex. */
  .preview {
    position: absolute;
    bottom: 24px;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    overflow: hidden;
    border: 2px solid #fff;
    border-radius: 10px;
    background-color: #000;
    background-repeat: no-repeat;
    box-shadow: 0 10px 30px #000a;
    transform: translateX(-50%);
    pointer-events: none;
  }

  .preview span {
    margin-bottom: 6px;
    padding: 2px 8px;
    border-radius: 999px;
    background: #000c;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .controls {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    margin-top: 2px;
  }

  .transport {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .spacer {
    width: 42px;
  }

  .time {
    color: #fffb;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  .time.end {
    text-align: right;
  }

  .icon-btn {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    border: none;
    border-radius: 50%;
    background: none;
    color: #fff;
    transition: background 0.15s, color 0.15s;
  }

  .icon-btn:hover {
    background: #ffffff1f;
  }

  .icon-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .icon-btn:disabled:hover {
    background: none;
  }

  /* Bouton lecture principal : plus grand, sans pastille. */
  /* Le focus donné au bouton à l'ouverture (pour la télécommande) n'a pas à l'entourer à la souris. */
  :global(html:not(.tv)) .icon-btn.main:focus {
    outline: none;
  }

  /* Volume : le curseur se déplie vers la gauche au survol. */
  .volume {
    display: flex;
    align-items: center;
    border-radius: 999px;
  }

  .volume input {
    width: 0;
    margin: 0;
    padding: 0;
    border: none;
    opacity: 0;
    transition: width 0.2s, opacity 0.2s, margin 0.2s;
    accent-color: #fff;
  }

  .volume:hover input,
  .volume input:focus {
    width: 100px;
    margin-left: 14px;
    opacity: 1;
  }

  .menu-anchor {
    position: relative;
  }

  /* ---------- Barre minimaliste ---------- */

  .bottom.minimal {
    padding: 0;
  }

  .mini {
    padding: 70px 28px 16px;
    background: linear-gradient(#0000, #000000b8 55%, #000000e0);
  }

  .mini-title {
    margin: 0 0 4px 10px;
    overflow: hidden;
    color: #fff;
    font-size: 14px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mini-title span {
    color: #fffb;
    font-weight: 500;
  }

  .mini-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .mini-bar {
    flex: 1;
    min-width: 80px;
    margin: 0 10px;
  }

  .mini-row .time {
    min-width: 56px;
  }

  .mini-row .pills {
    gap: 2px;
    margin-left: 6px;
  }

  /* Téléphone en portrait : la progression passe sur sa propre ligne, au-dessus des boutons. */
  :global(html.phone) .mini-row {
    flex-wrap: wrap;
  }

  :global(html.phone) .mini-bar {
    order: -1;
    flex-basis: 100%;
    margin: 0 4px 2px;
  }

  :global(html.phone) .mini-row .time {
    margin-left: auto;
  }

  /* Pistes en icônes seules : rondes comme les autres boutons de la rangée. */
  .pill.compact {
    justify-content: center;
    width: 40px;
    height: 40px;
    padding: 0;
    background: none;
  }

  .pill.compact:hover,
  .pill.compact.on {
    background: #ffffff1f;
  }

  /* ---------- Téléviseur ---------- */

  .tv-top {
    align-items: flex-start;
    padding: 36px 48px 70px;
    background: linear-gradient(#000000b8, #0000);
    pointer-events: none;
  }

  .tv-title,
  .tv-clock {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    color: #fffc;
    font-size: 16px;
  }

  .tv-title strong,
  .tv-clock strong {
    overflow: hidden;
    color: #fff;
    font-size: 22px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tv-clock {
    flex-shrink: 0;
    align-items: flex-end;
    font-variant-numeric: tabular-nums;
  }

  /* Les boutons au-dessus de la barre, à droite : la barre vient d'abord dans la page (c'est d'elle que part la
     sélection), ils sont remontés à l'affichage. */
  .tv-bar {
    display: flex;
    flex-direction: column-reverse;
    gap: 10px;
    padding: 70px 48px 36px;
  }

  .tv-actions {
    display: flex;
    justify-content: flex-end;
    gap: 14px;
  }

  .tv-actions .pill {
    width: 52px;
    height: 52px;
    background: #ffffff24;
  }

  .tv-actions .pill:focus {
    background: var(--accent);
    color: var(--accent-text);
  }

  .tv-bar .time {
    font-size: 16px;
    color: #fff;
  }

  /* La barre sélectionnée : pas de cadre autour, la tête de lecture grossit et prend la couleur d'accent. */
  .tv-bar .bar:focus {
    outline: none;
  }

  .tv-bar .track {
    height: 6px;
  }

  .tv-bar .thumb {
    transform: scale(1);
  }

  .tv-bar .bar:focus .track {
    height: 8px;
  }

  .tv-bar .bar:focus .played {
    background: var(--accent);
  }

  .tv-bar .bar:focus .thumb {
    transform: scale(1.5);
    box-shadow: 0 0 0 3px var(--accent), 0 2px 8px #0008;
  }

  .nudge {
    position: absolute;
    top: 50%;
    right: 12%;
    display: flex;
    align-items: center;
    gap: 10px;
    translate: 0 -50%;
    font-size: 30px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    filter: drop-shadow(0 2px 12px #000a);
    pointer-events: none;
  }

  .nudge.back {
    right: auto;
    left: 12%;
  }

  .side {
    position: absolute;
    top: 28px;
    right: 28px;
    bottom: 28px;
    z-index: 2;
    width: 460px;
    overflow-y: auto;
    padding: 18px;
    border-radius: 18px;
    background: #101215f2;
    border: 1px solid #ffffff1a;
    box-shadow: 0 16px 40px #000a;
  }

  .side .menu {
    position: static;
    min-width: 0;
    max-height: none;
    overflow: visible;
    padding: 0;
    border: none;
    border-radius: 0;
    background: none;
    backdrop-filter: none;
    box-shadow: none;
  }

  .side .menu-title {
    padding-bottom: 14px;
    font-size: 15px;
  }

  .side .menu button {
    padding: 14px 16px;
    border-radius: 999px;
    font-size: 18px;
  }

  .side .menu button:focus {
    outline: none;
    background: #fff;
    color: #111;
  }

  .side .value {
    margin-left: auto;
    overflow: hidden;
    opacity: 0.7;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .menu {
    position: absolute;
    right: 0;
    bottom: 44px;
    min-width: 280px;
    max-height: 50vh;
    overflow-y: auto;
    padding: 8px;
    border-radius: 20px;
    background: #16181ce8;
    backdrop-filter: blur(16px);
    border: 1px solid #ffffff1a;
    box-shadow: 0 16px 40px #000a;
  }
  /* Sous le titre : pourquoi la vidéo est convertie. */
  .menu-note {
    max-width: 260px;
    padding: 0 10px 8px;
    font-size: 13px;
    line-height: 1.35;
    color: #fffa;
  }

  .menu-title {
    padding: 6px 10px 8px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #fff9;
  }

  .menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 9px 10px;
    border: none;
    border-radius: 999px;
    background: none;
    text-align: left;
    color: #fffd;
  }

  .menu button:hover {
    background: #ffffff14;
  }

  /* « Rechercher des sous-titres », à part des pistes : le trait est dessiné au-dessus du bouton, qui garde les
     coins arrondis des autres (et le cadre de la sélection, sur téléviseur, la même forme partout). */
  .menu button.search-subs {
    position: relative;
    margin-top: 9px;
  }

  .menu button.search-subs::before {
    content: "";
    position: absolute;
    top: -5px;
    right: 0;
    left: 0;
    height: 1px;
    background: #ffffff14;
    pointer-events: none;
  }

  .menu button.selected {
    color: var(--accent);
  }

  .tick {
    display: inline-grid;
    width: 16px;
  }

  .center {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
  }

  /* Triangle seul, façon Netflix : une ombre douce suffit à le détacher de l'image. */
  .big-play {
    display: grid;
    /* L'icône place déjà le triangle un peu à droite ; on n'en garde que la moitié, pour l'œil. */
    translate: -2px 0;
    filter: drop-shadow(0 2px 12px #000a);
  }

  .spinner {
    width: 56px;
    height: 56px;
    border: 4px solid #ffffff33;
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Téléphone : capsule plus serrée, pistes sous le titre. */
  @media (max-width: 640px) {
    .top {
      padding: 12px 14px;
    }

    .bottom {
      padding: 0 10px 10px;
    }

    .overlay {
      --corner: 12px;
    }


    .capsule {
      padding: 12px 14px 8px;
      border-radius: 18px;
    }

    .head {
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
    }

    .pill {
      max-width: 150px;
    }

  }
</style>
