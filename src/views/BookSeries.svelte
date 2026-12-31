<script lang="ts">
  import { chapterLabel as labelOf, mergeTwins, resumePlace } from "../lib/chapterLabel";
  // Série Kavita : couverture, résumé, « Lire » ou « Continuer », puis ses volumes, ses chapitres hors volume et ses
  // hors-séries. Les livres EPUB s'ouvrent dans leur propre lecteur (EpubReader), les autres dans celui des images.
  // La série, chaque volume et chaque chapitre ont leur menu « ⋮ », comme dans Kavita : lire, marquer comme lu ou
  // non lu, détails.
  // Comme la fiche d'un film : le fond de la série en grand, qui se fond dans la page (l'illustration trouvée en
  // ligne, sinon la couverture floutée, teintée de sa couleur), et son logo à la place du titre quand il existe.
  import { onMount } from "svelte";
  import { api, errorText, type BookArt, type BookChapter, type BookSeriesDetail, type BookVolume } from "../lib/api";
  import { bookLength, books, seriesArt } from "../lib/books.svelte";
  import { toast } from "../lib/nav.svelte";
  import { device } from "../lib/device";
  import { inTopbar } from "../lib/topbar.svelte";
  import { t } from "../lib/i18n";
  import ErrorCard from "../components/ErrorCard.svelte";
  import Icon from "../components/Icon.svelte";
  import BookMenu, { type BookMenuEntry } from "../components/BookMenu.svelte";
  import BookMore from "../components/BookMore.svelte";
  import BookDetails from "../components/BookDetails.svelte";
  import TitleLogo from "../components/TitleLogo.svelte";

  let { id }: { id: number } = $props();

  let detail = $state<BookSeriesDetail | null>(null);
  let error = $state<string | null>(null);
  let art = $state<BookArt>({ backdrop: null, logo: null });

  // Fond et logo en ligne, une fois la série connue (son nom, son type, son numéro AniList).
  let artFor = "";
  $effect(() => {
    if (!detail) return;
    const d = detail;
    const key = `${d.series.id}`;
    if (artFor === key) return;
    artFor = key;
    seriesArt(d.series.name, d.libraryKind, d.anilistId).then((a) => {
      if (detail?.series.id === d.series.id) art = a;
    });
  });

  async function load() {
    try {
      detail = await api.kavitaSeriesDetail(id);
    } catch (e) {
      error = errorText(e);
    }
  }
  onMount(load);

  // Retour du lecteur : la progression a changé.
  let wasReading = false;
  $effect(() => {
    const reading = books.reading !== null;
    if (wasReading && !reading) load();
    wasReading = reading;
  });

  const readable = $derived(detail ? detail.series.format !== "unknown" : false);
  const progress = $derived(detail && detail.series.pages > 0 ? Math.min(1, detail.series.pagesRead / detail.series.pages) : 0);
  /** Le résumé tient en quatre lignes : le reste au toucher sur téléphone, par un bouton ailleurs. */
  let summaryOpen = $state(false);
  /** Le résumé replié est coupé : il y a quelque chose à déplier. Mesuré replié seulement, pour garder « Réduire ». */
  let summaryCut = $state(false);
  function clamped(node: HTMLElement) {
    const watcher = new ResizeObserver(() => {
      if (!summaryOpen) summaryCut = node.scrollHeight > node.clientHeight + 1;
    });
    watcher.observe(node);
    return { destroy: () => watcher.disconnect() };
  }
  const kindLabel = $derived(detail ? t(`books.kind.${detail.libraryKind}`) : "");

  /** Premier chapitre de la série, pour « Lire » quand Kavita ne propose pas de point de reprise. */
  const first = $derived(detail ? (detail.volumes[0]?.chapters[0] ?? detail.chapters[0] ?? detail.specials[0] ?? null) : null);

  function read(chapterId: number | undefined | null) {
    if (!chapterId || !readable) return;
    books.reading = { chapterId, seriesId: id, format: detail!.series.format };
  }

  /** Volume : son premier chapitre pas encore fini (le premier, s'il est déjà lu). */
  function readVolume(v: BookVolume) {
    read((v.chapters.find((c) => c.pagesRead < c.pages) ?? v.chapters[0])?.id);
  }

  const ratio = (x: { pages: number; pagesRead: number }) => (x.pages > 0 ? Math.min(1, x.pagesRead / x.pages) : 0);

  // --- Menus « ⋮ » : la série, un volume ou un chapitre ---
  type Target = { kind: "series" } | { kind: "volume"; volume: BookVolume } | { kind: "chapter"; chapter: BookChapter; twins?: BookChapter[] };
  let menu = $state<{ x: number; y: number; target: Target } | null>(null);
  let details = $state<{ title: string; cover: string; volumeId?: number; chapterId?: number } | null>(null);

  function openMenu(e: MouseEvent, target: Target) {
    e.preventDefault();
    e.stopPropagation();
    menu = { x: e.clientX, y: e.clientY, target };
  }

  async function markRead(target: Target, read: boolean) {
    // Un chapitre en double : tous ses jumeaux avec lui, sinon la série ne serait jamais finie.
    const ids = target.kind === "chapter" ? (target.twins ?? [target.chapter]).map((c) => c.id) : [null];
    for (const chapterId of ids) await api.kavitaMarkRead({ seriesId: id, volumeId: target.kind === "volume" ? target.volume.id : null, chapterId, read });
    toast(read ? t("books.markedRead") : t("books.markedUnread"));
    await load();
  }

  const menuTitle = (target: Target) =>
    target.kind === "series" ? detail!.series.name : target.kind === "volume" ? target.volume.name || t("books.volume") : chapterLabel(target.chapter);

  function entries(target: Target): BookMenuEntry[] {
    const x = target.kind === "series" ? detail!.series : target.kind === "volume" ? target.volume : target.chapter;
    const list: BookMenuEntry[] = [];
    if (readable && target.kind !== "series")
      list.push({ icon: "play", label: t("books.read"), run: () => (target.kind === "volume" ? readVolume(target.volume) : read(target.chapter.id)) });
    if (x.pagesRead < x.pages) list.push({ icon: "checkCircle", label: t("books.markRead"), run: () => markRead(target, true) });
    if (x.pagesRead > 0) list.push({ icon: "restart", label: t("books.markUnread"), run: () => markRead(target, false) });
    if (target.kind === "volume")
      list.push({ icon: "info", label: t("books.details.open"), run: () => (details = { title: menuTitle(target), cover: target.volume.cover, volumeId: target.volume.id }) });
    if (target.kind === "chapter")
      list.push({ icon: "info", label: t("books.details.open"), run: () => (details = { title: menuTitle(target), cover: target.chapter.cover, chapterId: target.chapter.id }) });
    return list;
  }
  // Sans redite : Kavita répète souvent le numéro dans le titre (voir lib/chapterLabel).
  const chapterLabel = (c: BookChapter) => labelOf(c.number, c.title, (number) => t("books.chapter", { number }), t("books.untitled"));

  // --- Informations, comme sur une fiche : auteurs · année · volumes · genres · statut ---
  const facts = $derived.by(() => {
    if (!detail) return [];
    const d = detail;
    return [
      d.writers.slice(0, 2).join(", "),
      d.year ? String(d.year) : "",
      d.volumes.length ? t("books.volumeCount", { count: d.volumes.length }) : d.chapters.length ? t("books.chapterCount", { count: d.chapters.length }) : "",
      d.genres.slice(0, 3).join(", "),
      d.status ? t(`books.status.${d.status}`) : "",
    ].filter(Boolean);
  });

  /** Où reprend « Continuer » : « vol. 2, page 6 » ou « chap. 5, page 1 » (la page qui suit la dernière lue). */
  const resumeAt = $derived.by(() => {
    if (!detail?.continueChapter || progress <= 0 || progress >= 1) return null;
    const d = detail;
    const id = d.continueChapter;
    const volume = d.volumes.find((v) => v.chapters.some((c) => c.id === id));
    const chapter = [...d.volumes.flatMap((v) => v.chapters), ...d.chapters, ...d.specials].find((c) => c.id === id);
    if (!chapter) return null;
    const page = Math.min(chapter.pages, chapter.pagesRead + 1);
    const where = volume ? t("books.atVolume", { volume: volume.name.replace(/^\D+/, "") || volume.name }) : resumePlace(chapter.number, chapterLabel(chapter), (chapter) => t("books.atChapter", { chapter }));
    // EPUB : Kavita compte des sections, pas des pages.
    return t(d.series.format === "epub" ? "books.resumeAtSection" : "books.resumeAt", { where, page });
  });

  // --- Volumes et chapitres : du premier au dernier, ou l'inverse ; filtre « aller au n° » pour les longues séries ---
  let newestFirst = $state(false);
  let find = $state("");
  const ordered = <T,>(list: T[]) => (newestFirst ? [...list].reverse() : list);
  const matches = (text: string) => !find.trim() || text.toLowerCase().includes(find.trim().toLowerCase());
  const volumes = $derived(detail ? ordered(detail.volumes.filter((v) => matches(v.name) || v.chapters.some((c) => matches(c.number)))) : []);
  // Un chapitre présent en double (deux fichiers, le même numéro) : une seule ligne.
  const chapters = $derived(detail ? ordered(mergeTwins(detail.chapters).filter((r) => matches(chapterLabel(r.chapter)))) : []);
  const specials = $derived(detail ? ordered(detail.specials.filter((c) => matches(chapterLabel(c))).map((c) => ({ chapter: c, twins: [c] }))) : []);
  /** Plus de 12 volumes ou chapitres : de quoi trier et chercher. */
  const long = $derived(!!detail && detail.volumes.length + detail.chapters.length > 12);
