// Bibliothèques Kavita ouvertes à chaque utilisateur du serveur (Kavita par Maku Server ou par le plugin Jellyfin), pour
// la fiche d'un compte (Dashboard › Utilisateurs). Le premier interrupteur allumé lui crée son compte Kavita (le relais
// s'en charge) ; tout fermer lui retire l'accès, en gardant son compte et sa progression s'il revient.
import { api, errorText, type KavitaAdmin } from "./api";
import { t } from "./i18n";
import { toast } from "./nav.svelte";

/** « jellyfin:0A1B-2C » et « emby:0a1b2c » désignent le même compte. */
const plain = (id: string) => id.slice(id.indexOf(":") + 1).replace(/-/g, "").toLowerCase();

export class BookAccess {
  data = $state<KavitaAdmin | null>(null);
  error = $state<string | null>(null);
  busy = $state(false);

  load = async () => {
    this.error = null;
    try {
      this.data = await api.kavitaAdmin();
    } catch (e) {
      this.error = errorText(e);
    }
  };

  account(id: string | null) {
    return this.data?.users.find((u) => u.id === id) ?? null;
  }

  granted(id: string | null): number[] {
    return this.account(id)?.libraries ?? [];
  }

  /** Identifiant d'un compte Jellyfin ou Emby pour le relais ; null : l'administrateur lui-même, ou un autre serveur. */
  member(userId: string): string | null {
    return this.data?.members?.find((m) => plain(m.id) === plain(`:${userId}`))?.id ?? null;
  }

  /** Comptes que la page ne montre pas déjà : ceux qui ont quitté le serveur gardent peut-être un accès à retirer. */
  others(shown: (string | null)[]): { id: string; name: string; gone: boolean }[] {
    if (!this.data) return [];
    const members = this.data.members ?? [];
    return [
      ...members.map((m) => ({ ...m, gone: false })),
      ...this.data.users.filter((u) => !members.some((m) => m.id === u.id)).map((u) => ({ id: u.id, name: u.name, gone: true })),
    ].filter((p) => !shown.includes(p.id));
  }

  async save(id: string, name: string, libraries: number[]) {
    this.busy = true;
    try {
      const saved = await api.kavitaAdminSet(id, name, libraries);
      const known = this.data?.users.find((u) => u.id === id);
      if (known) known.libraries = saved.libraries;
      // Premier accès : le relais vient de créer son compte Kavita.
      else this.data = await api.kavitaAdmin();
      toast(libraries.length ? t("books.access.saved", { name }) : `${t("books.access.removed", { name })}. ${t("books.access.keepsProgress")}`);
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      this.busy = false;
    }
  }

  toggle(id: string, name: string, library: number) {
    const now = this.granted(id);
    return this.save(id, name, now.includes(library) ? now.filter((x) => x !== library) : [...now, library].sort((a, b) => a - b));
  }
}

/** Un compte dont Maku ne connaît que les livres, dans la liste des comptes. */
export function bookPerson(books: BookAccess, p: { id: string; name: string; gone: boolean }) {
  const count = books.granted(p.id).length;
  const info = [...(p.gone ? [t("books.access.gone")] : []), count ? t("settings.users.booksCount", { count }) : t("books.access.none")];
  return { id: p.id, name: p.name, thumb: null, info: info.join(" · "), books: count };
}
