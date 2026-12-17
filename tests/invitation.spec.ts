// Invitation acceptée (Réglages › Services › Configuration rapide) : adresses remplies, et le compte du serveur demandé
// une seule fois quand il le faut (Emby, Jellyfin sans le plugin Maku), sur la page comme sur le téléphone.
import { readFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const SEERR = "https://demandes.exemple.test";
const TRACEARR = "https://stats.exemple.test";

type Appel = { cmd: string; args: Record<string, unknown> };

/** Ouvre Réglages › Services, et note les commandes qui comptent ici. */
async function services(page: Page, info: TestInfo, vue: string) {
  await ouvrir(page, info, vue);
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown, o?: unknown) => Promise<unknown> }; __appels: unknown[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__appels = [];
    w.__TAURI_INTERNALS__.invoke = (cmd, args, o) => {
      if (/^(seerr_(invited|configure)|tracearr_(configure|.*login)|relay_status)/.test(cmd)) w.__appels.push({ cmd, args });
      return invoke(cmd, args, o);
    };
  });
  const onglet = page.getByRole("tab", { name: "Services" });
  if (appareil(info) === "telephone") await page.locator(".settings .menu button", { hasText: "Services" }).click();
  else if (appareil(info) === "tv") await onglet.focus();
  else await onglet.click();
  await expect(page.getByText("Configuration rapide")).toBeVisible();
}

const appels = (page: Page) => page.evaluate(() => (window as unknown as { __appels: Appel[] }).__appels);
const connexions = async (page: Page) => (await appels(page)).filter((a) => a.cmd !== "relay_status");
/** Ce que la page du téléphone a pu lire, dans l'ordre. */
const avancement = async (page: Page) =>
  (await appels(page)).filter((a) => a.cmd === "relay_status").map((a) => JSON.parse(a.args.status as string) as Record<string, string>);

const code = (page: Page, invite = { seerr: SEERR, tracearr: TRACEARR } as { seerr?: string; tracearr?: string }) =>
  page.evaluate(async (i) => {
    const { encodeInvite } = await import(/* @vite-ignore */ "/src/lib/invite.ts" as string);
    return encodeInvite(i) as string;
  }, invite);

async function accepter(page: Page, invite?: { seerr?: string; tracearr?: string }) {
  await page.getByPlaceholder("MAKU-INVITE:…").fill(await code(page, invite));
  await page.getByRole("button", { name: "Appliquer" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Connecter", exact: true }).click();
}

const compte = (page: Page, marque = "Emby") => page.getByRole("form", { name: `Se connecter avec ton compte ${marque}` });
const etapes = (page: Page) => page.locator(".settings .steps li");
const notification = (page: Page) => page.locator(".toast").filter({ hasText: "Seerr et Tracearr sont configurés" });

test("Emby : les adresses sont remplies, et le compte demandé une seule fois pour les deux services", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au téléviseur, l'invitation arrive par le téléphone");
  await services(page, info, "reglages&emby&tracearrlogin");
  await accepter(page);
  const form = compte(page);
  await expect(form).toBeVisible();
  await expect(page.locator(".settings .error-card")).toHaveCount(0);
  await expect(etapes(page)).toHaveText([/Seerr.*identifiant et mot de passe à saisir/, /Tracearr.*identifiant et mot de passe à saisir/]);
  await expect(page.getByLabel("Adresse de Seerr").first()).toHaveValue(SEERR);
  await expect(page.getByLabel("Adresse de Tracearr").first()).toHaveValue(TRACEARR);
  // Pas encore connecté à ce Seerr : la page ne le prétend pas.
  await expect(page.locator("h2.group-title", { hasText: "Seerr" }).first()).not.toContainText("Connecté");
  // Rien n'est parti avant la saisie.
  expect((await connexions(page)).map((a) => a.cmd)).toEqual(["seerr_invited", "tracearr_configure"]);
  await expect(form.getByLabel("Identifiant")).toBeFocused();
  await form.getByLabel("Identifiant").fill("moi");
  await form.locator("input[type=password]").fill("secret");
  await form.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(notification(page)).toBeVisible();
  await expect(form).toHaveCount(0);
  await expect(etapes(page)).toHaveText([/Seerr.*Connecté/, /Tracearr.*Connecté/]);
  await expect(page.locator("h2.group-title", { hasText: "Seerr" }).first()).toContainText("Connecté");
  expect((await connexions(page)).slice(2)).toEqual([
    { cmd: "seerr_configure_jellyfin", args: { url: SEERR, username: "moi", password: "secret" } },
    { cmd: "tracearr_emby_login", args: { username: "moi", password: "secret" } },
  ]);
  // Le mot de passe ne reste ni à l'écran, ni dans le navigateur.
  const gardes = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + [...document.querySelectorAll("input")].map((i) => i.value).join("\n"));
  expect(gardes).not.toContain("secret");
});

