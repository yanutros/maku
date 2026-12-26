<!-- Réglages → Interface : couleur, langue, barre du lecteur, menu, notes des sites, accueil, bibliothèques (TV). -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import TrackSelect from "../../components/TrackSelect.svelte";
  import RatingLogo from "../../components/RatingLogo.svelte";
  import HomeEditor from "../../components/HomeEditor.svelte";
  import PhoneBarEditor from "../../components/PhoneBarEditor.svelte";
  import { resetHome } from "../../lib/homeRows.svelte";
  import ActionButton from "./ActionButton.svelte";
  import Fold from "./Fold.svelte";
  import Icon from "../../components/Icon.svelte";
  import { ratingPrefs, setRatingSite, type RatingSite } from "../../lib/ratings.svelte";
  import { libraryColumns, setLibraryColumns } from "../../lib/libraryColumns.svelte";
  import { NAV_BARS, navBar, setNavBar, type NavBar } from "../../lib/navBar.svelte";
  import { playerBar, setPlayerBar, type PlayerBar } from "../../lib/playerBar.svelte";
  import { qualityPrefs, seesQuality, setQualityEverywhere } from "../../lib/quality.svelte";
  import { api, type Section, type Session } from "../../lib/api";
  import { nav, toast } from "../../lib/nav.svelte";
  import { knownBookSections } from "../../lib/books.svelte";
  import { ordered, saveSidebar, sidebar } from "../../lib/sidebar.svelte";
  import { device } from "../../lib/device";
  import { applyBackground, BACKGROUND_COLORS, BACKGROUNDS, chooseTheme, savedBackground, THEME_COLORS, themeOf, THEMES, type Background, type Theme } from "../../lib/theme";
  import { LANGUAGES, savedLanguage, setLanguage, t } from "../../lib/i18n";

  let { session }: { session: Session } = $props();

  function resetSidebar() {
    sidebar.order = [];
    sidebar.hidden = [];
    // Sur téléviseur, le menu reste replié hors sélection.
    sidebar.collapsed = device.tv;
    saveSidebar();
    toast(t("settings.interface.menuReset"));
  }

  // Tout sauf l'ordinateur, qui range ses bibliothèques dans son menu : leur ordre et leur visibilité, par des boutons.
  const listed = device.tv || device.phone || device.mobile;
  let sections = $state<Section[]>([]);
  // Celles de Kavita aussi, à la suite du serveur vidéo comme dans le menu (aucune au téléviseur).
  const libraries = $derived(ordered([...sections, ...knownBookSections()]));

  async function moveLibrary(key: string, delta: number) {
    const keys = libraries.map((s) => s.key);
    const i = keys.indexOf(key);
    keys.splice(i, 1);
    keys.splice(i + delta, 0, key);
    sidebar.order = keys;
    saveSidebar();
    // La ligne a bougé : la sélection la suit (ou passe à l'autre flèche en bout de liste).
    await tick();
    const own = document.querySelector<HTMLButtonElement>(`[data-lib="${key}"][data-dir="${delta}"]`);
    const other = document.querySelector<HTMLButtonElement>(`[data-lib="${key}"][data-dir="${-delta}"]`);
    (own && !own.disabled ? own : other)?.focus();
  }

  function toggleLibrary(key: string) {
    sidebar.hidden = sidebar.hidden.includes(key) ? sidebar.hidden.filter((k) => k !== key) : [...sidebar.hidden, key];
    saveSidebar();
  }

  // La couleur du serveur en cours ; choisie ici, elle ne change rien chez les autres.
  const server = $derived(session.serverId ?? "");
  let theme = $derived<Theme>(themeOf(server, session.mainServerId));
  const THEME_LABELS: Record<Theme, string> = {
    jaune: t("settings.interface.themes.jaune"),
    rouge: t("settings.interface.themes.rouge"),
    vert: t("settings.interface.themes.vert"),
    violet: t("settings.interface.themes.violet"),
    azur: t("settings.interface.themes.azur"),
    corail: t("settings.interface.themes.corail"),
    lagon: t("settings.interface.themes.lagon"),
  };

  // Langue choisie (« auto » : celle du système) ; en changer recharge l'interface.
  const language = savedLanguage();

  function pickTheme(th: Theme) {
    theme = th;
    chooseTheme(server, th);
  }

  let background = $state<Background>(savedBackground());
  function chooseBackground(b: Background) {
    background = b;
    applyBackground(b, true);
  }

  onMount(() => {
    if (listed) api.sections().then((s) => (sections = s), () => {});
  });
</script>

