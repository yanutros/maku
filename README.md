<p align="center">
  <img src="docs/banner.png" alt="Maku, le client Plex et Jellyfin" width="100%" />
</p>

<h3 align="center">Vos films, vos séries et votre musique Plex, Jellyfin ou Emby, dans une application rapide et soignée.</h3>

<p align="center">
  <img alt="Windows" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?logo=windows&logoColor=white" />
  <img alt="Linux" src="https://img.shields.io/badge/Linux-RPM%20%7C%20DEB%20%7C%20AppImage-FCC624?logo=linux&logoColor=black" />
  <img alt="macOS" src="https://img.shields.io/badge/macOS-11%2B-000000?logo=apple&logoColor=white" />
  <img alt="Android TV" src="https://img.shields.io/badge/Android%20%7C%20TV%20%7C%20tablette-7%2B-3DDC84?logo=android&logoColor=white" />
  <img alt="Rust" src="https://img.shields.io/badge/Rust-Tauri%202-DEA584?logo=rust&logoColor=white" />
  <img alt="Svelte" src="https://img.shields.io/badge/Svelte-5-FF3E00?logo=svelte&logoColor=white" />
  <img alt="mpv" src="https://img.shields.io/badge/lecteur-mpv-691F69" />
  <img alt="Langues" src="https://img.shields.io/badge/langues-FR%20%7C%20EN%20%7C%20ES%20%7C%20DE%20%7C%20NL-E5A00D" />
  <a href="LICENSE"><img alt="Licence GPL-3.0" src="https://img.shields.io/badge/licence-GPL--3.0-blue" /></a>
  <a href="https://ko-fi.com/yanutros"><img alt="Soutenir sur Ko-fi" src="https://img.shields.io/badge/Ko--fi-soutenir-FF5E5B?logo=ko-fi&logoColor=white" /></a>
</p>

<p align="center">
  <a href="https://yanutros.github.io/maku/"><b>Site</b></a> ·
  <a href="https://yanutros.github.io/maku/installer.html">Installer</a> ·
  <a href="https://yanutros.github.io/maku/configurer.html">Configurer</a> ·
  <a href="https://yanutros.github.io/maku/faq.html">Questions fréquentes</a> ·
  <a href="#-développer">Développer</a> ·
  <a href="#-confidentialité">Confidentialité</a> ·
  <a href="#-signature-du-code">Code signing policy</a> ·
  <a href="#%EF%B8%8F-mentions-légales">Mentions légales</a> ·
  <a href="#-licence">Licence</a>
</p>

---