test("Emby : un refus se dit sur place, et seul le service refusé est réessayé", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même mécanisme partout");
  await services(page, info, "reglages&emby&tracearrlogin");
  await accepter(page);
  const form = compte(page);
  // Tracearr refuse une première fois ; Seerr accepte.
  await page.evaluate(() => ((window as unknown as { __demoHooks: unknown }).__demoHooks = { tracearr_emby_login: { error: "Tracearr : compte refusé" } }));
  await form.getByLabel("Identifiant").fill("moi");
  await form.locator("input[type=password]").fill("secret");
  await form.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(etapes(page)).toHaveText([/Seerr.*Connecté/, /Tracearr.*compte refusé/]);
  await expect(etapes(page).nth(1)).toHaveClass("err");
  await expect(form).toBeVisible();
  await page.evaluate(() => ((window as unknown as { __demoHooks: unknown }).__demoHooks = {}));
  await form.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(notification(page)).toBeVisible();
  expect((await connexions(page)).slice(2).map((a) => a.cmd)).toEqual(["seerr_configure_jellyfin", "tracearr_emby_login", "tracearr_emby_login"]);
});

test("Emby : remettre à plus tard garde les adresses", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même mécanisme partout");
  await services(page, info, "reglages&emby&tracearrlogin");
  await accepter(page);
  await compte(page).getByRole("button", { name: "Plus tard" }).click();
  await expect(compte(page)).toHaveCount(0);
  await expect(etapes(page)).toHaveCount(0);
  await expect(page.locator(".toast").filter({ hasText: "Adresses enregistrées" })).toBeVisible();
  // Revenu plus tard : l'adresse attend toujours, prête pour le compte.
  await page.getByRole("tab", { name: "Interface" }).click();
  await page.getByRole("tab", { name: "Services" }).click();
  await expect(page.getByLabel("Adresse de Seerr").first()).toHaveValue(SEERR);
  const seerr = page.locator("h2.group-title", { hasText: "Seerr" }).first().locator("xpath=following-sibling::section[1]");
  await seerr.getByLabel("Identifiant").fill("moi");
  await seerr.locator("input[type=password]").fill("secret");
  await seerr.getByRole("button", { name: "Se connecter avec Emby" }).click();
  await expect(page.locator("h2.group-title", { hasText: "Seerr" }).first()).toContainText("Connecté");
});

test("Jellyfin sans le plugin : le compte n'est demandé que pour Seerr, Tracearr passe par Quick Connect", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même mécanisme partout");
  await services(page, info, "reglages&jellyfin&tracearrlogin");
  await accepter(page);
  const form = compte(page, "Jellyfin");
  await expect(form).toBeVisible();
  await expect(etapes(page)).toHaveText([/Seerr.*identifiant et mot de passe à saisir/, /Tracearr.*Connecté/]);
  await form.getByLabel("Identifiant").fill("moi");
  await form.locator("input[type=password]").fill("secret");
  await form.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(notification(page)).toBeVisible();
  expect((await connexions(page)).map((a) => a.cmd)).toEqual(["seerr_invited", "tracearr_configure", "tracearr_jellyfin_login", "seerr_configure_jellyfin"]);
});

for (const [nom, vue, suite] of [
  ["Plex", "reglages&tracearrlogin", ["tracearr_start_login", "tracearr_poll_login"]],
  ["plugin Maku de Jellyfin", "reglages&plugin&tracearrlogin", ["tracearr_jellyfin_login"]],
] as const) {
  test(`${nom} : l'invitation suffit, sans rien à saisir`, async ({ page }, info) => {
    test.skip(appareil(info) !== "pc", "même mécanisme partout");
    await services(page, info, vue);
    await accepter(page);
    await expect(notification(page)).toBeVisible();
    await expect(page.locator(".settings form.account")).toHaveCount(0);
    expect((await connexions(page)).map((a) => a.cmd)).toEqual(["seerr_invited", "tracearr_configure", ...suite]);
  });
}