<Fold id="look" icon="sliders" title={t("settings.interface.look")} bare>
<section class="card list">
  <div class="line">
    <div class="line-text">
      <strong>{t("settings.interface.color")}</strong>
    </div>
    <div class="themes" role="radiogroup" aria-label={t("settings.interface.color")}>
      {#each THEMES as th (th)}
        <button
          class="theme"
          class:on={theme === th}
          role="radio"
          aria-checked={theme === th}
          aria-label={THEME_LABELS[th]}
          title={THEME_LABELS[th]}
          style:--swatch={THEME_COLORS[th]}
          onclick={() => pickTheme(th)}
        >
          <span class="swatch">{#if theme === th}<Icon name="check" size={18} />{/if}</span>
        </button>
      {/each}
    </div>
  </div>
  <!-- Fond de l'interface : des teintes sombres, la nuit de Maku par défaut. -->
  <div class="line">
    <div class="line-text"><strong>{t("settings.interface.background")}</strong></div>
    <div class="themes" role="radiogroup" aria-label={t("settings.interface.background")}>
      {#each BACKGROUNDS as b (b)}
        <button
          class="theme bg"
          class:on={background === b}
          role="radio"
          aria-checked={background === b}
          aria-label={t(`settings.interface.backgrounds.${b}`)}
          title={t(`settings.interface.backgrounds.${b}`)}
          style:--swatch={BACKGROUND_COLORS[b]}
          onclick={() => chooseBackground(b)}
        >
          <span class="swatch">{#if background === b}<Icon name="check" size={18} />{/if}</span>
        </button>
      {/each}
    </div>
  </div>
  <div class="line">
    <div class="line-text"><strong>{t("settings.interface.language")}</strong></div>
    <div class="field-slot">
      <TrackSelect
        value={language}
        options={[{ value: "auto", label: t("settings.interface.languageAuto") }, ...LANGUAGES.map((l) => ({ value: l.id, label: l.label }))]}
        label={t("settings.interface.language")}
        onchange={(id) => id !== language && setLanguage(id as Parameters<typeof setLanguage>[0])}
      />
    </div>
  </div>
  <!-- Barre du lecteur vidéo : la capsule complète, ou la rangée minimaliste. Le téléviseur a la sienne, faite pour
       la télécommande. -->
  {#if !device.tv}
  <div class="line">
    <div class="line-text">
      <strong>{t("settings.interface.playerBar")}</strong>
    </div>
    <div class="field-slot">
      <TrackSelect
        value={playerBar.style}
        options={[
          { value: "full", label: t("settings.interface.playerBarFull") },
          { value: "minimal", label: t("settings.interface.playerBarMinimal") },
        ]}
        label={t("settings.interface.playerBar")}
        onchange={(v) => setPlayerBar(v as PlayerBar)}
      />
    </div>
  </div>
  {/if}
  <!-- Barre de musique : au téléphone, le même choix vaut pour la navigation (plus bas) ; la télé a la sienne. -->
  {#if !device.tv && !device.phone}
    <div class="line">
      <div class="line-text"><strong>{t("settings.interface.musicBar")}</strong></div>
      <div class="field-slot">
        <TrackSelect
          value={navBar.style}
          options={NAV_BARS.map((b) => ({ value: b, label: t(`settings.interface.navBars.${b}`) }))}
          label={t("settings.interface.musicBar")}
          onchange={(v) => setNavBar(v as NavBar)}
        />
      </div>
    </div>
  {/if}
  <!-- Administrateur : la note de qualité audio sur chaque titre, au lieu de ses seules informations. -->
  {#if seesQuality()}
    <label class="line">
      <div class="line-text"><strong>{t("settings.interface.audioQuality")}</strong></div>
      <input type="checkbox" class="switch" checked={qualityPrefs.everywhere} onchange={(e) => setQualityEverywhere(e.currentTarget.checked)} />
    </label>
  {/if}
  <!-- Barre de navigation et onglet « Bibliothèques », propres au téléphone. -->
  {#if device.phone}
    <div class="line">
      <div class="line-text"><strong>{t("settings.interface.navBar")}</strong></div>
      <div class="field-slot">
        <TrackSelect
          value={navBar.style}
          options={NAV_BARS.map((b) => ({ value: b, label: t(`settings.interface.navBars.${b}`) }))}
          label={t("settings.interface.navBar")}
          onchange={(v) => setNavBar(v as NavBar)}
        />
      </div>
    </div>
    <div class="line">
      <div class="line-text"><strong>{t("settings.interface.libraryColumns")}</strong></div>
      <div class="field-slot">
        <TrackSelect
          value={String(libraryColumns.count)}
          options={[
            { value: "2", label: t("settings.interface.twoColumns") },
            { value: "1", label: t("settings.interface.oneColumn") },
          ]}
          label={t("settings.interface.libraryColumns")}
          onchange={(v) => setLibraryColumns(v === "1" ? 1 : 2)}
        />
      </div>
    </div>
  {/if}
  {#if device.tv}
    <label class="line">
      <div class="line-text">
        <strong>{t("settings.interface.simpleBar")}</strong>
        <span class="muted small">{t("settings.interface.simpleBarHint")}</span>
      </div>
      <input type="checkbox" class="switch" bind:checked={sidebar.simple} onchange={saveSidebar} />
    </label>
  {:else if !device.phone}
    <!-- Le téléphone n'a pas de menu latéral : rien à replier ni à réinitialiser. -->
    <label class="line">
      <div class="line-text">
        <strong>{t("settings.interface.collapsed")}</strong>
      </div>
      <input type="checkbox" class="switch" bind:checked={sidebar.collapsed} onchange={saveSidebar} />
    </label>
    {#if !listed}
      <div class="line">
        <div class="line-text">
          <strong>{t("settings.interface.resetMenu")}</strong>
        </div>
        <button class="btn" aria-label={t("settings.interface.resetMenu")} onclick={resetSidebar}>{t("settings.interface.reset")}</button>
      </div>
    {/if}
  {/if}
</section>
</Fold>

<!-- Téléphone : les boutons de la barre de navigation. -->
{#if device.phone}<PhoneBarEditor sections={[...sections, ...knownBookSections()]} />{/if}

<!-- Notes des sites sur les fiches des films et des séries : celles que le serveur connaît, et Allociné. -->
<Fold id="ratings" icon="star" title={t("settings.ratings.title")}>
<section class="card list">
  {#each (nav.unified ? ["imdb", "rtCritic", "rtAudience", "tmdb", "community", "allocinePress", "allocineUsers"] : nav.serverKind === "plex" ? ["imdb", "rtCritic", "rtAudience", "tmdb", "allocinePress", "allocineUsers"] : ["community", "rtCritic", "allocinePress", "allocineUsers"]) as RatingSite[] as site (site)}
    <label class="line">
      <span class="rating-logo"><RatingLogo source={site} /></span>
      <span class="line-text">
        <strong>{t(`settings.ratings.${site}`)}</strong>
      </span>
      <input type="checkbox" class="switch" checked={ratingPrefs[site]} onchange={(e) => setRatingSite(site, e.currentTarget.checked)} />
    </label>
  {/each}
</section>
</Fold>

<Fold id="home" icon="home" title={t("settings.interface.home")}>
{#snippet action()}{#if device.phone}<ActionButton icon="restart" label={t("settings.interface.resetHome")} confirm onclick={resetHome} />{/if}{/snippet}
<section class="card">
  <p class="muted">{t("settings.interface.homeHint")}</p>
  <HomeEditor reset={!device.phone} />
</section>
</Fold>

<!-- Téléviseur, tablette et téléphone : pas de menu à réordonner à la souris ; l'ordre et la visibilité se règlent ici. -->
{#if listed}
  <Fold id="libraries" icon="library" title={t("settings.interface.libraries")}>
  {#snippet action()}{#if device.phone}<ActionButton icon="restart" label={t("settings.interface.resetMenu")} confirm onclick={resetSidebar} />{/if}{/snippet}
  <section class="card">
    <div class="libs">
      {#each libraries as s, i (s.key)}
        {@const off = sidebar.hidden.includes(s.key)}
        <div class="lib" class:off>
          <Icon name={s.kind === "movie" ? "film" : s.kind === "artist" ? "music" : s.kind === "book" ? "book" : "tv"} />
          <span class="lib-name">{s.title}</span>
          <button class="btn round" data-lib={s.key} data-dir="-1" disabled={i === 0} onclick={() => moveLibrary(s.key, -1)} aria-label={t("settings.interface.moveUp", { title: s.title })}>
            <Icon name="chevronUp" size={18} />
          </button>
          <button class="btn round" data-lib={s.key} data-dir="1" disabled={i === libraries.length - 1} onclick={() => moveLibrary(s.key, 1)} aria-label={t("settings.interface.moveDown", { title: s.title })}>
            <Icon name="chevronDown" size={18} />
          </button>
          <button class="btn round" onclick={() => toggleLibrary(s.key)} aria-label={off ? t("settings.interface.show", { title: s.title }) : t("settings.interface.hide", { title: s.title })}>
            <Icon name={off ? "eyeOff" : "eye"} size={18} />
          </button>
        </div>
      {/each}
    </div>
    {#if !device.phone}<div><button class="btn" onclick={resetSidebar}>{t("settings.interface.resetMenu")}</button></div>{/if}
  </section>
  </Fold>
{/if}
