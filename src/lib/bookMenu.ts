// Menu « ⋮ » d'une série Kavita, dans sa bibliothèque et dans les résultats d'une recherche.
import type { BookMenuEntry } from "../components/BookMenu.svelte";
import { api, type BookSeries } from "./api";
import { t } from "./i18n";
import { toast } from "./nav.svelte";

/** `marked` : la série vient d'être marquée lue ou non lue ; ses pages lues, à montrer tout de suite. */
export function seriesEntries(s: BookSeries, open: () => void, marked: (pagesRead: number) => void): BookMenuEntry[] {
  const mark = async (read: boolean) => {
    await api.kavitaMarkRead({ seriesId: s.id, read });
    marked(read ? s.pages : 0);
    toast(read ? t("books.markedRead") : t("books.markedUnread"));
  };
  return [
    ...(s.pagesRead < s.pages ? [{ icon: "checkCircle" as const, label: t("books.markRead"), run: () => mark(true) }] : []),
    ...(s.pagesRead > 0 ? [{ icon: "restart" as const, label: t("books.markUnread"), run: () => mark(false) }] : []),
    { icon: "chevronRight", label: t("cardMenu.openDetails"), run: open },
  ];
}