test("téléviseur : le compte se saisit sur le téléphone, qui suit l'avancement", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "invitation reçue par le téléphone");
  await services(page, info, "reglages&emby&tracearrlogin&android");
  const recu = (evenement: string, contenu: string) =>
    page.evaluate(async ([e, c]) => {
      const { emit } = await import(/* @vite-ignore */ "/node_modules/@tauri-apps/api/event.js" as string);
      await emit(e, c);
    }, [evenement, contenu]);
  // Un compte reçu sans invitation en attente ne sert à rien.
  await recu("relay-account", JSON.stringify({ username: "moi", password: "secret" }));
  await recu("relay-code", await code(page));
  await page.getByRole("alertdialog").getByRole("button", { name: "Connecter", exact: true }).click();
  await expect(compte(page)).toContainText("ou sur ton téléphone");
  expect((await avancement(page)).at(-1)).toEqual({ step: "login", server: "Emby", seerr: "login", tracearr: "login" });
  expect((await connexions(page)).map((a) => a.cmd)).toEqual(["seerr_invited", "tracearr_configure"]);
  // Refusé : le téléphone le lit, service par service, et redemande.
  await recu("relay-account", JSON.stringify({ username: "moi", password: "faux" }));
  await expect.poll(async () => (await avancement(page)).at(-1)).toMatchObject({ step: "login", seerrError: expect.stringContaining("401"), tracearrError: expect.stringContaining("Invalid") });
  await recu("relay-account", JSON.stringify({ username: "moi", password: "secret" }));
  await expect.poll(async () => (await avancement(page)).at(-1)?.step).toBe("done");
  await expect(compte(page)).toHaveCount(0);
  // Le mot de passe n'est jamais renvoyé au téléphone.
  expect(JSON.stringify(await avancement(page))).not.toMatch(/secret|faux/);
});

// La page servie au téléphone par le relais (src-tauri/src/relay.html), devant un relais simulé.
test("page du téléphone : le compte est demandé quand la télé l'attend", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "page ouverte sur un téléphone");
  const textes = JSON.parse(readFileSync("src-tauri/locales/fr.json", "utf8")).relay;
  const html = readFileSync("src-tauri/src/relay.html", "utf8").replace("/*I18N*/{}", JSON.stringify(textes));
  let etat: Record<string, string> = { step: "waiting" };
  const envois: string[] = [];
  await page.route("http://tele.test/**", async (route) => {
    const chemin = new URL(route.request().url()).pathname;
    if (chemin === "/jeton") return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    if (chemin === "/jeton/status") return route.fulfill({ json: etat });
    envois.push(`${chemin} ${route.request().postData()}`);
    etat = { step: "received" };
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("http://tele.test/jeton");
  await page.locator("#code").fill("MAKU-INVITE:abc");
  await page.getByRole("button", { name: "Envoyer" }).click();
  const form = page.locator("#account");
  await expect(form).toBeHidden();
  etat = { step: "login", server: "Emby", seerr: "login", tracearr: "login" };
  await expect(form).toBeVisible();
  await expect(form).toContainText("ton compte Emby");
  await expect(page.locator("#s-seerr")).toContainText("Identifiant et mot de passe à saisir");
  await form.getByLabel("Identifiant").fill("moi");
  await form.getByLabel("Mot de passe").fill("faux");
  await form.getByRole("button", { name: "Se connecter" }).click();
  await expect(form).toBeHidden();
  expect(envois).toEqual(["/jeton/code MAKU-INVITE:abc", '/jeton/account {"username":"moi","password":"faux"}']);
  // Refusé : redemandé, avec le message du service.
  etat = { step: "login", server: "Emby", seerr: "ok", tracearr: "login", tracearrError: "Compte refusé" };
  await expect(form).toBeVisible();
  await expect(page.locator("#s-seerr")).toContainText("Connecté");
  await expect(page.locator("#s-tracearr")).toContainText("Compte refusé");
  await form.getByLabel("Mot de passe").fill("secret");
  await form.getByRole("button", { name: "Se connecter" }).click();
  etat = { step: "done", seerr: "ok", tracearr: "ok" };
  await expect(page.locator("#done")).toBeVisible();
  await expect(form).toBeHidden();
  await expect(page.locator("#password")).toHaveValue("");
});
