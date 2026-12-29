// Pont entre la page et iOS : le même `window.PlexrDevice` que sur Android (androidBridge.ts), réduit au lecteur vidéo
// (MakuPlayer.swift). Swift n'écoute que la page de Maku elle-même, pas le cadre d'un autre site.

type Handler = { postMessage(message: { name: string; value: string }): void };

const w = window as unknown as { webkit?: { messageHandlers?: { makuPlayer?: Handler } }; PlexrDevice?: unknown };
const player = w.webkit?.messageHandlers?.makuPlayer;
if (player && !w.PlexrDevice) {
  const send = (name: string, value = "") => player.postMessage({ name, value });
  w.PlexrDevice = {
    isTv: () => false,
    // L'appareil lit tous les fichiers lui-même : le serveur ne convertit jamais (voir `originalOnly`, player/bridge.ts).
    originalOnly: true,
    setIconTheme: () => {},
    videoOpen: (json: string) => send("open", json),
    videoCommand: (name: string, value: string) => send(name, value),
    videoClose: () => send("close"),
    setVideoMode: (on: boolean) => send("landscape", on ? "1" : "0"),
  };
}

export {};
