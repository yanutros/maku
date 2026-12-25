// Démo du mode unifié (`?demo=…&unifie`) : des serveurs inventés, et quelques titres présents sur plusieurs.
import type { Item, ItemDetail, TitleSource, UnifiedServer } from "./api";

type Args = Record<string, any>;
type Handle = (cmd: string, a: Args) => unknown;

const server = (key: string, name: string, brand: UnifiedServer["brand"], more: Partial<UnifiedServer> = {}): UnifiedServer => ({
  key,
  name,
  brand,
  owned: false,
  owner: null,
  main: false,
  on: true,
  up: true,
  refused: false,
  ...more,
});

let enabled = new URLSearchParams(location.search).has("unifie");
let servers: UnifiedServer[] = [
  server("plex:maison", "Maison", "plex", { owned: true, main: true }),
  server("plex:camille", "Chez Camille", "plex", { owner: "Camille" }),
  server("jellyfin:salon", "Salon", "jellyfin"),
  server("emby:chalet", "Chalet", "emby", { up: false }),
];

const CAMILLE = "@camille";
const origin = (other: boolean) => ({ id: other ? "camille" : "maison", name: other ? "Chez Camille" : "Maison", kind: "plex" as const, manage: !other });

/** Les commandes du mode unifié, et les réponses des autres avec le serveur de chaque titre. `films` : ceux de la démo. */
export function unifiedDemo(handle: Handle, films: Item[]): Handle {
  /** Un film sur trois n'est que chez Camille, et les derniers épisodes de chaque saison aussi. */
  const onlyThere = (i: Item) => (i.kind === "movie" ? films.findIndex((f) => f.ratingKey === i.ratingKey) % 3 === 1 : i.kind === "episode" && (i.index ?? 0) > 8);
  const stamp = (i: Item, there: boolean): Item => (i.origin ? i : { ...i, origin: origin(there || onlyThere(i)) });
  const status = () => ({ enabled, servers: servers.map((s) => ({ ...s })) });

  return (cmd, a) => {
    const calls = ((window as unknown as { __unifie?: [string, Args][] }).__unifie ??= []);
    if (cmd.startsWith("unified_") || (enabled && ["play", "plex_sections", "title_sources"].includes(cmd))) calls.push([cmd, a]);
    switch (cmd) {
      case "unified_status":
        return status();
      case "unified_set":
        enabled = a.enabled;
        return status();
      case "unified_order":
        servers = (a.keys as string[]).map((k) => servers.find((s) => s.key === k)!);
        return status();
      case "unified_include":
        servers = servers.map((s) => (s.key === a.key ? { ...s, on: a.on } : s));
        return status();
      case "jellyfin_login":
        if (!enabled) break;
        servers = [...servers, server("jellyfin:nouveau", "Grenier", "jellyfin")];
        return "Grenier";
    }
    if (!enabled) return handle(cmd, a);
    const there = String(a.ratingKey ?? "").endsWith(CAMILLE);
    const raw = there ? { ...a, ratingKey: a.ratingKey.slice(0, -CAMILLE.length) } : a;
    if (cmd === "title_sources") {
      const item = handle("plex_metadata", raw) as ItemDetail;
      const of = (name: string, brand: TitleSource["brand"], key: string, resolution: string, available = true): TitleSource => ({
        serverId: name,
        name,
        brand,
        ratingKey: key,
        resolution: item.kind === "movie" || item.kind === "episode" ? resolution : null,
        episodes: item.kind === "show" ? (key === raw.ratingKey ? 16 : 20) : item.kind === "season" ? (key === raw.ratingKey ? 8 : 10) : null,
        available,
      });
      const camille = of("Chez Camille", "plex", raw.ratingKey + CAMILLE, "1080");
      if (onlyThere(item)) return [{ ...camille, ratingKey: raw.ratingKey }];
      return [of("Maison", "plex", raw.ratingKey, "4k"), camille, of("Chalet", "emby", `${raw.ratingKey}@chalet`, "720", false)];
    }
    const out = handle(cmd, raw);
    if (cmd === "get_session") return { ...(out as object), unified: true, serverId: "unified", mainServerId: (out as { serverId: string }).serverId };
    if (cmd === "plex_metadata") {
      const d = out as ItemDetail;
      return { ...stamp(d, there), ratingKey: a.ratingKey, ...(there && d.video ? { video: "1080p (H264)" } : {}) };
    }
    if (Array.isArray(out) && ["plex_children", "plex_related", "plex_search", "plex_collection_items"].includes(cmd)) return out.map((i) => stamp(i, there));
    if (cmd === "plex_section_items") return { ...(out as object), items: (out as { items: Item[] }).items.map((i) => stamp(i, false)) };
    return out;
  };
}