Maku (anciennement **Plexr**) est un client [Plex](https://www.plex.tv), [Jellyfin](https://jellyfin.org) et [Emby](https://emby.media)
pour ordinateur, téléphone, tablette et TV, écrit en Rust avec [Tauri](https://tauri.app). Son nom vient de 幕, « rideau » en
japonais : celui qui s'ouvre sur la séance ; son logo, un soleil couchant rayé, prend la couleur choisie dans l'interface.

Il a été pensé pour être **rapide et fluide** : la vidéo d'origine est décodée par l'appareil lui-même ([mpv](https://mpv.io)
sur ordinateur, le lecteur natif d'Android ailleurs), dans sa propre couche sous l'interface, sans attendre une conversion du
serveur ; le son Dolby, DTS ou Atmos part tel quel vers l'ampli ; l'interface TV est allégée pour les téléviseurs modestes.

Il réunit aussi deux outils que l'on utilise souvent à côté de son serveur : **Seerr**, pour demander un film ou une série
absent, et **Tracearr**, pour suivre ses statistiques. Tout se fait avec son compte Plex (ou Jellyfin) : aucune clé d'API à saisir.

> [!TIP]
> **Le mode d'emploi complet est sur le [site de Maku](https://yanutros.github.io/maku/)** : une page par fonctionnalité,
> le guide d'[installation](https://yanutros.github.io/maku/installer.html), celui de
> [configuration](https://yanutros.github.io/maku/configurer.html) (Plex, Jellyfin, Emby, Seerr, Tracearr, invitations,
> Maku Server) et les [questions fréquentes](https://yanutros.github.io/maku/faq.html).

## ✨ Ce que fait Maku

| | |
| --- | --- |
| 🎬 **[Le lecteur](https://yanutros.github.io/maku/lecture.html)** | 4K, HEVC et HDR sans conversion, pistes audio et sous-titres, sous-titres cherchés en ligne et ajoutés pendant la lecture, aperçus sur la barre de progression, passer l'intro et le générique, épisode suivant, son vers l'ampli, lecture hors ligne sur ordinateur, téléphone et tablette |
| 🏠 **[Les bibliothèques](https://yanutros.github.io/maku/bibliotheques.html)** | accueil façon plateforme de streaming, fiches immersives (logos, notes IMDb, Rotten Tomatoes, TMDB, Allociné), catégories, collections, filtres, tri et bandeau des lettres ; [mode unifié](https://yanutros.github.io/maku/configurer.html#mode-unifie) pour réunir tous ses serveurs Plex, Jellyfin et Emby en une seule bibliothèque par type, sans doublon |
| 🎵 **[La musique](https://yanutros.github.io/maku/musique.html)** | pages d'artiste (titres populaires, albums, singles, artistes similaires), écoute par style, playlists, Mix of Three, paroles synchronisées, radio d'artiste, enchaînement sans blanc, musique pilotée ou reprise d'un appareil à l'autre (avec Maku Server), Chromecast, AirPlay, musique en arrière-plan et Android Auto |
| 📥 **[Les demandes](https://yanutros.github.io/maku/demandes.html)** | tendances et sorties à venir via Seerr, films et séries par genre, studio ou diffuseur, triés et filtrés, fiche complète, demande d'un film ou de saisons en un clic, avancement du téléchargement, signalement d'un problème ; [calendrier](https://yanutros.github.io/maku/demandes.html#calendrier) des épisodes et des films attendus sur le serveur, la semaine sur une ligne à l'ordinateur, le mois en grille au téléphone (Radarr et Sonarr, par Maku Server) |
| 📚 **[Les livres, BD et mangas](https://yanutros.github.io/maku/configurer.html#kavita)** | avec Kavita : ses bibliothèques à côté des autres (pas sur la télé), avec « À la une » (sauf au téléphone), la barre des lettres, le tri et la recherche (titre, auteur, genre), des fiches de série immersives (fond et logo trouvés sur AniList et TMDB pour les mangas, et pour les BD adaptées au cinéma ou en série), séries, volumes et chapitres (menu ⋮ : lu, non lu, détails), lecteur de BD et de mangas (barres qui s'effacent quand la souris ne bouge plus ; gauche à droite, droite à gauche, défilement vertical ; page entière ou largeur, deux pages côte à côte sur grand écran, zoom au double-clic, au pincement ou à Ctrl + molette, luminosité, plein écran), PDF, lecteur de livres EPUB (défilement, une ou deux colonnes, sommaire, police, taille du texte, interligne, marges, thème sombre, clair ou sépia, plein écran), progression de lecture de votre compte Kavita ; avec Maku Server, un compte Kavita par utilisateur, et l'administrateur choisit qui lit quoi |
| 📊 **[Les statistiques](https://yanutros.github.io/maku/statistiques.html)** | avec Tracearr : temps devant l'écran, top 10 du mois, genres préférés, plus longue série, plus gros marathon, et « Mon année », la rétrospective : artiste de l'année, classements, mois record, moment préféré ; les lectures d'un compte fusionné dans Tracearr (après une migration d'Emby vers Jellyfin, par exemple) comptent ensemble, ancien serveur archivé compris |
| 📺 **[TV, téléphone et voiture](https://yanutros.github.io/maku/appareils.html)** | une interface pour la télécommande, une autre pour le téléphone, la musique sur Android Auto, des mises à jour intégrées |
| 🛠️ **[Pour l'administrateur](https://yanutros.github.io/maku/administration.html)** | lectures en cours, débit, utilisateurs, réglages du serveur, demandes Seerr à valider, corriger ou refuser, problèmes signalés par les utilisateurs, fiches à modifier, association à corriger, collections intelligentes, invitations en QR code ; avec Jellyfin et Emby, l'état du serveur, l'activité, les alertes, les tâches planifiées, un message aux spectateurs, l'actualisation des bibliothèques, le redémarrage et l'extinction |

Maku parle français, anglais, espagnol, allemand et néerlandais, et prend la couleur de votre choix (jaune, rouge, vert, violet, bleu azur, lagon ou rose corail), différente pour chaque serveur si vous le voulez, sur le fond de votre choix (nuit, graphite, ardoise, minuit, marine, noir ou moka).

## 📸 Aperçu

> [!NOTE]
> Ces captures viennent du **mode démo** de Maku : la bibliothèque est fictive et toutes les affiches sont
> générées par le programme. Aucun film, aucune série ni aucune œuvre réelle n'y figure.

<p align="center">
  <img src="docs/screenshots/accueil.png" alt="Accueil de Maku" width="100%" />
  <br /><em>L'accueil : bandeau « À suivre », rangées et barre de musique.</em>
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/fiche.png" alt="Fiche d'un film" /><br /><em>📄 La fiche d'un film</em></td>
    <td width="50%"><img src="docs/screenshots/lecteur.png" alt="Lecteur vidéo" /><br /><em>▶️ Le lecteur intégré</em></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/musique.png" alt="Musique" /><br /><em>🎵 La musique</em></td>
    <td><img src="docs/screenshots/decouvrir.png" alt="Découvrir" /><br /><em>🧭 Découvrir avec Seerr</em></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/stats.png" alt="Statistiques" /><br /><em>📊 Mes statistiques (Tracearr)</em></td>
    <td><img src="docs/screenshots/tv.png" alt="Interface TV" /><br /><em>📺 Sur Android TV</em></td>
  </tr>
</table>

## 🚀 Installer

Les paquets de chaque version sont publiés dans les [Releases](../../releases). Maku est aussi sur le
[Microsoft Store](https://apps.microsoft.com/detail/9MZSQFBJL1X5) (Windows) et l'[Amazon Appstore](https://www.amazon.com/gp/product/B0HQWWD4DL)
(Fire TV) : c'est alors le magasin qui l'installe et le met à jour. Ailleurs, Maku se met à jour lui-même.

| Système | Fichier | Installation |
| --- | --- | --- |
| 🪟 **Windows** | `Maku_<version>_x64-setup.exe` (ou `.msi`) | lancez l'installeur : mpv est inclus (voir aussi [Signature du code](#-signature-du-code)) |
| 🎩 **Fedora / RHEL** | `Maku-<version>-1.x86_64.rpm` | `sudo dnf install ./Maku-*.rpm` (installe aussi mpv) |
| 🐧 **Debian / Ubuntu** | `Maku_<version>_amd64.deb` | `sudo apt install ./Maku_*.deb` (installe aussi mpv) |
| 📦 **Autres Linux** | `Maku_<version>_amd64.AppImage` | `chmod +x`, et mpv depuis votre gestionnaire de paquets |
| 🍎 **macOS** | `Maku_<version>_universal.dmg` | glissez Maku dans Applications (mpv est inclus ; macOS 11 : `brew install mpv`) |
| 🤖 **Android (téléphone, tablette, TV)** | `Maku_<version>_android.apk` | à installer une fois à la main ; les versions suivantes s'installent depuis Maku |

Le [guide d'installation](https://yanutros.github.io/maku/installer.html) détaille chaque système : Microsoft Defender,
premier lancement sur macOS, FFmpeg sous Fedora, installation sur Android TV, mises à jour. Pas encore de Flatpak : il
demanderait d'embarquer mpv dans le bac à sable et de passer la relecture de Flathub.

## ⚙️ Configurer

Au premier lancement, choisissez **Plex** (connexion par code dans le navigateur, ou sur plex.tv/link depuis une TV),
**Jellyfin** ou **Emby** (adresse, identifiant et mot de passe, ou Quick Connect). Seerr et Tracearr s'ajoutent dans
**Réglages → Services**, à la main ou avec l'invitation en QR code de l'administrateur. Avec Emby, ou Jellyfin sans le
plugin Maku, l'invitation demande ensuite l'identifiant et le mot de passe du serveur, une seule fois, sans les garder.

Tout est expliqué pas à pas dans le [guide de configuration](https://yanutros.github.io/maku/configurer.html).
L'administrateur qui ne veut pas exposer Seerr et Tracearr sur Internet installe le relais [Maku Server](server/README.md)
(image Docker `ghcr.io/yanutros/maku-server`, amd64 et arm64). Il relaie aussi Kavita, en donnant à chaque
utilisateur son propre compte Kavita.

Avec Jellyfin 12, le [plugin Maku](plugins/jellyfin/) fait la même chose depuis Jellyfin lui-même, par l'adresse du
serveur, sans Docker ni port en plus, Kavita compris ; Seerr s'y utilise sans mot de passe (dépôt à ajouter dans Jellyfin :
`https://github.com/yanutros/maku/releases/download/jellyfin-plugin/manifest.json`).

## 🛠️ Développer

```bash
npm install
npm run tauri dev
```

L'interface se recharge à chaque modification et le backend Rust est recompilé automatiquement.

**Mode démo.** `npx vite` puis `http://localhost:1420/?demo=accueil` lance l'interface dans un navigateur, sans
serveur, avec une bibliothèque fictive et des visuels générés. Vues disponibles : `accueil`, `films`,
`categories`, `series`, `serie`, `fiche`, `lecteur`, `decouvrir`, `grille`, `seerr`, `musique`, `ecoute`, `stats`, `reglages`,
`reglages-interface`, `demandes-admin` (avec `&admin` : Admin › Demandes), `telechargements` (la page Téléchargements d'un téléphone Android, avec une playlist, deux saisons et un film ; avec `&ordinateur` : celle d'un ordinateur, lue par mpv) et `vide` (l'accueil sans musique en cours). C'est ce mode qui produit les captures de cette page et du
site. `?device=phone`, `?device=tablet` ou `?device=tv` imposent l'interface du téléphone, de la tablette ou du téléviseur dans le navigateur.

**Le site.** Il est dans [`docs/`](docs/) et publié par GitHub Pages : des pages HTML statiques (`index.html`, une page par
fonctionnalité, `installer.html`, `configurer.html`, `faq.html`) qui partagent [`docs/assets/site.css`](docs/assets/site.css).
Il se tient à jour avec l'application : chaque nouvelle fonctionnalité y a sa place, sans données personnelles.

**Avant chaque commit.** `npm install` installe un hook Git ([lefthook](https://lefthook.dev), voir `lefthook.yml`) qui
passe ESLint et une recherche de secrets (clés, jetons) sur les seuls fichiers du commit, et vérifie versions, contrat avec
le Rust et langues ; avant un envoi, il vérifie aussi les types. `npm run lint` et `npm run secrets` passent les mêmes
contrôles sur tout le dépôt, comme GitHub à chaque demande de fusion. ESLint cherche des erreurs, pas un style. En
cas de besoin, `git commit --no-verify` passe outre.

**Tests de l'interface.** `npm test` ouvre Maku en mode démo avec [Playwright](https://playwright.dev) et le pilote
comme un utilisateur, sur quatre appareils simulés : ordinateur, téléviseur (flèches, OK, Retour), téléphone et
moteur de Safari (iPad, Mac). Les parcours (`tests/`) couvrent l'accueil, les fiches (série, saison, épisode),
les acteurs, le lecteur, le journal de diagnostic (un élément y est décrit sans son texte), les petits défauts (un rechargement raté garde la page affichée, la tête de lecture tenue ne saute pas, filtres et
fiches gardés par serveur et par profil), le démarrage et les rafraîchissements (bibliothèques demandées une seule fois, demandes indépendantes lancées
ensemble, Statistiques et tableau de bord à l'arrêt quand Maku n'est pas à l'écran), les Réglages du téléviseur (rubriques en onglets au-dessus d'une page en pleine largeur, bas qui entre dans la page
et haut qui revient à l'onglet), les pages du téléphone (rien ne dépasse de l'écran dans les Réglages, les onglets de l'administration tiennent sur une
ligne qui défile, « Télécharger » a la taille de ses voisins, les téléchargements sont rangés par dossier), la même
fonction d'un appareil à l'autre (rien d'invisible mais actif au tactile, Retour et Échap
qui ferment ce qui est ouvert, menu d'un titre à la TV et ailleurs, touches de lecture des télécommandes, réglages du
téléphone), les réponses qui arrivent dans le désordre (la
saison ouverte par son onglet reste celle de la page après une lecture, la bibliothèque musicale ne double pas sa
liste, la progression hors ligne repart à chaque retour du réseau), la lecture (une lecture arrêtée ou remplacée pendant l'attente du serveur ne démarre pas,
le plein écran se quitte à la fermeture de la vidéo, une session Tracearr expirée ne recharge pas l'application en
boucle), les Réglages, la barre simplifiée et les rangées (`tests/recouvrement.spec.ts` : rien de cliquable n'est recouvert par la marge
invisible d'une rangée, sur toutes les vues qui en ont ; « Personnaliser l'accueil » se clique partout, pas seulement par un coin), l'administration d'un serveur Jellyfin ou Emby (catégorie réservée à son administrateur, sans les Réglages serveur de Plex, absente au téléviseur ; redémarrer et éteindre seulement après confirmation ; message envoyé sans arrêter la lecture ; tâche lancée). Pour jouer un serveur lent ou une erreur, un test retarde ou fait
échouer une commande de la démo (`window.__demoHooks`, voir `src/lib/demo.ts`). Ils vérifient des règles tirées des bugs déjà
corrigés (fond jusqu'au bord gauche, sélection entière à l'écran et de la couleur du thème, un seul acteur
sélectionné, lignes des Réglages sans saut, plus de cases à cocher, pas de barres de défilement sur TV…) et
comparent des captures à des images de référence (`tests/images/`). Après un changement voulu de l'affichage,
`npm run test:update` met ces images à jour. Les navigateurs s'installent une fois avec
`npx playwright install chromium webkit`. Sur GitHub, les tests passent sur la branche d'essai de chaque envoi (voir
plus bas), à chaque envoi direct sur `main` et avant la
construction des paquets d'une version, sauf s'ils ont déjà réussi sur le même commit (les images de référence, prises sous Windows, n'y sont pas comparées : `npm run test:images`, sous Windows,
les compare seules). Les tests de chaque appareil y sont partagés entre deux ou trois machines, pour qu'ils tournent en même temps ; avant eux, `npm run check` vérifie les types de
l'interface (TypeScript et Svelte), où une erreur arrête l'envoi.

**Envoyer sur `main`.** `npm run envoyer` pousse le dernier commit sur une branche d'essai (`verif/…`), attend tous les
contrôles de GitHub, puis fait avancer `main` seulement s'ils sont tous verts et supprime la branche
([`scripts/envoyer.mjs`](scripts/envoyer.mjs)). Interrompu, il reprend où il en était quand on le relance. Les tests de
l'interface ne sont pas refaits à l'arrivée sur `main`. L'app Apple TV et celle de l'iPhone et de l'iPad
([`apple.yml`](.github/workflows/apple.yml)) ne sont compilées que si l'envoi touche à leur code ou à ce qu'elles
partagent, et chaque nuit où `main` a bougé.

**Tests du Rust.** Les règles qui ne dépendent ni d'un serveur ni d'un appareil ont leurs tests dans le code
(`#[cfg(test)]`) : commandes que l'interface peut envoyer à mpv, redirections suivies, jetons retirés des messages
d'erreur, écriture de la configuration, adresse d'un serveur Plex retenue seulement si c'est lui qui répond, relais
cherché en `https` d'abord et sur la seule machine du serveur, jeton envoyé au seul relais qui signe avec la clé retenue
(autre clé, pas de clé, ou réponse qui se dit « plugin » : refusé), lecture arrêtée ou remplacée pendant sa préparation qui ne lance pas mpv, progression
abandonnée quand le serveur ne répond pas, aucun jeton sur la ligne de commande de mpv, plein écran redemandé à mpv une fois le film chargé quand il a sa propre fenêtre, seul mpv accepté comme
lecteur, pochette publiée au bureau sans l'adresse du serveur, reprise d'un téléchargement (fichier d'origine ou
converti), longue file Chromecast envoyée par lots, fiche demandée une seule fois par les parties qui la veulent
en même temps, meilleure adresse Plex retenue sans attendre les moins bonnes, droit d'administration gardé cinq minutes, adresse Plex enregistrée pour le seul serveur qu'elle concerne, son et sous-titres préférés (par défaut la langue de l'interface et aucun sous-titre, langue des Réglages, « Choix du serveur », choix retenu par titre ou par série, « Aucun » qui n'affiche aucun sous-titre, piste du serveur quand la langue manque) marqués à la place de ceux du serveur pour Plex comme pour Jellyfin, début de lecture annoncé une fois à Jellyfin, administration de Jellyfin et d'Emby (droit lu dans `Policy.IsAdministrator`, lectures en cours seules gardées avec leur débit, conversion et pause, message envoyé avant l'arrêt et jamais vide, identifiant de session vérifié, adresse locale reconnue, chemins et espace disque avec le repli d'Emby, activité séparée des alertes, tâches cachées écartées, refus du serveur dit tel quel), fin de lecture renvoyée si elle n'est pas passée et titre marqué vu dans tous les cas, générique commencé compris… `cargo test` dans `src-tauri` les lance (après `npm install`, la page du téléphone
intégrant jsQR). Sur GitHub, ils passent à chaque envoi sur `main` et avant la construction des paquets d'une
version, comme ceux de Maku Server (`cargo test` dans `server` : jeton vérifié auprès de Plex, de Jellyfin et d'Emby,
chacun à sa façon, gardé ensuite ; serveur ou service injoignable ; envoi trop gros ; chemins hors de l'API ;
redirection rendue telle quelle ; avec `MAKU_KEY`, signature du nombre envoyé par Maku, que les deux programmes
calculent de la même façon ; Kavita : propriétaire reconnu par plex.tv ou l'administrateur Jellyfin, ami Plex reconnu par son compte plex.tv (le jeton d'un serveur partagé n'ouvrant pas plex.tv) et seulement s'il a ce serveur, compte créé,
ouvert puis retiré, retenu sur disque, images ouvertes aux seules clés vues). `cargo clippy` y passe aussi, dans les deux, sans aucun signalement.

**Vidéo dans Maku sous Linux.** `tests/linux.spec.ts` vérifie que le réglage n'est proposé que sous Linux, et que la
fenêtre passe en plein écran et au premier plan quand l'image s'affiche, pas avant, et jamais sans le réglage. Les
tests du Rust couvrent la lecture du réglage au démarrage et la ligne de commande de mpv dans ce mode. Pour le film
dessiné par libmpv, ils vérifient les réglages qu'elle reçoit (ceux du programme mpv, sans ce qui touche à sa fenêtre,
la liste attendue après le démarrage, aucun jeton hors du fichier privé), le refus de tout argument qui n'est pas une
option, et les cas où Maku garde la fenêtre de mpv. Le résultat à l'écran, lui, dépend du bureau et ne se vérifie que
sur une machine Linux.

**Pistes préférées.** `tests/pistes.spec.ts` vérifie que Réglages → Lecteur garde la langue du son et les sous-titres
choisis (et les retire quand on revient au choix du serveur), et qu'une piste choisie dans le lecteur ou sur la fiche
est confiée à Maku pour ce titre.

**Réglages des sous-titres.** `tests/reglages-sous-titres.spec.ts` vérifie que la couleur, la position, la taille et le
décalage partent au lecteur (mpv et Android) et sont gardés, que le décalage est propre à chaque sous-titre, que ce que la
piste ne permet pas est grisé avec sa raison (image, ASS, vidéo convertie), et que la synchronisation automatique de Plex
est essayée avant de relancer la vidéo, un refus du serveur étant dit. Les tests du Rust couvrent `autoAdjustSubtitle`,
demandé pour la seule piste affichée, si le serveur la dit `canAutoSync`.

**Sous-titres cherchés en ligne.** `tests/sous-titres-en-ligne.spec.ts` vérifie, sur ordinateur, téléphone et
téléviseur (à la télécommande), que « Rechercher des sous-titres… » propose le nom du fichier et la langue de
l'interface, cherche dans la langue choisie, montre le nombre de téléchargements, ajoute le sous-titre choisi puis
relance la vidéo au même endroit avec cette piste (choix retenu pour le titre), qu'une lettre tapée ne commande pas le
film, que Jellyfin et Emby n'ont pas de champ de texte, et que l'entrée manque sans le droit d'ajouter des
sous-titres. Les tests du Rust (faux serveurs) couvrent les appels à Plex, Jellyfin et Emby, la piste ajoutée retrouvée
dans la fiche relue (renumérotée ou non) et l'attente bornée.

**Sécurité de la page.** `tests/securite.spec.ts` sert la page avec la CSP de `src-tauri/tauri.conf.json` : aucune vue
de la démo n'y perd rien, les images et les médias d'un serveur quelconque passent, la bande-annonce s'affiche dans
son cadre ; un script glissé dans la page, un script ou un cadre d'un autre site et une requête vers un autre hôte
sont refusés. Il vérifie aussi que la page présente sa clé au pont Android avant tout autre appel, la joint à chacun
et la retrouve après un rechargement. `node --test tests/pont.test.mjs` relit `MainActivity.kt` : aucune méthode du
pont n'agit sans avoir demandé cette clé.

**Contrat entre l'interface et le Rust.** `node --test tests/contrat.test.mjs` vérifie que chaque commande appelée par
l'interface existe côté Rust, que le mode démo n'en simule aucune qui n'existe pas, et qu'aucune commande du Rust n'est
restée sans appel. Le mode démo répond `null` à une commande inconnue : sans ce contrôle, une commande mal nommée
passerait tous les tests de l'interface. Sur GitHub, il passe avec eux.

**Tests du lecteur Android.** Les règles du lecteur vidéo natif sont à part, dans `PlaybackRules.kt` : vidéo
figée (prête, en lecture, avec de l'avance, mais immobile 5 s ; reprise ou saut ensuite), son envoyé tel quel à
l'ampli, format de l'image à l'écran, type des sous-titres externes, erreurs qui demandent la conversion,
numérotation des pistes et mémoire des formats de l'ampli au démarrage de la TV. S'y ajoutent les commandes
acceptées par le service de musique (`MediaActions`) : lecture, pause, suivant, précédent, arrêt et position, rien
d'autre, même envoyé par une autre application ; les applications qui peuvent y faire jouer la bibliothèque ; ce que
la page peut demander à l'appareil (`BridgeRules` : nom d'une image partagée, APK à installer) ; ce que le journal
de diagnostic retire de chaque ligne (`DiagClean`) ; quand l'écran reste allumé (`keepsScreenOn` : pendant la lecture,
pas en pause) ; Maku qui ne répond plus (`HangWatch` : fil principal ou fil du journal sans réponse depuis 5 s, une
application gelée par la veille de la TV n'en étant pas un) ; l'ordre des décodeurs vidéo (`softwareFirst` : MPEG-4 Part 2, DivX et
Xvid, au décodeur logiciel d'Android avant celui de la puce) ; la mémoire de l'appareil qui s'effondre pendant une vidéo (`MemoryGuard` :
moins de 200 Mo libres après 200 Mo perdus en une minute, Maku restant stable, hors mise en route du décodeur) ; et la mémoire tampon du lecteur d'après la mémoire accordée à Maku (`videoBufferBytes`). La musique de Jellyfin et d'Emby pour la voiture (`JellyfinMusic`) est vérifiée contre un faux serveur : une ou plusieurs bibliothèques, albums, artistes, playlists, file d'attente et morceau choisi, lecture aléatoire, recherche vocale (artiste puis album puis morceau), fichier d'origine et pochette réduite, les trois en-têtes du jeton, et la progression envoyée au serveur (début, avancement, pause, fin du morceau précédent au changement). Des tests ordinaires
(`src-tauri/gen/android/app/src/test/`) les vérifient sans appareil : dans `src-tauri/gen/android`,
`./gradlew :app:testUniversalDebugUnitTest`, après une première construction de l'APK (Tauri y génère des
fichiers du projet). Sur GitHub, ils passent à chaque envoi sur `main`, après la construction de l'APK.

**iPad (essai).** Une app iPad se compile seulement sur un Mac : la construction « iPad (essai) » de l'onglet
Actions la produit sur un Mac de GitHub, sans signature (`Maku-ipad.ipa`, joint à l'exécution). Un outil comme
Sideloadly la signe avec un compte Apple en l'installant ; avec un compte gratuit, elle est à réinstaller tous les
7 jours. Les vidéos sont lues telles quelles par [AetherEngine](https://github.com/superuser404notfound/AetherEngine), derrière
la page : le serveur ne convertit jamais rien, et un fichier illisible affiche une erreur au lieu d'être converti. Le
lecteur est dans `src-tauri/ios/` (projet Xcode : `project.yml`), son pont dans `src/lib/iosBridge.ts`. L'icône de l'app vient de `src-tauri/icons/ios.png`, un
carré plein qu'iPadOS arrondit lui-même (voir `docs/logo-ios.html`).

**Apple TV (essai).** L'Apple TV n'a pas de moteur web : l'app de `apple-tv/` a ses propres écrans en SwiftUI, le même
lecteur (AetherEngine, sans conversion) et le même code Rust que les autres versions pour parler aux serveurs
(`src-tauri/src/tv_core.rs`). Elle a l'accueil, les bibliothèques, la recherche, la musique (file, aléatoire, répétition,
morceau suivant préparé d'avance), le mode qui réunit plusieurs serveurs (`tv_unified.rs`), et, quand les services sont là
(`tv_services.rs`), Découvrir avec les demandes Seerr, le calendrier et les statistiques. Pas encore : les paroles, les
livres, le hors ligne. Il faut un Mac avec Xcode, [XcodeGen](https://github.com/yonaskolb/XcodeGen) et Rust
stable avec `rustup target add aarch64-apple-tvos` : `cd apple-tv && xcodegen generate`, puis ouvrir
`MakuTV.xcodeproj`. Le simulateur d'un Mac Intel demande aussi `rustup component add rust-src`. Tests :
`cargo test --manifest-path apple-tv/core/Cargo.toml`, et ceux de `apple-tv/Tests` dans Xcode.

Sur GitHub, [`.github/workflows/apple.yml`](.github/workflows/apple.yml) compile sur un Mac l'app Apple TV et celle de
l'iPhone et de l'iPad pour un vrai appareil, et lance leurs tests Swift au simulateur, à chaque envoi sur `main` et
pour chaque demande de fusion (sauf quand seuls le README, le site, Maku Server ou le plugin Jellyfin changent).

### Compiler soi-même

Il faut [Rust](https://rustup.rs) et [Node.js](https://nodejs.org), plus :

- **Windows** : les [Visual Studio Build Tools](https://visualstudio.microsoft.com/fr/visual-cpp-build-tools/)
  (charge de travail « Développement Desktop en C++ ») ;
- **Fedora** : `sudo dnf install webkit2gtk4.1-devel openssl-devel librsvg2-devel` et le groupe
  `sudo dnf group install c-development` ;
- **Debian / Ubuntu** : `sudo apt install libwebkit2gtk-4.1-dev build-essential librsvg2-dev libssl-dev` ;
- **macOS** : les outils en ligne de commande Xcode (`xcode-select --install`).

```bash
git clone https://github.com/yanutros/maku.git
cd maku
npm install
npm run tauri build
```

Les paquets sont créés dans `src-tauri/target/release/bundle/` (sous-dossiers `nsis`, `msi`, `rpm`, `deb`,
`appimage` ou `dmg` selon le système).

Sous Windows, `scripts/fetch-mpv.mjs` télécharge d'abord une version épinglée de mpv
([mpv-winbuild-cmake](https://github.com/shinchiro/mpv-winbuild-cmake)), vérifiée par son empreinte SHA-256,
dans `src-tauri/mpv-win/` (ignoré par git) : l'installeur la dépose dans `Maku\mpv\`, où Maku la trouve. Un
chemin de mpv indiqué dans **Réglages → Lecteur** reste prioritaire.

**Android.** Il faut en plus le JDK 17, le SDK Android (plateforme 37, build-tools, platform-tools) et le NDK,
avec les variables `JAVA_HOME`, `ANDROID_HOME` et `NDK_HOME`, ainsi que les cibles Rust
(`rustup target add aarch64-linux-android armv7-linux-androideabi`). Sous Windows, le **mode développeur** doit
être activé (Tauri crée des liens symboliques). Le projet Android est versionné dans `src-tauri/gen/android`.

```bash
npx tauri android build --apk --target aarch64 --target armv7
```

L'APK universel est créé dans `src-tauri/gen/android/app/build/outputs/apk/universal/release/`. Pour le signer,
placez un fichier `src-tauri/gen/android/keystore.properties` (ignoré par git) contenant `storeFile`,
`password` et `keyAlias` ; sans lui, l'APK n'est pas signé et Android refuse de l'installer.

Sur GitHub, [`.github/workflows/android.yml`](.github/workflows/android.yml) construit le même APK à chaque envoi
sur `main` (et pour chaque demande de fusion), sauf quand seuls le README ou le site (`docs/`) changent : un problème de compilation Android (Rust, Kotlin, SDK, licences)
se voit tout de suite, et non le jour d'une version. Faute de clé, cet APK n'est pas signé : il est joint à
l'exécution pour vérification, pas pour être installé. Les tests du lecteur natif y passent ensuite (voir
« Tests du lecteur Android » plus haut).

### Publier une version

Le workflow [`.github/workflows/paquets.yml`](.github/workflows/paquets.yml) construit les paquets des trois
systèmes en même temps, sur GitHub Actions, et les joint à une version en brouillon. Les tests ne sont pas refaits s'ils
ont déjà tous réussi sur ce commit précis. Il se lance en poussant une étiquette
(`git tag v0.2.0 && git push origin v0.2.0`, après avoir mis à jour la version dans `package.json`,
`src-tauri/Cargo.toml` et `src-tauri/tauri.conf.json`, ainsi que `server/Cargo.toml`) ou à la main depuis l'onglet
**Actions**. La même étiquette publie l'image Docker de Maku Server ([`.github/workflows/serveur.yml`](.github/workflows/serveur.yml)).

[`scripts/check-version.mjs`](scripts/check-version.mjs) vérifie que ces quatre fichiers portent le même numéro, et
qu'il vaut l'étiquette poussée : les deux workflows s'arrêtent sinon, plutôt que de sortir des paquets d'un autre
numéro ou d'écraser l'image de la version précédente (`node scripts/check-version.mjs v0.2.0` pour le vérifier avant
de pousser). Dans tous les workflows, chaque action est épinglée par l'empreinte de son commit (l'étiquette est en
commentaire) : la mettre à jour se fait en changeant cette empreinte. Seuls les jobs qui joignent des paquets à une
version ont le droit d'y écrire.

Sous Windows, `plexr.exe` est signé avant d'être empaqueté, puis l'installeur NSIS et le MSI le sont à leur tour,
par [SignPath](https://signpath.io) : le workflow attend que chacune des deux demandes de signature soit approuvée
dans SignPath (voir [Signature du code](#-signature-du-code)). Il lui faut le secret `SIGNPATH_API_TOKEN` et les
variables de dépôt `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG` et `SIGNPATH_POLICY_SLUG` ; les
configurations d'artefact à déclarer dans SignPath (`exe` et `installeurs`) sont dans
[`.signpath/artifact-configurations/`](.signpath/artifact-configurations). Sans ces variables, les paquets
Windows sont construits sans signature.

Le même job construit aussi le paquet MSIX du Microsoft Store ([`scripts/build-msix.ps1`](scripts/build-msix.ps1),
manifeste dans [`src-tauri/msix/`](src-tauri/msix/AppxManifest.xml)) et le joint à l'exécution, et non à la version :
non signé, il ne s'installerait pas. Le script y
ajoute les icônes « sans plaque » de la barre des tâches (toutes les tailles, thèmes sombre et clair) et leur index
`resources.pri` : sans elles, Windows pose l'icône réduite sur une plaque de couleur. Il refuse d'emballer un `plexr.exe` qui ne serait
pas à la version du projet (compilation précédente restée dans `target/release`).

À la publication, [`.github/workflows/microsoft.yml`](.github/workflows/microsoft.yml) envoie ce paquet au Store
([`scripts/submit-microsoft.mjs`](scripts/submit-microsoft.mjs)), qui le certifie, le signe puis met les PC à jour. Il lui
faut les secrets `AZURE_AD_TENANT_ID`, `AZURE_AD_APPLICATION_CLIENT_ID` et `AZURE_AD_APPLICATION_SECRET`, ceux d'une
application Microsoft Entra ajoutée à l'Espace partenaires avec le rôle Gestionnaire (sa clé expire : à renouveler dans
Microsoft Entra). Une soumission déjà en cours n'est pas touchée : une fois celle-ci publiée, relancez le workflow depuis
l'onglet **Actions**. Une soumission envoyée ainsi ne se modifie pas dans l'Espace partenaires. Les nouveautés viennent
de [`scripts/microsoft-nouveautes.json`](scripts/microsoft-nouveautes.json), à réécrire à chaque version (un test le
rappelle).

L'APK Android est compilé et signé sur l'ordinateur du mainteneur (la clé de signature ne quitte pas sa
machine), puis ajouté à la version avec `gh release upload`.

La version Google Play est un `.aab` construit par [`scripts/build-play.ps1`](scripts/build-play.ps1), signé avec la
même clé (clé d'importation ; Google signe ensuite l'app). Google Play interdit qu'une app se mette à jour seule :
elle est construite avec `MAKU_PLAY` (mise à jour intégrée désactivée) et sans la permission
`REQUEST_INSTALL_PACKAGES`. Comme celle du Microsoft Store, elle n'affiche pas non plus le lien de dons Ko-fi, que les
règles des magasins n'autorisent pas. Le script produit `src-tauri/target/Maku_<version>_play.aab`, à joindre à la version
avant de la publier. À la publication, [`.github/workflows/google.yml`](.github/workflows/google.yml) le met en production
([`scripts/submit-google.mjs`](scripts/submit-google.mjs)), après l'examen de Google. Aucune clé n'est gardée : Google fait
confiance à ce seul workflow de ce dépôt (fédération d'identité de charge de travail) et lui prête un compte de service,
invité dans la Play Console pour publier Maku. Il lui faut trois variables de dépôt : `GOOGLE_PLAY_PACKAGE` (l'identifiant
de l'application ; sans elle, rien n'est envoyé), `GOOGLE_PLAY_PROVIDER` et `GOOGLE_PLAY_SERVICE_ACCOUNT`. Lancé à la main
avec « essai », il vérifie l'accès sans rien envoyer. Un examen en cours n'est pas annulé : relancez alors le workflow
depuis l'onglet **Actions**. Les nouveautés sont celles d'Amazon (voir plus bas), limitées à 500 caractères par langue.

La version Amazon Appstore (Fire TV) est la même, en `.apk` : `scripts/build-play.ps1 -Apk` produit
`src-tauri/target/Maku_<version>_amazon.apk`, à joindre à la version avant de la publier. À la publication,
[`.github/workflows/amazon.yml`](.github/workflows/amazon.yml) l'envoie à Amazon
([`scripts/submit-amazon.mjs`](scripts/submit-amazon.mjs)), qui la valide puis met les Fire TV à jour. Il lui faut la
variable de dépôt `AMAZON_APP_ID` (sans elle, rien n'est envoyé) et les secrets `AMAZON_CLIENT_ID` et
`AMAZON_CLIENT_SECRET`, ceux d'un profil de sécurité rattaché à l'App Submission API dans la console Amazon. Amazon
refuse un envoi tant qu'il valide la version précédente : relancez alors le workflow depuis l'onglet **Actions**. Les
nouveautés affichées sur la fiche Amazon viennent de [`scripts/amazon-nouveautes.json`](scripts/amazon-nouveautes.json),
à réécrire à chaque version (un test le rappelle) ; une langue absente du fichier reçoit le texte anglais.

### 🌍 Traductions

Les textes sont dans des fichiers JSON au format **i18next** (le même que [Tracearr](https://github.com/connorgallopo/Tracearr),
compatible Crowdin), un par langue :

- `src/locales/<langue>.json` : l'interface ;
- `src-tauri/locales/<langue>.json` : les messages du backend et la page du téléphone (invitations).

Clés imbriquées, variables `{{nom}}`, pluriels en `_one` / `_other` ; une clé absente se rabat sur l'anglais,
puis le français. Dans le code : `t("settings.interface.color")` côté interface (`src/lib/i18n.ts`),
`tr("seerr.unreachable")` côté Rust (`src-tauri/src/i18n.rs`).

**Ajouter une langue** : copiez `en.json` dans les deux dossiers sous le code de la langue (`it.json`…),
traduisez les valeurs sans toucher aux clés ni aux `{{variables}}`, puis déclarez-la dans `LANGUAGES`
(`src/lib/i18n.ts`) et `LOCALES` (`src-tauri/src/i18n.rs`). Les propositions de traduction sont les bienvenues.

### 🏗️ Architecture

| Fichier | Rôle |
| --- | --- |
| `src-tauri/src/plex.rs` | plex.tv (PIN, serveurs) et API du serveur Plex : bibliothèques, rangées, genres, musique |
| `src-tauri/src/player.rs` | mpv incrusté dans la fenêtre (`--wid`, sous la page web transparente) ou en audio seul, piloté par son IPC JSON ; la progression part vers le serveur à côté du suivi de mpv, pour qu'un serveur lent ne gèle ni la barre de lecture ni les commandes |
| `src-tauri/src/libmpv.rs` | Linux : le film dans la fenêtre de Maku. La bibliothèque de mpv (libmpv), chargée à l'exécution, dessine par son API de rendu OpenGL dans une zone GTK glissée sous la page web ; elle ouvre le même canal JSON que le programme mpv, et le suivi de `player.rs` ne change pas |
| `src-tauri/src/seerr.rs` | Seerr : connexion Plex ou Jellyfin, découverte, fiches détaillées, demandes, et leur gestion par l'administrateur (liste, validation, modification, suppression), téléchargements en cours, signalements |
| `src/components/YearStats.svelte`, `src/components/RankPanel.svelte` (classement entier), `src/lib/yearStats.ts` | Mes statistiques › Mon année : la rétrospective. Tracearr ne classe que les 30 derniers jours : `tracearr_year` lit l'historique de l'année, mois par mois, et `yearStats.ts` calcule. L'historique rend toutes les lectures du serveur au propriétaire : ses comptes y sont toujours nommés, et sans eux rien n'est demandé |
| `src/components/EmptyPage.svelte`, `src/components/Figure.svelte` | Pages vides (recherche, téléchargements, statistiques à relier, serveur injoignable) : un dessin au trait qui répond à la souris |
| `src/components/LiveIcon.svelte`, `src/lib/glide.ts` | Menu de gauche sur ordinateur : les icônes font un geste sous la souris, et la pastille de la page ouverte glisse jusqu'à la nouvelle |
| `src-tauri/src/tracearr.rs` | Tracearr : connexion Plex, Jellyfin (Quick Connect validé par Maku ; champ `codeSignIn` depuis Tracearr 3.3, `quickConnect` avant) ou Emby (identifiant et mot de passe, Tracearr 3.3 et suivants, jamais gardés), et tableau de bord personnel : lectures du seul serveur ouvert (`serverId`), sauf pour un compte fusionné dans Tracearr (comptes sur plusieurs serveurs, lus dans `/auth/me` pour un membre et dans `/users` pour le propriétaire ou un administrateur), qui compte tous ses comptes, serveur archivé compris ; affiches d'un autre serveur cherchées dans la bibliothèque ouverte. Tests : faux Tracearr |
| `src-tauri/src/kavita.rs`, `src/lib/books.svelte.ts`, `src/views/BookLibrary.svelte`, `src/views/BookSearch.svelte` (recherche au téléphone, ouverte par la loupe de l'en-tête), `src/views/BookSeries.svelte`, `src/components/BookReader.svelte`, `src/components/EpubReader.svelte` | Kavita : clé d'API du compte de l'utilisateur (en-tête `x-api-key`, rangée par serveur comme Seerr et Tracearr), bibliothèques ajoutées à celles du serveur (clé `kavita:<numéro>`, pas au téléviseur ni sur l'accueil), séries, volumes et chapitres, lecteur d'images (PDF compris, pages servies en images par Kavita ; double page appariée comme Kavita d'après les pages en largeur qu'il relève, zoom, mode largeur ; sens, pages et ajustement retenus par bibliothèque Kavita ; nom du chapitre sans répéter celui de la série), lecteur EPUB (HTML de chaque section préparé par Kavita, adresses des images rendues absolues côté Rust, affiché nettoyé dans un shadow DOM, en colonnes coupées au bord du texte, avec la même marge à gauche et à droite, ou en défilement ; taille du texte qui l'emporte sur celle du livre ; thème, taille et mise en page retenus par bibliothèque, endroit dans la section gardé sur l'appareil), progression envoyée à Kavita. Tests : `kavita.rs` (faux Kavita) et `tests/livres.spec.ts` |
| `src-tauri/src/commands/books.rs`, `src/lib/bookAccess.svelte.ts`, `src/components/BookGrants.svelte` | Kavita par Maku Server : clé du compte de l'utilisateur demandée au relais au démarrage (celui de Seerr, de Tracearr, ou trouvé sur le réseau local ; accès retiré oublié), jeton du serveur joint aux appels ; un interrupteur par bibliothèque Kavita dans la fiche de chaque compte (Dashboard → Utilisateurs), pour le propriétaire du serveur, quel qu'il soit |
| `server/src/calendar.rs`, `src-tauri/src/commands/calendar.rs`, `src/lib/calendar.ts`, `src/views/Calendar.svelte` | calendrier des sorties : Maku Server interroge le calendrier de Radarr et de Sonarr avec leurs clés (qui ne le quittent pas) et rend une liste réduite, gardée cinq minutes ; avec Jellyfin, le plugin Maku fait de même (`plugins/jellyfin/…/Relay/Calendar.cs`, même route, jeton Jellyfin) ; l'application la demande au relais du serveur (`/maku/calendar`, jeton du serveur), sondé au démarrage pour faire apparaître l'entrée du menu ; la page (semaine en sept colonnes à l'ordinateur et au téléviseur, où, à l'ordinateur, seule la première sortie du jour est une affiche et les suivantes des lignes, avec bascule au mois en grille d'affiches ; sur ordinateur, la date, Semaine / Mois et le filtre prennent la barre du haut, sans retour ni recherche ; au téléviseur, les flèches passent d'une semaine à l'autre ; mois en grille et liste au téléphone) range les sorties par jour dans le fuseau de l'appareil, réunit en une carte les épisodes d'une même saison sortis le même jour, et marque nouvelle série, nouvelle saison et finals. Tests : `server/src/tests_calendar.rs`, `CalendarTests.cs` du plugin, `tests/calendrier.spec.ts` |
| `src-tauri/src/commands/upcoming.rs`, `src/lib/upcoming.ts`, `src/views/item/SeasonEpisodes.svelte` | saison en cours : les épisodes pas encore sortis à la suite de ceux du serveur, avec leur date. La saison vient de TMDB (clé de l'utilisateur, sinon Seerr), à défaut des épisodes manquants que Jellyfin ou Emby connaît ; le calendrier de Sonarr y ajoute l'heure, si les deux dates sont à deux jours près. Tests : `tests/episodes-a-venir.spec.ts` |
| `server/src/remote.rs`, `src-tauri/src/commands/remote.rs`, `src/lib/remoteLink.svelte.ts`, `src/lib/player/remote.svelte.ts` | musique entre appareils : chacun annonce à Maku Server ce qu'il joue et attend (requête longue) ce que font les autres du même compte ; le lecteur reflète la musique d'un autre appareil, ses commandes partent vers lui, et la file se reprend d'un côté ou de l'autre au même endroit |
| `src-tauri/src/maku_server.rs` | relais Maku Server : recherche sur la machine du serveur, vérification (`/maku/info`, signature du relais s'il a une clé, retenue par serveur dans la configuration) et jeton joint aux appels |
| `src-tauri/src/tracks.rs`, `src/lib/trackPrefs.ts` | son et sous-titres préférés : la langue du son et les sous-titres choisis dans Réglages → Lecteur, et le choix fait sur un titre (dans le lecteur ou sur sa fiche), retenu par titre ou par série dans la configuration. Le Rust déplace la marque « piste choisie » du serveur là où il lit une fiche : la fiche, le lecteur et la conversion suivent |
| `src/lib/player/subtitles.svelte.ts`, `src/components/SubtitleStyle.svelte` | réglages des sous-titres pendant la lecture : couleur, position, taille, décalage (gardés sur l'appareil, sans droit particulier) et synchronisation automatique de Plex. Envoyés à mpv (`sub-color`, `sub-align-y`, `sub-scale`, `sub-delay`) ou au lecteur d'Android, de l'iPhone et de l'iPad (`subStyle`, `subDelay` : NativeVideo.kt, SubtitleOverlay.swift) ; pendant une conversion de Plex, la taille part avec la demande (`subtitleSize`) |
| `src-tauri/src/subtitles.rs`, `src-tauri/src/commands/subtitles.rs`, `src/components/SubtitleSearch.svelte`, `src/lib/subtitleSearch.ts` | sous-titres cherchés en ligne pendant la lecture. Plex : `GET /library/metadata/{id}/subtitles` (langue en deux lettres, nom du fichier en texte, téléchargements dans `score`) puis `PUT …/subtitles?key=…`, ouvert aux amis du serveur. Jellyfin et Emby : `GET /Items/{id}/RemoteSearch/Subtitles/{langue}` (trois lettres, `pt-br` pour le Brésil, `MediaSourceId` qu'Emby exige) puis `POST …/{subtitleId}`, pour l'administrateur ou le compte qui a `EnableSubtitleManagement` (Jellyfin) ou `EnableSubtitleDownloading` (Emby). La fiche est relue jusqu'à voir la nouvelle piste (Plex télécharge après avoir répondu, Jellyfin relit le titre en arrière-plan ; Emby donne `NewIndex`), puis la vidéo repart avec elle |
| `src/lib/androidBridge.ts` | pont Android : la page tire une clé, la présente à Android avant tout, et la joint à chaque appel (`window.PlexrDevice`) ; un cadre d'un autre site, à qui Android montre le même objet, n'en obtient rien |
| `plugins/jellyfin/` | plugin Maku pour Jellyfin 12 (C#, .NET 10) : relais de Seerr (clé d'API, au nom du compte Seerr de chaque utilisateur, retrouvé par son identifiant Jellyfin ou lié à la main ; jeton CSRF de Seerr géré) et de Tracearr (cookies de session) à l'adresse du serveur (`/Maku/…`), `/Maku/maku/info` pour que Maku le reconnaisse, page de réglages ; tests xUnit des règles du relais et du compte Seerr sous lequel agit chaque utilisateur (lien choisi par l'administrateur, compte importé, aucun compte). Compilé par `.github/workflows/plugin-jellyfin.yml` ; un tag `jellyfin-v1.2.3` publie le catalogue Jellyfin (version GitHub `jellyfin-plugin`), construit par `plugins/jellyfin/catalogue.mjs` : les versions précédentes y sont gardées, et un ancien catalogue introuvable ou illisible arrête la publication au lieu d'être remplacé (`node --test plugins/jellyfin/catalogue.test.mjs`) |
| `server/` | Maku Server, le relais lui-même (Rust, axum) : vérification du jeton auprès de Plex, Jellyfin ou Emby, transmission de l'API de Seerr, de Tracearr et de Kavita, preuve de son identité (`MAKU_KEY`, `proof.rs`), comptes Kavita par utilisateur (`kavita.rs`, retenus dans `/data`) ; image Docker |
| `src/views/MusicDetail.svelte` | page d'un artiste ou d'un album ; pour un artiste, `artist_extras` donne ses titres populaires et ses proches. Plex ne range pas les singles parmi les « enfants » d'un artiste : `children` les demande à la bibliothèque |
| `src/lib/quality.ts`, `src/lib/quality.svelte.ts`, `src/components/QualityBadge.svelte` | note de qualité audio des titres (administrateur, sauf à la télé), dans « Voir les informations » et, si le réglage d'interface est mis, sur chaque titre : le barème, puis les demandes `audio_formats` groupées pour les seuls titres proches de l'écran et gardées dix minutes |
| `src/components/FloatingPlayer.svelte`, `src/lib/floatPlayer.svelte.ts` | lecteur de musique flottant (sauf à la télé) : la barre de musique, tirée hors de sa place, devient une carte posée où l'on veut ; geste, place gardée en proportion de la fenêtre et retour en barre. La progression (`MusicSeek.svelte`), la file et les raccourcis du clavier (`MusicQueue.svelte`) servent aux deux |
| `src/components/MiniPlayer.svelte`, `src/components/MiniQueue.svelte`, `src/lib/miniPlayer.svelte.ts`, `src-tauri/src/commands/mini.rs` | mini lecteur (Windows) : la fenêtre de Maku elle-même devient une petite fenêtre sans cadre, toujours devant, avec la pochette (et, dépliée dessous, la file et les playlists) ou la vidéo ; la lecture ne s'arrête pas, mpv dessinant dans cette fenêtre. Rust tient la taille, la place sur les écrans, les proportions pendant qu'on tire un bord (`WM_SIZING`) et la fenêtre à rendre |
| `src/lib/veil.ts` | Windows : la fenêtre change de taille cachée (mini lecteur, sortie du plein écran d'une vidéo ou d'un livre) et ne se montre qu'une fois la page redessinée ; `mini_veil` (`mini.rs`) la rend visible d'elle-même si la page ne répond plus |
| `src/components/TrackLink.svelte`, `src/lib/trackPages.ts` | du titre à son album, du nom à la page de l'artiste : dans les listes sur ordinateur (le reste de la ligne lance le titre), et depuis la barre de musique et l'écran de lecture, dont le bouton « ⋮ » ouvre aussi `CardMenu.svelte` pour le titre en cours |
| `src-tauri/src/plex_admin.rs`, `src/components/FixMatchDialog.svelte` | administration : édition des métadonnées, images, association d'un film, d'une série, d'un artiste ou d'un album (« Corriger l'association » : titres proposés par l'agent de Plex ou recherche par titre, année et artiste ; « Dissocier »), image d'un morceau copiée comme pochette d'album ; albums sans pochette illustrés par leur premier morceau (`fill_album_posters`, plex.rs). Droit d'administration redemandé quand plex.tv ne répond pas au lancement (`tests/musique-gestion.spec.ts`), réglages et lectures du serveur |
| `src-tauri/src/net.rs` | règles de redirection des clients HTTP : même machine pour les serveurs, domaines GitHub pour les mises à jour ; jetons retirés des messages d'erreur (`redact`, appliqué à toute erreur rendue à l'interface) ; images du serveur chargées par Maku quand la page n'y arrive pas (`fetch_server_image`, limitée au serveur en cours, à son chemin et aux images ; protocole `makuimg`) ; genre d'adresse du serveur décrit pour le journal sans l'hôte (`describe_route`) |
| `src-tauri/src/update.rs` | dernière version sur GitHub, paquet adapté à l'appareil, téléchargement et installation |
| `src-tauri/src/relay.rs`, `relay.html`, `relay-login.html`, `relay-tmdb.html` | relais du téléphone : petite page servie sur le réseau local, pour l'invitation (lecture du QR code avec jsQR), la clé TMDB ou la connexion Jellyfin / Emby d'un téléviseur |
| `src-tauri/src/lib.rs`, `src-tauri/src/commands/` | état de l'application et démarrage (`lib.rs`) ; commandes Tauri rangées par domaine : comptes, bibliothèques, actions sur un titre, lecture, Chromecast, téléchargements, Seerr, Tracearr, administration… |
| `src-tauri/src/media.rs` | couche commune aux serveurs : Plex (`plex.rs`) ou Jellyfin et Emby (`jellyfin.rs`), vus de la même façon par l'interface |
| `src-tauri/src/unified/`, `src-tauri/src/commands/unified.rs`, `src/lib/unified.ts`, `src/views/settings/UnifiedSettings.svelte` | mode unifié (désactivé par défaut) : tous les serveurs vus comme un seul. Demandes envoyées à tous en même temps, sans attendre plus de trois secondes ceux qui tardent ; un serveur muet est laissé de côté puis rappelé (`mod.rs`). Copies d'un même titre reconnues par leurs identifiants externes, sinon par le nom et l'année, jamais deux titres d'une même bibliothèque (`merge.rs`) ; listes communes (`index.rs`) ; saisons et épisodes complétés, lecture reprise sur une autre copie si un serveur tombe, état « vu » envoyé à toutes (`titles.rs`). Chaque identifiant porte la marque de son serveur (`1a2b3c4d~4567`). Démo : `&unifie` (`src/lib/demoUnified.ts`) ; tests : faux serveurs (`unified/tests.rs`) et `tests/mode-unifie.spec.ts` |
| `src/views/` | pages : accueil, bibliothèques, fiches, musique, découverte, statistiques, réglages ; les rubriques des réglages sont dans `src/views/settings/` (styles communs dans `settings.css` ; les groupes d'Interface et de Services, `Fold.svelte`, se replient au téléphone ; leurs boutons, `ActionButton.svelte`, deviennent au téléphone des icônes rondes sur la ligne de ce qu'ils règlent), les panneaux, épisodes et distribution d'une fiche dans `src/views/item/` |
| `src/components/` | bandeau, cartes, lecteur vidéo, barre de musique… |
| `src/lib/demo.ts` | mode démo (bibliothèque fictive) |
| `src/components/TitleLogo.svelte`, `src/lib/logos.ts` | logos des titres : serveur, service en ligne de Plex, sinon le titre en texte |
| `src/lib/i18n.ts`, `src/locales/`, `src-tauri/src/i18n.rs`, `src-tauri/locales/` | traductions (voir ci-dessus) |
| `src/lib/theme.ts`, `src-tauri/icons/themes/` | couleurs de l'interface (une par serveur) et icônes assorties, fonds au choix (`data-background`, nuances dans `src/app.css`), style classique ou en verre (`src/lib/look.svelte.ts`, matière commune dans `src/glass.css`, page courbée derrière les vitres de l'ordinateur et de la tablette par `src/lib/glassBend.ts` ; le liseré net et lumineux des bords s'inspire de [liquid-glass](https://github.com/archisvaze/liquid-glass), licence MIT) ; `docs/logo.html?theme=…` et `docs/tv-banner.html?theme=…` les produisent |
| `src/lib/prefs.ts` | préférences de l'interface (`plexr.*`, `maku.*` du stockage du navigateur) recopiées dans `config.json` (`ui`) et remises au démarrage, avant le chargement des modules qui les lisent : elles survivent à un stockage vidé ou non écrit à temps |
| `src/lib/imageRescue.ts` | images du serveur que la page n'arrive pas à charger (certificat refusé ou adresse introuvable pour la WebView d'un vieux téléviseur) : à la première image manquante, Maku essaie de la charger lui-même ; s'il y arrive, les images de ce serveur passent par lui (protocole `makuimg`), celles déjà affichées, les fonds posés en CSS et les réponses suivantes (`rescueImages`, appelée par `api.ts`), et ce choix est retenu ; le journal de diagnostic note le genre d'adresse du serveur et ce qui s'est passé (`tests/images-secours.spec.ts`) |
| `src/lib/titleAdmin.ts`, `src/components/DeleteTitle.svelte`, `src/components/SharePlaylist.svelte`, `src-tauri/src/playlist_share.rs` | menu « ⋮ » de la musique : supprimer un morceau ou un album (administrateur ; fichiers effacés du disque, après confirmation) ou une playlist (ses titres restent) ; « Accorder l'accès » à une playlist Plex par plex.tv (`/api/v2/shared_items`), réservé au propriétaire du serveur : amis à cocher, invitation par e-mail, retrait |
| `src-tauri/src/playlist_search.rs` | « Apparaît dans », dans la recherche d'une bibliothèque musicale et sur la page d'un artiste : les playlists où il figure. Aucun serveur ne sait le dire : les titres de chaque playlist sont lus, réduits à leurs noms, puis gardés cinq minutes |
| `src/lib/playlistEdit.ts`, `src/components/RemoveFromPlaylist.svelte` | retrait d'un titre d'une playlist (croix de la ligne, menu du titre), après confirmation, par son entrée dans la playlist, jamais par le titre, qui peut y être deux fois ; la page enlève la ligne sur place. Ordre des titres : `lib/reorder.ts` (poignée, ou titre maintenu) et « Déplacer » à la télécommande ; Plex reçoit l'entrée qui précède, Jellyfin et Emby la nouvelle place |
| `src/lib/cspWatch.ts` | relevé des refus de la CSP pendant l'utilisation réelle : chaque refus noté une fois, dans la console et le journal de diagnostic d'Android, sans l'hôte ni les paramètres de l'adresse (`tests/securite.spec.ts` vérifie aussi que toutes les vues de la démo passent la CSP) |
| `src/lib/serverCheck.ts` | adresse du serveur revérifiée au retour dans Maku, au changement de réseau et quand une progression de lecture n'a pas pu partir ; refaite après un échec (3 s, 10 s, 30 s) et notée au journal de diagnostic (`tests/adresse-serveur.spec.ts`) |
| `src/components/UpdateDialog.svelte`, `src/lib/markdown.ts` | fenêtre « Nouvelle version disponible » et mise en forme des nouveautés ; `src/lib/update.svelte.ts` n'en garde que les sections Nouveautés / Corrections (ou What's new en anglais), sans les paquets, et les colore (vert, orange) ; en dessous, l'historique des versions publiées (`release_history`), dépliable, lisible sans navigateur sur téléviseur |
| `src/lib/invite.ts`, `src/components/QrCode.svelte` | codes d'invitation, QR codes (qrcode-generator) et lecture d'images (jsQR) |
| `src/lib/device.ts` | type d'appareil (ordinateur, tablette tactile, téléviseur) et échelle de l'interface sur TV |
| `src/lib/tvPanel.ts`, `src/components/TvMenu.svelte` | téléviseur : panneau à droite de l'écran, pour le menu d'un titre comme pour le filtre et le tri d'une bibliothèque |
| `src/lib/spatial.ts`, `src/lib/nav.svelte.ts` | navigation à la télécommande (flèches) et bouton Retour d'Android ; `closeOnBack` : une fenêtre ou un menu ouvert par un composant se ferme à Retour et à Échap, avant de quitter la page |
| `src/lib/replay.ts` | au Retour, une page se redessine aussitôt avec ce qu’elle avait lu, à l’endroit quitté, puis relit ses données sur place |
| `src/lib/libraryWatch.ts` | un titre ajouté, retiré ou complété sur le serveur : la page affichée se met à jour d’elle-même. Seule une marque par bibliothèque est demandée (`library_marks`), toutes les 10 s à Plex, 30 s à Jellyfin et Emby ; rien pendant un film ou quand Maku n’est pas à l’écran |
| `src/lib/pageTabs.svelte.ts` | téléphone : onglets qu'une page pose dans la barre du bas à la place des rubriques (bibliothèque musicale : Recommandé, Bibliothèque, Playlists, à côté d'Accueil) |
| `src/views/MusicLibrary.svelte`, `src/components/TrackList.svelte` | bibliothèque musicale : Recommandé, Bibliothèque (Morceaux, Artistes ou Albums, dans une seconde barre à côté de la recherche) et Playlists ; un morceau lancé depuis la liste enchaîne sur les 49 suivants. Sur ordinateur et sur la télé, le bandeau des lettres y filtre la liste au lieu d'y sauter : seuls les titres de la lettre sont lus, à leur place dans la liste. Plex compte les albums et les morceaux par l'initiale de leur artiste : leur place vient de la liste elle-même, lue réduite aux titres de tri (`title_letters`), et elle est gardée dix minutes. Mode unifié : `tracks_by_letter`. Tests : `tests/bibliotheque-musique.spec.ts` |
| `src/lib/topbar.svelte.ts` | onglets d'une bibliothèque (films, séries, musique) posés dans la barre du haut de l'ordinateur, à droite de la recherche (absente, avec le retour, des Réglages, de l'administration, du calendrier et des statistiques), et ses outils (filtres et tri, boutons des playlists) juste après elle, avec repli sur une seconde ligne quand la fenêtre est étroite ; la page ne répète pas le nom de la bibliothèque (ni celles des livres et des téléchargements) |
| `src/components/Banner.svelte`, `src/components/BannerTabs.svelte` | bandeau des Réglages et des pages d'administration, avec leurs onglets au pied (ceux du Compte sont au pied du profil) ; au téléphone et à la tablette, bandeau compact sans la phrase, onglets sur une ligne qui défile et réglages avancés en bouton rond |
| `src/components/LetterBar.svelte`, `first_characters` (`plex.rs`, `jellyfin.rs`) | bandeau des lettres de l'onglet Bibliothèque, par ordre de titre, sur ordinateur et sur la télé (flèche droite depuis la dernière colonne de la grille, haut et bas d'une lettre à l'autre, OK pour y sauter, gauche pour revenir). Plex donne le nombre de titres par initiale (`/library/sections/{id}/firstCharacter`) ; Jellyfin et Emby non : la liste filtrée est lue en une demande réduite au titre de tri (`Fields=SortName`, sans images ni données de l'utilisateur), puis découpée en suites de même initiale dans l'ordre du serveur |
| `src/components/TvRows.svelte`, `TvGrid.svelte`, `src/lib/tvcards.ts` | interface TV : rangées avec fiche en haut (en musique, à droite en face des onglets, faute d'image de fond), grilles légères ; menu d'un titre à l'appui long (`TvMenu.svelte`, `src/lib/longpress.ts`), choix des pistes sous le champ (`TrackSelect.svelte`) |
| `src-tauri/src/offline.rs`, `src/lib/offline.svelte.ts`, `src/views/Downloads.svelte`, `src/components/DownloadButton.svelte` | lecture hors ligne : bouton rond des fiches (film, saison, série ; seulement les épisodes non vus si elle est entamée) et « Télécharger… » du menu d'un épisode, file de téléchargements (fichier d'origine repris par `Range`, seulement s'il n'a pas changé sur le serveur, `If-Range` ; ou version convertie récupérée morceau par morceau en HLS et mise bout à bout, reprise au dernier morceau enregistré, le surplus d'un arrêt brutal étant coupé), page Téléchargements, lecture par mpv sur ordinateur (`offline_play`, `offline_play_music` : la progression reste sur l'appareil), progression renvoyée au serveur à chaque retour du réseau |
| `src-tauri/src/plex_users.rs`, `src/components/ServerUsers.svelte`, `src/components/Accounts.svelte` | utilisateurs du serveur Plex (administrateur), liste et fiche sur toute la hauteur (`Accounts.svelte`, commun à Plex, Jellyfin et Emby) : comptes partagés, bibliothèques, autorisations et restrictions, invitation et retrait, via plex.tv |
| `src-tauri/src/jellyfin_remote.rs` | messages et commandes de l'administrateur d'un serveur Jellyfin ou Emby : capacités déclarées (`/Sessions/Capabilities/Full`) et liaison WebSocket (`/socket`, `/embywebsocket`) gardée ouverte avec le serveur en cours, ou tous ceux du mode unifié |
| `src-tauri/src/jellyfin/admin.rs`, `src/components/JellyfinOverview.svelte`, `src/components/JellyfinTasks.svelte` | catégorie Admin d'un serveur Jellyfin ou Emby, pour son administrateur (`Policy.IsAdministrator`, gardé cinq minutes), sauf au téléviseur : lectures en cours (`/Sessions` : débit, conversion ou lecture directe, message, arrêt), état du serveur (`/System/Info`, compteurs de `/Items/Counts`, chemins et espace disque de `/System/Info/Storage`, ou chemins de `/System/Info` chez Emby), activité et alertes (`/System/ActivityLog/Entries`, avec ou sans utilisateur), redémarrage en attente et mise à jour, actualisation des bibliothèques, redémarrage et extinction après confirmation, tâches planifiées (`/ScheduledTasks`, avancement et bouton pour en lancer une). Tests : faux serveur |
| `src/components/JellyfinUsers.svelte`, `src-tauri/src/jellyfin.rs` (`users`, `set_download`), `src-tauri/src/jellyfin/admin.rs` (`access_folders`, `set_libraries`) | utilisateurs d'un serveur Jellyfin ou Emby (administrateur) : dans la fiche de chaque compte, ses bibliothèques (`EnableAllFolders`, `EnabledFolders` ; Emby y veut le `Guid` de `/Library/SelectableMediaFolders`) et son droit de télécharger (`EnableContentDownloading`), le reste de ses droits renvoyé tel quel |
| `src-tauri/src/cast.rs`, `src/components/CastButton.svelte` | Chromecast : appareils trouvés par mDNS, protocole Cast v2 (TLS, messages protobuf), file confiée au lecteur de Google et pilotée (une longue file part par lots : le protocole refuse un message de plus de 64 Ko et ferme la connexion ; les messages de l'appareil sont lus dans leur propre tâche) ; AirPlay sur iOS |
| `src/lib/player.svelte.ts`, `src/lib/player/` | lecture : mpv sur ordinateur, ExoPlayer natif sur Android (décodeur audio FFmpeg, son transmis à l'ampli ; en secours, flux du serveur qui ne convertit que le son, puis tout). Les fichiers qu'un appareil ne lit pas tels quels y partent directement en conversion (`converted.ts`, `tests/conversion.spec.ts`). L'état du lecteur (`state.svelte.ts`), le pont Android (`bridge.ts`), Chromecast (`cast.svelte.ts`) et la notification (`notification.svelte.ts`) sont à part ; `player.svelte.ts` les réexporte |
| `src-tauri/gen/android/` | projet Android : manifeste (Android TV, bannière, icônes par couleur), signature, détection du téléviseur et du téléphone, barres système, vidéo en paysage (`MainActivity.kt`), lecteur vidéo natif sous la page (`NativeVideo.kt`, ses règles testées dans `PlaybackRules.kt`), journal de diagnostic (`DiagLog.kt`, avec ce que faisait Maku quand il ne répond plus), musique en arrière-plan, notification et Android Auto (`MediaService.kt`, bibliothèque lue auprès du serveur choisi dans `MusicLibrary.kt` : Plex dans `PlexLibrary.kt`, Jellyfin et Emby dans `JellyfinMusic.kt`, pochettes servies à la voiture par `ArtProvider.kt`) |
| `src/components/PhoneTabs.svelte`, `src/views/Libraries.svelte` | téléphone : barre d'onglets, une pilule qui flotte sur la page (sa place en bas : `--phone-tabs`, `app.css`), que le mini-lecteur partage pendant l'écoute : un glissé passe de l'une à l'autre (`PhoneDock.svelte`, `src/lib/phoneDock.ts`) ; les deux classiques ou en verre au choix, comme la barre de musique de l'ordinateur et de la tablette, posée sur la page (`GlassPane.svelte`, `PhoneGlass.svelte`, `src/lib/liquidGlass.ts`, trajet de la bulle dans `src/lib/glassMotion.ts`, `src/lib/look.svelte.ts`), dont trois boutons sur cinq se choisissent (`src/lib/phoneBar.svelte.ts`, aperçu dans `PhoneBarEditor.svelte`, un choix par serveur ; le reste est dans l'onglet Bibliothèques), et bibliothèques en pilules sur deux colonnes ou une seule (`src/lib/libraryColumns.svelte.ts`), qui se déplacent en les maintenant (`src/lib/reorder.ts`) |
| `src/components/SeerrRequests.svelte`, `src/components/RequestEditDialog.svelte`, `src/lib/seerrAdmin.svelte.ts` | Admin › Demandes, pour l'administrateur de Seerr (droit ADMIN ou MANAGE_REQUESTS, lu dans `/auth/me`), sauf au téléviseur : demandes de tous les utilisateurs par état, valider, refuser, relancer, supprimer, et changer serveur, profil et dossier d'une demande en attente (`/service/radarr`, `/service/sonarr`) ; pastille des demandes en attente et des signalements ouverts dans le menu, recomptés chaque minute et au retour dans Maku (`watchPending`) |
| `src/views/Discover.svelte`, `src/views/Browse.svelte`, `src/lib/browse.ts` | Découvrir : rangées de Seerr, genres, studios et diffuseurs ; grille sans fin de tous les films ou séries, tri et filtres (gardés dans l'historique pour le retour d'une fiche), « Masquer ce que j'ai ». `language`, sur `/discover/movies` et `/discover/tv`, est la langue d'origine des titres : ne l'envoyer que comme filtre. Noms et logos des studios sont écrits dans `seerr.rs`, et ses lectures y suivent un rythme (`Pace`) : trop d'adresses d'affilée font bannir l'utilisateur par CrowdSec |
| `src/lib/progress.svelte.ts`, `src/components/ProgressBar.svelte`, `src/components/ProgressBox.svelte` | avancement d'une demande, d'après la file de Radarr et de Sonarr que Seerr relit chaque minute (`mediaInfo.downloadStatus`) : pourcentage, temps restant (tu quand un épisode attend encore), détail par épisode ; une saison complète ne compte qu'une fois. Relu toutes les 30 secondes et au retour dans Maku, seulement pour les titres affichés qui se téléchargent. Tests : `tests/avancement-signalements.spec.ts` |
| `src/lib/issues.ts`, `src/lib/playbackReport.ts`, `src/components/ReportDialog.svelte`, `src/components/IssueCard.svelte`, `src/components/SeerrIssues.svelte` | « Signaler un problème » (« Issues » de Seerr, droits CREATE_ISSUES et MANAGE_ISSUES lus dans `/auth/me`) : depuis le menu d'un titre, retrouvé dans Seerr par son identifiant TMDB, ou depuis la barre de lecture, avec un relevé technique pris à l'instant du clic (moment, pistes, conversion, coupures, fichier, latence, appareil ; jamais d'adresse ni de chemin) ; rappel des signalements déjà faits et de leurs réponses ; Admin › Demandes › Signalements pour y répondre, les clore et les rouvrir ; modifier ses messages, supprimer une réponse ou un signalement, selon les droits de Seerr (calculés côté Rust, `to_issue`) |
| `src/components/Toasts.svelte`, `src/components/ErrorCard.svelte`, `notify` et `toast` (`src/lib/nav.svelte.ts`) | notifications en cartes empilées (trois au plus) : icône selon le type (succès, erreur, information), titre, explication, geste (« Réessayer ») et détails techniques repliés ; `describeError` tire d'un message d'erreur un titre lisible ; sur TV, ni bouton ni croix. Les erreurs dans les pages et les formulaires prennent la même carte (`ErrorCard`), à leur place, avec « Réessayer » qui recharge la page (`reloadView`) ou le bloc ; styles communs `.notice` dans `src/app.css` |
| `src-tauri/tauri.conf.json`, `tauri.windows.conf.json` | configuration et paquets ; ce que la page a le droit de charger (CSP) ; la fenêtre transparente n'est activée que sous Windows |
| `.github/workflows/paquets.yml`, `.signpath/` | construction des paquets Windows, Linux et macOS, signature des paquets Windows par SignPath (l'APK est construit à part ; `android.yml` vérifie qu'il se construit à chaque envoi) |
| `docs/` | le site (GitHub Pages) : accueil, pages des fonctionnalités, guide et questions fréquentes, styles dans `docs/assets/site.css`, captures dans `docs/screenshots/` |

Sous Windows, pendant une vidéo, la fenêtre Tauri devient transparente et mpv dessine l'image dessous : l'interface
web n'affiche plus que la barre de contrôle par-dessus. Sous Linux, le résultat est le même par un autre chemin : la
bibliothèque de mpv (libmpv) est chargée dans Maku et dessine l'image dans une zone OpenGL placée sous la page, dans la
même fenêtre, en fenêtré comme en plein écran ([`src-tauri/src/libmpv.rs`](src-tauri/src/libmpv.rs)). Elle est cherchée à
l'exécution (`libmpv.so.2`, puis `.1`) : absente, ou si une lecture y échoue, Maku lance le programme mpv. Il le fait
aussi quand la page est rendue par un mode de repli de WebKitGTK (`WEBKIT_DISABLE_DMABUF_RENDERER`,
`WEBKIT_DISABLE_COMPOSITING_MODE`), où elle ne s'affiche pas au-dessus de l'image, et quand Maku est lancé avec
`MAKU_NO_LIBMPV=1`. mpv ouvre alors sa propre fenêtre, en plein écran, et Maku devient une
télécommande, reliée à mpv par son IPC (socket Unix). Le plein écran lui est redemandé une fois le film chargé : sa
fenêtre s'ouvre avant, et certains bureaux la laissaient alors à côté de celle de Maku.

Sous macOS, même principe que sous Linux ([`src-tauri/src/libmpv_mac.rs`](src-tauri/src/libmpv_mac.rs)) : la
bibliothèque de mpv dessine par OpenGL dans un calque placé sous la page, dont le fond devient transparent pendant le
film. Elle est livrée dans l'application (`Contents/Frameworks/libmpv.dylib`), et lit aussi la musique : Maku n'a plus
besoin du programme mpv. [`scripts/fetch-libmpv-mac.mjs`](scripts/fetch-libmpv-mac.mjs) la fabrique avant chaque
construction, à partir des bibliothèques de [MPVKit](https://github.com/mpvkit/MPVKit) (mpv et FFmpeg en LGPL), dont
chaque archive est vérifiée par son empreinte ; elle demande macOS 12. Absente ou inutilisable (macOS 11, lecture qui
échoue, `MAKU_NO_LIBMPV=1`), Maku lance le programme mpv s'il est installé, dans sa propre fenêtre. Le rendu de mpv
par Vulkan et Metal a été écarté : il donnait une image violette et rayée sur une carte Intel ancienne.

Sous Linux, un réglage expérimental plus ancien (Réglages → Lecteur, désactivé par défaut), gardé le temps que le mode
ci-dessus fasse ses preuves, met le film dans Maku sans dessiner dans la fenêtre d'un autre programme : mpv garde sa fenêtre, en plein écran et sans ses commandes, et celle de Maku,
créée transparente, passe par-dessus en plein écran dès que l'image s'affiche. Le réglage est lu au démarrage
([`src-tauri/src/overlay.rs`](src-tauri/src/overlay.rs)) : une fenêtre ne devient pas transparente après coup.

mpv ne survit jamais à Maku : il est arrêté quand l'application se ferme et, sous Windows, rattaché à
Maku par un « Job Object » qui le fait fermer par le système même si Maku plante ou est tué.

## 🔒 Confidentialité

La politique de confidentialité complète, en français et en anglais, est dans [PRIVACY.md](PRIVACY.md).

- Maku parle directement à votre serveur de médias, à plex.tv (connexion), à l'API publique de GitHub (pour savoir
  si une nouvelle version existe) et, si vous les configurez, à Seerr, Tracearr, Kavita et TMDB. Il n'envoie rien ailleurs
  et ne collecte aucune statistique d'usage.
- Il cherche Maku Server sur la machine de votre serveur (port 32700, en `https` d'abord), à la seule adresse où il
  vient de reconnaître ce serveur, et ne lui confie votre jeton qu'après avoir vérifié qu'il est le relais de ce
  serveur-là. Si l'administrateur a donné une clé au relais (`MAKU_KEY`), Maku la retient à la première rencontre et
  n'envoie ensuite le jeton qu'au relais qui sait signer avec elle.
- Avec Maku Server, vos appareils se disent ce qu'ils jouent (titre, position, volume, identifiants de la file) pour se
  piloter l'un l'autre. Chacun ne voit que les appareils de son propre compte, vérifié par le serveur ; rien n'est
  enregistré, et ni adresse ni jeton ne passent d'un appareil à l'autre.
- La page de Maku n'exécute que les scripts de l'application : ni script écrit dans un texte venu du serveur, ni
  script d'un autre site. Elle ne charge d'ailleurs que les images et les médias de votre serveur, et le lecteur de
  bandes-annonces, dans un cadre qui, sur Android, n'a pas accès aux fonctions de l'appareil.
- Avec Plex, les adresses du serveur sont essayées sans jeton, et une adresse n'est retenue que si le serveur qui y
  répond est le vôtre : sur un autre réseau, la machine qui occupe la même adresse locale ne reçoit rien. Une adresse
  Jellyfin ou Emby saisie sans `http://` ni `https://` est essayée en `https` d'abord.
- Pendant la configuration par téléphone, et seulement tant que l'écran est ouvert, Maku écoute sur le réseau
  local à une adresse aléatoire, qui n'accepte qu'un code d'invitation, une clé TMDB et, seulement quand une invitation
  acceptée le demande, l'identifiant et le mot de passe du serveur (jamais enregistrés).
- La configuration est stockée sur votre appareil : `%APPDATA%\io.github.yanutros.plexr\config.json` sous Windows,
  `~/.config/io.github.yanutros.plexr/config.json` sous Linux, `~/Library/Application Support/io.github.yanutros.plexr/config.json`
  sous macOS, dans les données privées de l'application sur Android. Elle contient
  le jeton Plex et les cookies de session Tracearr **en clair** : ne la partagez pas (sous Linux et macOS, elle n'est
  lisible que par votre compte). Elle est écrite d'un seul geste, sans jamais rester à moitié écrite ; un fichier
  devenu illisible est gardé à côté (`config.json.bad`) au lieu d'être perdu.
- Les messages d'erreur affichés, copiés ou gardés avec un téléchargement ne contiennent pas vos jetons : les
  paramètres des adresses en sont retirés.
- Un serveur ne peut rediriger Maku que vers lui-même (de `http` vers `https`, par exemple) : jamais vers une autre
  adresse, où partiraient ses jetons. Seul le téléchargement des mises à jour suit les redirections de GitHub vers son stockage.
- L'interface ne transmet à mpv que des commandes de lecture (pause, position, volume, pistes, file d'attente) ;
  celles qui lancent un programme ou écrivent un fichier sont refusées. Le chemin de mpv indiqué dans les Réglages
  doit désigner mpv : Maku n'enregistre et ne lance aucun autre programme.
- Les adresses que mpv lit portent le jeton de votre serveur : elles lui sont données dans des fichiers temporaires
  lisibles par votre seul compte, supprimés à la fin de la lecture, et non sur sa ligne de commande.
- Sous Linux, la pochette publiée au bureau (MPRIS) est une copie locale de l'image, pas l'adresse de votre serveur.
- Sur Android, le journal de diagnostic reste sur l'appareil tant que vous ne l'envoyez pas vous-même. Les adresses
  de serveur, adresses IP, jetons, identifiants et chemins de fichiers en sont retirés avant l'écriture, et il ne
  note ni titre de votre bibliothèque ni nom de profil ; il ne pèse pas plus de 600 Ko.
- Sur Android, l'installateur du système ne reçoit de Maku qu'une mise à jour qu'il a lui-même téléchargée, et seules
  les applications reconnues (Android Auto, l'Assistant, le système) peuvent faire jouer votre bibliothèque par le
  service de musique ; les autres n'ont que les commandes de la lecture en cours, comme un casque.

## 🔏 Signature du code

Les installeurs Windows publiés sur GitHub ne sont pas signés : SignPath Foundation, qui signe gratuitement des
projets libres, a jugé Maku encore trop jeune. Windows et son antivirus peuvent donc traiter une nouvelle version
comme un programme inconnu, parfois à tort comme un logiciel malveillant (Microsoft Defender l'a déjà fait).

La version du **Microsoft Store**, [« Maku Player »](https://apps.microsoft.com/detail/9MZSQFBJL1X5), règle la question : le Store vérifie le paquet puis le signe
avec le certificat de Microsoft. Le paquet (MSIX) est construit à partir du même code, par
GitHub Actions ; sa fiche est décrite dans [docs/store.md](docs/store.md). mpv, inclus dans les deux, est un
programme tiers qui n'est pas signé par Maku.

Le workflow reste prêt pour une signature par SignPath, pour le jour où le projet sera accepté :

| Rôle | Membres |
| --- | --- |
| Auteurs (modifient le code) | [yanutros](https://github.com/yanutros) |
| Relecteurs (relisent toute contribution extérieure) | [yanutros](https://github.com/yanutros) |
| Approbateurs (approuvent chaque signature) | [yanutros](https://github.com/yanutros) |

Confidentialité : voir [Confidentialité](#-confidentialité) ci-dessus. Maku ne communique qu'avec les services que
l'utilisateur utilise ou configure (serveur Plex, Jellyfin ou Emby, plex.tv, Seerr, Tracearr, TMDB, YouTube pour les
bandes-annonces qu'il ouvre) et avec l'API publique de GitHub pour les mises à jour.

## ⚖️ Mentions légales

Maku est un projet indépendant, **sans lien avec Plex, Inc.**, ni avec les projets Seerr, Overseerr, Jellyseerr,
Tracearr ou mpv. « Plex » est une marque de Plex, Inc. ; les autres noms appartiennent à leurs propriétaires
respectifs. Maku ne fournit aucun contenu : il se contente d'afficher et de lire la bibliothèque de votre propre
serveur. Les visuels du mode démo et des captures ci-dessus sont générés par le programme.

## ☕ Soutenir Maku

Maku est gratuit et libre, développé sur le temps libre. Si l'application vous plaît, vous pouvez offrir un café
sur [Ko-fi](https://ko-fi.com/yanutros) : ça aide à le faire vivre (et à payer le compte développeur du Play Store).
Le lien est aussi dans l'application, **Réglages → Compte**.

<p align="center"><a href="https://ko-fi.com/yanutros"><img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Soutenir Maku sur Ko-fi" height="36" /></a></p>

## 📜 Licence

Maku est un logiciel libre, distribué sous la licence **GNU GPL version 3 ou ultérieure** : voir le fichier
[`LICENSE`](LICENSE).

En résumé, chacun peut utiliser, étudier, modifier et redistribuer Maku, y compris dans une version modifiée,
à condition de la distribuer elle aussi sous GPL, avec son code source et en conservant les mentions de droits
d'auteur. Maku est fourni **sans aucune garantie**.

Les bibliothèques utilisées gardent leur propre licence (Tauri, Svelte, hairline et qrcode-generator sous MIT, jsQR et
hls.js sous Apache-2.0, la police Bebas Neue sous
SIL Open Font License via Fontsource, notamment ; le logo Jellyfin de l'écran de connexion sous CC BY-SA 4.0,
projet Jellyfin) ; Plex est une marque de Plex, Inc. et Emby une marque d'Emby LLC : leur nom désigne seulement le service, leur logo n'est pas utilisé ; mpv est un
programme séparé, lancé par Maku, et reste sous sa licence. L'installeur Windows en inclut une version
compilée par [mpv-winbuild-cmake](https://github.com/shinchiro/mpv-winbuild-cmake), sous GPL, dont le code source
est disponible sur [github.com/mpv-player/mpv](https://github.com/mpv-player/mpv). Sur
iPhone, iPad et Apple TV, le lecteur est [AetherEngine](https://github.com/superuser404notfound/AetherEngine), sous
LGPL-3.0 avec une exception pour l'App Store.
