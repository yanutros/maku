// Invitations : l'administrateur partage ses adresses Seerr et Tracearr dans un code (et son QR
// code) ; l'utilisateur l'applique et Maku se connecte aux deux avec son compte. Avec Plex, ou le plugin
// Maku de Jellyfin, rien n'est à saisir ; sinon l'identifiant et le mot de passe du serveur sont demandés
// une fois pour les deux (`signInInvite`).
// Le code ne contient que des adresses, aucun identifiant.
import { api, errorText, tracearrLogin } from "./api";
import { t } from "./i18n";

const PREFIX = "MAKU-INVITE:";
/** Les invitations créées par Plexr (captures encore en circulation) restent valables. */
const LEGACY_PREFIX = "PLEXR-INVITE:";

export interface Invite {
  seerr?: string;
  tracearr?: string;
}

/** Un service de l'invitation ; `login` : adresse enregistrée, identifiant et mot de passe à saisir. */
export type InviteStep = "run" | "ok" | "err" | "login";

/** Avancement, tel qu'affiché par la page du téléphone (voir relay.html), qui demande le compte si `step` vaut « login ». */
export interface InviteStatus {
  step: "running" | "login" | "done" | "error";
  /** Type du serveur dont le compte est demandé (« Jellyfin », « Emby »). */
  server?: string;
  seerr?: InviteStep;
  seerrError?: string;
  tracearr?: InviteStep;
  tracearrError?: string;
  authUrl?: string;
  error?: string;
}

export function encodeInvite(invite: Invite): string {
  const json = JSON.stringify({ s: invite.seerr || undefined, t: invite.tracearr || undefined });
  const bytes = new TextEncoder().encode(json);
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return PREFIX + b64;
}

export function decodeInvite(text: string): Invite | null {
  const code = text.trim();
  const prefix = [PREFIX, LEGACY_PREFIX].find((p) => code.startsWith(p));
  if (!prefix) return null;
  try {
    const b64 = code.slice(prefix.length).replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const raw = JSON.parse(new TextDecoder().decode(bytes));
    const url = (v: unknown) => (typeof v === "string" && /^https?:\/\//.test(v) ? v : undefined);
    const invite = { seerr: url(raw.s), tracearr: url(raw.t) };
    return invite.seerr || invite.tracearr ? invite : null;
  } catch {
    return null;
  }
}

/** Texte du QR code contenu dans une image (photo ou capture d'écran). */
export async function readQrImage(file: Blob): Promise<string | null> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // Le lecteur de QR code ne sert qu'ici : il n'est chargé qu'à la première image.
  const { default: jsQR } = await import("jsqr");
  return jsQR(data.data, data.width, data.height, { inversionAttempts: "attemptBoth" })?.data ?? null;
}

/** Fin d'une étape : un compte à saisir passe avant un échec, qui se dit une fois tout le reste réglé. */
function settle(status: InviteStatus) {
  const steps = [status.seerr, status.tracearr];
  status.step = steps.includes("login") ? "login" : steps.includes("err") ? "error" : "done";
  status.error = status.step === "error" ? t("invite.partialFailure") : undefined;
}

/**
 * Enregistre les adresses de l'invitation et s'y connecte. `report` reçoit chaque étape. Avec
 * `phone`, le lien d'autorisation Tracearr y figure (`authUrl`) pour être ouvert sur le téléphone ;
 * sinon il s'ouvre comme d'habitude (navigateur, ou QR code sur téléviseur). `server` : type du serveur
 * en cours (« Plex », « Jellyfin », « Emby »).
 *
 * L'étape finale « login » attend l'identifiant et le mot de passe du serveur : voir `signInInvite`.
 */
export async function applyInvite(
  invite: Invite,
  report: (status: InviteStatus) => void,
  { phone = false, server }: { phone?: boolean; server: string },
): Promise<InviteStatus> {
  const status: InviteStatus = { step: "running", server };
  const send = () => report({ ...status });
  if (invite.seerr) {
    status.seerr = "run";
    send();
    try {
      status.seerr = (await api.seerrInvited(invite.seerr)) ? "ok" : "login";
    } catch (e) {
      status.seerr = "err";
      status.seerrError = errorText(e);
    }
  }
  if (invite.tracearr) {
    status.tracearr = "run";
    send();
    try {
      await api.tracearrConfigure(invite.tracearr);
      // Emby n'a pas Quick Connect : Tracearr y vérifie l'identifiant et le mot de passe.
      if (server === "Emby") status.tracearr = "login";
      else {
        await tracearrLogin(
          phone
            ? (url) => {
                status.authUrl = url;
                send();
              }
            : undefined,
        );
        status.tracearr = "ok";
      }
    } catch (e) {
      status.tracearr = "err";
      status.tracearrError = errorText(e);
    }
    status.authUrl = undefined;
  }
  settle(status);
  send();
  return status;
}

/**
 * Suite d'une invitation restée à l'étape « login » : le même compte ouvre chaque service qui l'attend. Un refus
 * laisse le service en attente, avec son message : le compte peut être redemandé, pour lui seul. Le mot de passe
 * n'est gardé nulle part, et ne figure pas dans l'avancement.
 */
export async function signInInvite(
  invite: Invite,
  previous: InviteStatus,
  username: string,
  password: string,
  report: (status: InviteStatus) => void,
): Promise<InviteStatus> {
  const status: InviteStatus = { ...previous, step: "running" };
  const send = () => report({ ...status });
  if (invite.seerr && status.seerr === "login") {
    status.seerr = "run";
    status.seerrError = undefined;
    send();
    try {
      await api.seerrConfigureJellyfin(invite.seerr, username, password);
      status.seerr = "ok";
    } catch (e) {
      status.seerr = "login";
      status.seerrError = errorText(e);
    }
  }
  if (invite.tracearr && status.tracearr === "login") {
    status.tracearr = "run";
    status.tracearrError = undefined;
    send();
    try {
      await api.tracearrEmbyLogin(username, password);
      status.tracearr = "ok";
    } catch (e) {
      status.tracearr = "login";
      status.tracearrError = errorText(e);
    }
  }
  settle(status);
  send();
  return status;
}