</script>

{#snippet scenery()}
  <div class="backdrop" style:--tint={detail?.color ?? "transparent"} aria-hidden="true">
    {#if art.backdrop}
      <img class="art" src={art.backdrop} alt="" />
    {:else if detail}
      <img class="cover-art" src={detail.series.cover} alt="" />
    {/if}
  </div>
{/snippet}
{@render scenery()}
{#if device.phone}<div class="under-header" aria-hidden="true">{@render scenery()}</div>{/if}

<div class="page detail">
  {#if error}<ErrorCard message={error} />{/if}
  {#if detail}
    <div class="head" class:with-art={!!art.backdrop}>
      <button class="cover" onclick={() => read(detail!.continueChapter ?? first?.id)} disabled={!readable} title={t("books.read")} tabindex="-1" aria-hidden="true">
        <img src={detail.series.cover} alt="" />
      </button>
      <div class="info">
        <div class="eyebrow">{kindLabel}</div>
        <h1 class="title" style:--logo-h="150px" style:--logo-w="min(520px, 100%)"><TitleLogo logo={art.logo} title={detail.series.name} /></h1>
        {#if facts.length}<div class="facts">{#each facts as f, i (i)}<span>{f}</span>{/each}</div>{/if}
        {#if device.phone && progress > 0}<div class="gauge" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(progress * 100)}><i style:width="{progress * 100}%"></i></div>{/if}
        <div class="meta">
          {#if bookLength(detail.series.format, detail.series.pages, detail.series.hours)}<span>{bookLength(detail.series.format, detail.series.pages, detail.series.hours)}</span>{/if}
          {#if progress > 0}<span>{t("books.readPercent", { percent: Math.round(progress * 100) })}</span>{/if}
        </div>
        <div class="actions">
          {#if readable}
            <button class="btn primary big" onclick={() => read(detail!.continueChapter ?? first?.id)} disabled={!first && !detail.continueChapter}>
              <Icon name="play" size={18} filled /> {progress > 0 && progress < 1 ? t("books.continue") : t("books.read")}
            </button>
          {/if}
          <button class="btn round big" onclick={(e) => openMenu(e, { kind: "series" })} title={t("common.c1.moreActions")} aria-label={t("common.c1.moreActions")}>
            <Icon name="more" size={20} />
          </button>
          {#if resumeAt}<span class="resume">{resumeAt}</span>{/if}
        </div>
        {#if detail.summary && device.phone}
          <button class="summary" class:open={summaryOpen} aria-expanded={summaryOpen} onclick={() => (summaryOpen = !summaryOpen)}>{detail.summary}</button>
        {:else if detail.summary}
          <p class="summary" class:open={summaryOpen} use:clamped>{detail.summary}</p>
          {#if summaryCut}
            <button class="summary-more" aria-expanded={summaryOpen} onclick={() => (summaryOpen = !summaryOpen)}>
              {summaryOpen ? t("books.summaryLess") : t("books.summaryMore")}
            </button>
          {/if}
        {/if}
      </div>
    </div>

    <!-- Ordinateur et tablette : dans la barre du haut, la recherche après le retour et l'ordre au bout de la ligne. -->
    {#if long}
      <div class="toolbar">
        <label class="find" use:inTopbar={"tools"}>
          <Icon name="search" size={16} />
          <input type="search" bind:value={find} placeholder={t("books.findNumber")} aria-label={t("books.findNumber")} />
        </label>
        <div class="modes" role="radiogroup" aria-label={t("books.order")} use:inTopbar>
          <button role="radio" aria-checked={!newestFirst} class:on={!newestFirst} onclick={() => (newestFirst = false)}>{t("books.oldestFirst")}</button>
          <button role="radio" aria-checked={newestFirst} class:on={newestFirst} onclick={() => (newestFirst = true)}>{t("books.newestFirst")}</button>
        </div>
      </div>
    {/if}

    {#if volumes.length}
      <h2>{t("books.volumes")}</h2>
      <div class="grid">
        {#each volumes as v (v.id)}
          <div class="tile-wrap has-more" role="group" oncontextmenu={(e) => openMenu(e, { kind: "volume", volume: v })}>
            <button class="tile" onclick={() => readVolume(v)} disabled={!readable}>
              <span class="cover-small"><img src={v.cover} alt="" loading="lazy" />{#if ratio(v) > 0 && ratio(v) < 1}<span class="bar"><span style:width="{ratio(v) * 100}%"></span></span>{/if}{#if ratio(v) >= 1}<span class="done"><Icon name="check" size={13} /></span>{/if}</span>
              <span class="name">{v.name || t("books.volume")}</span>
            </button>
            <BookMore onmenu={(e) => openMenu(e, { kind: "volume", volume: v })} />
          </div>
        {/each}
      </div>
    {/if}

    {#each [{ key: "chapters", list: chapters }, { key: "specials", list: specials }] as { key, list } (key)}
      {#if list.length}
        <h2>{t(`books.${key}`)}</h2>
        <div class="rows">
          {#each list as { chapter: c, twins } (c.id)}
            <div class="row-wrap" role="group" oncontextmenu={(e) => openMenu(e, { kind: "chapter", chapter: c, twins })}>
              <button class="row" onclick={() => read(c.id)} disabled={!readable}>
                <img src={c.cover} alt="" loading="lazy" />
                <span class="label">{chapterLabel(c)}</span>
                <span class="muted small">{bookLength(detail.series.format, c.pages, c.hours)}</span>
                {#if ratio(c) >= 1}<span class="check"><Icon name="check" size={16} /></span>{:else if ratio(c) > 0}<span class="pct">{Math.round(ratio(c) * 100)} %</span>{/if}
              </button>
              <button class="dots" onclick={(e) => openMenu(e, { kind: "chapter", chapter: c, twins })} title={t("common.c1.moreActions")} aria-label={t("common.c1.moreActions")}>
                <Icon name="more" size={18} />
              </button>
            </div>
          {/each}
        </div>
      {/if}
    {/each}
    {#if find.trim() && !volumes.length && !chapters.length && !specials.length}<p class="muted">{t("books.noMatch")}</p>{/if}
  {:else if !error}
    <div class="head"><div class="skeleton cover-skeleton"></div></div>
  {/if}
</div>

{#if menu && detail}
  <BookMenu x={menu.x} y={menu.y} title={menuTitle(menu.target)} entries={entries(menu.target)} onclose={() => (menu = null)} />
{/if}
{#if details}
  <BookDetails {...details} sections={detail?.series.format === "epub"} onclose={() => (details = null)} />
{/if}

<style>
  /* Comme la fiche d'un film : le fond jusqu'au bord de la fenêtre, derrière le menu translucide, intact en haut et
     fondu dans la page vers le bas. Sans illustration en ligne, la couverture floutée et agrandie, teintée de sa
     couleur (calculée par Kavita). */
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    background: radial-gradient(120% 80% at 70% 0%, color-mix(in srgb, var(--tint) 45%, transparent), transparent 70%);
    pointer-events: none;
  }

  .backdrop img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    animation: unveil 1.2s var(--ease);
  }

  .backdrop .art {
    height: auto;
    min-height: 62%;
    max-height: 100%;
    object-position: center top;
    mask-image: linear-gradient(#000 0%, #000 50%, transparent 100%);
  }

  .backdrop .cover-art {
    height: 85%;
    object-position: center 22%;
    filter: blur(26px) saturate(1.35) brightness(0.75);
    opacity: 0.75;
    transform: scale(1.12);
    mask-image: linear-gradient(#000 0%, #000 35%, transparent 100%);
  }

  /* Le bas s'assombrit sous le titre, le haut un peu sous l'en-tête. */
  .backdrop::after {
    content: "";
    position: absolute;
    inset: 0;
    background:
      linear-gradient(0deg, var(--bg) 0%, #000000b0 30%, #00000030 60%, transparent 80%),
      linear-gradient(90deg, #000000a0 0%, transparent 55%),
      linear-gradient(180deg, #00000070 0%, transparent 14%);
  }

  /* Ordinateur et tablette : un bandeau à la hauteur de l'en-tête, et les volumes juste dessous, sur le fond uni. */
  :global(html:not(.phone)) .backdrop {
    bottom: auto;
    height: min(620px, 80vh);
  }

  :global(html:not(.phone)) .backdrop .art {
    height: 100%;
    object-position: center 25%;
    mask-image: linear-gradient(#000 40%, transparent 100%);
  }

  :global(html:not(.phone)) .backdrop .cover-art {
    height: 100%;
  }

  /* Vers la couleur de la page, et non vers le noir : le bandeau s'arrête au milieu de l'écran. */
  :global(html:not(.phone)) .backdrop::after {
    background:
      linear-gradient(0deg, var(--bg) 0%, color-mix(in srgb, var(--bg) 70%, transparent) 30%, color-mix(in srgb, var(--bg) 20%, transparent) 60%, transparent 80%),
      linear-gradient(90deg, #000000a0 0%, transparent 55%),
      linear-gradient(180deg, #00000070 0%, transparent 14%);
    mask-image: linear-gradient(#000 60%, transparent 100%);
  }

  @keyframes unveil {
    from {
      opacity: 0;
      transform: scale(1.08);
    }
  }

  :global(html.tv) .backdrop {
    display: none;
  }

  .detail {
    position: relative;
    z-index: 1;
  }

  /* Juste sous la barre du haut : la couverture en haut, et les textes alignés sur son bas. */
  .head {
    display: flex;
    gap: 32px;
    align-items: flex-end;
    animation: rise 0.7s 0.1s var(--ease) backwards;
  }

  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(16px);
    }
  }

  :global(html.phone) .head {
    flex-direction: column;
    align-items: center;
    text-align: center;
  }

  .cover,
  .cover-skeleton {
    flex: none;
    align-self: flex-start;
    width: 220px;
    aspect-ratio: 2 / 3;
    padding: 0;
    overflow: hidden;
    border: none;
    border-radius: var(--radius-lg);
    background: var(--bg-elev);
    box-shadow: 0 20px 50px #000c;
    cursor: pointer;
  }

  .cover img,
  .cover-small img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  :global(html.phone) :is(.cover, .cover-skeleton) {
    align-self: center;
  }

  .eyebrow {
    color: var(--accent);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  h1 {
    margin: 6px 0 10px;
    font-size: clamp(28px, 4vw, 44px);
    line-height: 1.1;
    text-shadow: 0 2px 18px #0009;
  }

  h1 {
    --title-lines: 3;
  }

  :global(html.phone) h1 {
    --title-lines: 4;
    --logo-pos: center bottom;
    display: flex;
    justify-content: center;
  }

  /* Auteurs · année · volumes · genres · statut. */
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 0;
    margin-bottom: 6px;
    color: var(--text);
    font-size: 14px;
    font-weight: 600;
  }

  .facts span:not(:last-child)::after {
    content: "·";
    margin: 0 8px;
    color: var(--text-faint);
  }

  /* Téléphone : des pastilles, sans point qui traîne en fin de ligne. */
  :global(html.phone) .facts {
    justify-content: center;
    gap: 6px;
    margin: 12px 0 0;
  }

  :global(html.phone) .facts span {
    padding: 4px 11px;
    border-radius: 999px;
    background: #ffffff1a;
  }

  :global(html.phone) .facts span::after {
    content: none;
  }

  .resume {
    align-self: center;
    color: var(--text-dim);
    font-size: 13px;
  }

  /* Longues séries : chercher un numéro, et l'ordre des volumes et chapitres. */
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 34px;
  }

  /* La même pilule que la recherche et le tri des bibliothèques (et leurs onglets). */
  .find,
  .modes {
    height: 44px;
    border-radius: 22px;
    background: #ffffff0d;
  }

  .find {
    display: flex;
    flex: 1 1 260px;
    align-items: center;
    gap: 8px;
    max-width: 420px;
    padding: 0 16px;
    border: 1px solid transparent;
    color: var(--text-dim);
    transition: border-color 0.15s;
  }

  .find:focus-within {
    border-color: var(--accent);
  }

  /* Dans la barre du haut : la hauteur et le fond vitré de la recherche des autres pages. */
  :global(#topbar-tools) .find,
  :global(#topbar-slot) .modes {
    height: 40px;
    border: 1px solid var(--border);
    background: #0000006b;
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
  }

  /* Fenêtre étroite : elle rétrécit, pour que l'ordre reste sur la même ligne. */
  :global(#topbar-tools) .find {
    width: clamp(170px, 26vw, 320px);
  }

  :global(#topbar-tools) .find:focus-within {
    border-color: var(--accent);
  }

  :global(#topbar-slot) .modes {
    padding: 3px;
  }

  :global(#topbar-slot) .modes button {
    height: 32px;
  }

  .toolbar:not(:has(*)) {
    display: none;
  }

  .find input {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: none;
    border-radius: 0;
    background: none;
    color: var(--text);
    outline: none;
  }

  .modes {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
  }

  .modes button {
    height: 36px;
    padding: 0 16px;
    border: none;
    border-radius: 18px;
    background: none;
    color: var(--text-dim);
    font-weight: 600;
    white-space: nowrap;
  }

  .modes button:hover {
    color: var(--text);
  }

  .modes button.on {
    background: var(--accent);
    color: var(--accent-text);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    color: var(--text-dim);
    font-size: 14px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 18px;
  }

  /* Téléphone : « Lire » sur toute la ligne avec le « ⋮ » au bout, comme sur une playlist ; le point de reprise dessous. */
  :global(html.phone) .actions .btn.primary {
    flex: 1 1 0;
  }

  :global(html.phone) .resume {
    flex: 1 1 100%;
  }

  /* Téléphone : la progression en jauge, sur toute la largeur, au-dessus des pages et du pourcentage. */
  .gauge {
    height: 4px;
    margin: 14px 0 8px;
    border-radius: 2px;
    background: #ffffff24;
  }

  .gauge i {
    display: block;
    height: 100%;
    background: var(--accent);
  }

  :global(html.phone) .meta {
    justify-content: space-between;
  }

  :global(html.phone) .meta > :only-child {
    margin: 0 auto;
  }

  /* Le résumé : quatre lignes au plus, pour ne pas dépasser la jaquette. Sur téléphone il se déplie au toucher (comme
     la fiche d'un film) ; ailleurs, un bouton dessous l'affiche en entier. */
  .summary {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }

  .summary.open {
    -webkit-line-clamp: unset;
    line-clamp: unset;
  }

  button.summary {
    width: 100%;
    padding: 0;
    border: none;
    background: none;
    text-align: left;
  }

  /* Collé au texte, sans marge sous le résumé : sinon la colonne dépasse la jaquette. */
  .summary-more {
    margin-top: 2px;
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font-weight: 600;
  }

  .summary-more:hover {
    text-decoration: underline;
  }

  .summary {
    max-width: 760px;
    margin: 18px 0 0;
    color: var(--text-dim);
    line-height: 1.55;
    white-space: pre-line;
  }

  h2 {
    margin: 34px 0 14px;
    font-size: 20px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
    gap: 20px 16px;
  }

  .tile-wrap {
    position: relative;
  }

  .tile {
    width: 100%;
    display: grid;
    gap: 8px;
    padding: 0;
    border: none;
    background: none;
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }

  .cover-small {
    position: relative;
    display: block;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--bg-elev);
  }

  .tile:hover .cover-small,
  .tile:focus-visible .cover-small {
    box-shadow: 0 0 0 2px var(--accent);
  }

  .name {
    font-size: 14px;
    font-weight: 600;
  }

  .bar {
    position: absolute;
    right: 6px;
    bottom: 6px;
    left: 6px;
    height: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: #0009;
  }

  .bar span {
    display: block;
    height: 100%;
    background: var(--accent);
  }

  .done {
    position: absolute;
    top: 6px;
    right: 6px;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--accent-text);
  }

  .rows {
    display: grid;
    gap: 4px;
  }

  .row-wrap {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .row {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: 44px 1fr auto auto;
    align-items: center;
    gap: 14px;
    padding: 6px 10px;
    border: none;
    border-radius: var(--radius);
    background: transparent;
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }

  .row:hover,
  .row:focus-visible {
    background: #ffffff10;
  }

  /* « ⋮ » d'un chapitre : au survol de la ligne (toujours visible sur un écran tactile). */
  .dots {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-dim);
    opacity: 0;
    transition: opacity 0.15s;
  }

  .row-wrap:hover .dots,
  .dots:focus-visible {
    opacity: 1;
  }

  .dots:hover {
    background: #ffffff1a;
    color: var(--text);
  }

  .row img {
    width: 44px;
    height: 62px;
    object-fit: cover;
    border-radius: 6px;
    background: var(--bg-elev);
  }

  .label {
    font-weight: 600;
  }

  .check,
  .pct {
    color: var(--accent);
    font-size: 13px;
    font-weight: 700;
  }

  /* Téléphone et tablette : comme un titre de playlist, le nom sur toute la ligne et le nombre de pages dessous. */
  :global(html:is(.phone, .mobile:not(.tv))) .row {
    grid-template-columns: 44px 1fr auto;
    row-gap: 2px;
  }

  :global(html:is(.phone, .mobile:not(.tv))) .row img {
    grid-row: 1 / span 2;
  }

  :global(html:is(.phone, .mobile:not(.tv))) .label {
    align-self: end;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(html:is(.phone, .mobile:not(.tv))) .row .small {
    grid-area: 2 / 2;
    align-self: start;
  }

  :global(html:is(.phone, .mobile:not(.tv))) .row .check,
  :global(html:is(.phone, .mobile:not(.tv))) .row .pct {
    grid-area: 1 / 3 / span 2;
  }

  button:disabled {
    cursor: default;
  }
</style>
