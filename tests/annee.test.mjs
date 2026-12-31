// La rétrospective d'une année (src/lib/yearStats.ts) : classements, habitudes et marathon.
//   node --test tests/annee.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultYear, monthStarts, summarize, yearsSince } from "../src/lib/yearStats.ts";

const at = (month, day, hour) => new Date(2025, month, day, hour, 15).toISOString();
const track = (title, artist, ms = 1000, when = at(0, 6, 9)) => ({ kind: "track", title, artist, show: null, at: when, ms, image: null });
const episode = (title, show, when, ms = 1000) => ({ kind: "episode", title, show, artist: null, at: when, ms, image: null });
const movie = (title, ms, when = at(0, 6, 9)) => ({ kind: "movie", title, show: null, artist: null, at: when, ms, image: null });

test("rien à raconter sans lecture", () => assert.equal(summarize([]), null));

test("musique : classée au nombre d'écoutes, une compilation n'est pas un artiste, un même titre de deux artistes en fait deux", () => {
  const s = summarize([track("Un", "Aube", 9000), track("Un", "Brume"), track("Deux", "brume"), track("Trois", "Various Artists"), { ...track("Un", "Brume"), image: 4 }]);
  assert.deepEqual(s.artists.map((a) => [a.title, a.plays]), [["Brume", 3], ["Aube", 1]]);
  assert.deepEqual(s.tracks.map((x) => [x.title, x.sub, x.plays]).slice(0, 2), [["Un", "Brume", 2], ["Un", "Aube", 1]]);
  assert.equal(s.artists[0].image, 4);
  assert.deepEqual([s.artists[0].months[0], s.artists[0].months[1]], [3000, 0]);
  assert.deepEqual([s.musicMs, s.videoMs, s.titles, s.plays], [13000, 0, 0, 5]);
});

test("films et séries : classés au temps passé, un épisode compte pour sa série", () => {
  const s = summarize([movie("Film", 5000), episode("1", "Série", at(1, 1, 20), 3000), episode("2", "Série", at(1, 2, 20), 3000)]);
  assert.deepEqual(s.videos.map((v) => [v.kind, v.title, v.plays]), [["show", "Série", 2], ["movie", "Film", 1]]);
  assert.deepEqual([s.videoMs, s.musicMs, s.titles], [11000, 0, 2]);
  assert.equal(s.artists.length, 0);
});

test("habitudes : mois record, jour préféré, et l'heure de ce jour-là, à l'heure de l'appareil", () => {
  // Le 9 mars 2025 est un dimanche ; le lundi, une autre heure cumule plus que chacune du dimanche.
  const s = summarize([movie("A", 6000, at(2, 9, 21)), movie("B", 5000, at(2, 9, 10)), movie("C", 9000, at(5, 2, 8))]);
  assert.deepEqual([s.peak, s.weekday, s.hour], [2, 0, 21]);
  assert.deepEqual([s.months[2], s.months[5], s.months[0]], [11000, 9000, 0]);
});

test("marathon : épisodes différents d'une même journée, à partir de trois", () => {
  const day = (n) => episode(String(n), "Série", at(3, 5, 10 + n));
  assert.equal(summarize([day(1), day(2), episode("1", "Série", at(3, 5, 20)), episode("2", "Série", at(3, 5, 21))]).marathon, null);
  const { marathon } = summarize([day(1), day(2), day(3), episode("4", "Série", at(3, 6, 10)), episode("5", "Autre", at(3, 5, 10))]);
  assert.deepEqual([marathon.title, marathon.episodes, marathon.day.getDate()], ["Série", 3, 5]);
});

test("années proposées, et celle qui vient de finir en janvier", () => {
  const starts = monthStarts(2025);
  assert.equal(starts.length, 13);
  assert.equal(starts[12], new Date(2026, 0, 1).getTime());
  assert.deepEqual(yearsSince("2024-05-01T10:00:00Z", new Date(2026, 5, 1)), [2026, 2025, 2024]);
  for (const first of [null, undefined, "n'importe quoi", "2030-05-01T10:00:00Z"]) assert.deepEqual(yearsSince(first, new Date(2026, 5, 1)), [2026]);
  assert.equal(defaultYear([2027, 2026], new Date(2027, 0, 3)), 2026);
  assert.equal(defaultYear([2027, 2026], new Date(2027, 1, 1)), 2027);
  assert.equal(defaultYear([2027], new Date(2027, 0, 3)), 2027);
});
