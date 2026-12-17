# Moodix MCP

**Version 1.10.3** (17/12/2026) · testé avec **Moodix 0.7.5** · historique : [CHANGELOG.md](CHANGELOG.md)

Un serveur **MCP** qui donne à Claude toutes les mains du Studio de **Moodix** : créer et retoucher des images, faire des vidéos avec le son, les prolonger, changer la caméra, faire de la musique et des bruitages, des objets 3D, agrandir, interpoler, regarder le résultat, comparer les essais, ranger les meilleurs dans ton storyboard, puis monter le film. Tu parles à Claude, Claude pilote Moodix sur ton PC.

- **Aucune dépendance npm** : Node.js 22+ suffit.
- **Tout reste sur ton PC** : le MCP parle à Moodix sur `127.0.0.1:8787`, rien d'autre.
- **À part de Moodix** : il vit dans son propre dossier et son propre dépôt Git. Les mises à jour de Moodix ne peuvent pas l'écraser.
- **Tes règles sont dans l'outil** : pas de Qwen-Image-Edit sans ta demande, les plans que Krea rate toujours sont refusés avant de lancer, chaque création va dans la conversation de son univers (section 5).

### Sommaire

1. [Où est quoi](#1-où-est-quoi)
2. [Installation](#2-installation)
3. [Le brancher dans Claude](#3-le-brancher-dans-claude)
4. [Ce que Claude peut faire (31 outils)](#4-ce-que-claude-peut-faire-31-outils)
5. [Tes règles, tenues par le MCP](#5-tes-règles-tenues-par-le-mcp)
6. [Comment lui parler](#6-comment-lui-parler)
7. [Faire un film qui se suit](#7-faire-un-film-qui-se-suit-la-méthode-de-continuité)
8. [Testé en vrai](#8-testé-en-vrai)
9. [Après une mise à jour de Moodix](#9-après-une-mise-à-jour-de-moodix)
10. [Dépannage](#10-dépannage)
11. [Comment ça marche](#11-comment-ça-marche-pour-les-curieux)

---

## 1. Où est quoi

Depuis la **0.7**, Moodix s'installe avec un installeur et sépare le programme de tes données :

```
%LOCALAPPDATA%\Programs\Moodix\     ← le programme (Moodix.exe, versions\0.7.5\…), remplacé à chaque mise à jour
%LOCALAPPDATA%\Moodix\              ← tes données : moodix.sqlite, output\ (les fichiers des prises), engines\ffmpeg…
Desktop\MOODIX\moodix-mcp\          ← ce MCP (ton dépôt à toi)
```

Le MCP trouve tout seul le dossier des données (`%LOCALAPPDATA%\Moodix`) : c'est là qu'il lit le chemin des prises et qu'il prend FFmpeg pour les aperçus. `moodix_launch` ouvre l'appli installée (`Programs\Moodix\Moodix.exe`). L'ancien dossier `Desktop\MOODIX\Local-AI-Chat-Vision-GGUF-WebUI` (Moodix 0.6) ne sert plus ; il reste reconnu si tu y remets un Moodix 0.6.

Le MCP **n'importe aucun fichier de Moodix** : il passe uniquement par l'API HTTP que la page de Moodix utilise elle-même (`/api/studio`, `/api/tools/action`, `/api/tools/execute`, `/api/tools/job`…). Une mise à jour de Moodix ne casse donc le MCP que si cette API change ; dans ce cas `npm run smoke` le dit tout de suite (section 9).

## 2. Installation

Prérequis : **Node.js 22 ou plus** (`node --version`) et Moodix installé.

```powershell
cd $HOME\Desktop\MOODIX
git clone https://github.com/RayanKrb/moodix-mcp.git
cd moodix-mcp
npm test
```

`npm test` vérifie le MCP contre un faux Moodix (46 tests, sans carte graphique, une trentaine de secondes). Rien à installer d'autre.

## 3. Le brancher dans Claude

### Claude Code (l'onglet Code de l'app Claude, ou `claude` dans un terminal)

Une seule commande, valable dans tous tes dossiers (`--scope user`) :

```powershell
claude mcp add --scope user moodix -e MOODIX_PROJECT=ANIMATION -- node "$HOME\Desktop\MOODIX\moodix-mcp\server.mjs"
```

Puis ouvre une **nouvelle** session. Vérifie avec `claude mcp list` : `moodix … ✓ Connected`.

Pour le retirer : `claude mcp remove --scope user moodix`.

### Claude Desktop (l'onglet Chat)

Dans `%APPDATA%\Claude\claude_desktop_config.json` (menu Paramètres › Développeur › Modifier la config) :

```json
{
  "mcpServers": {
    "moodix": {
      "command": "node",
      "args": ["C:\\Users\\<ton-nom>\\Desktop\\MOODIX\\moodix-mcp\\server.mjs"],
      "env": { "MOODIX_PROJECT": "ANIMATION" }
    }
  }
}
```

Redémarre Claude Desktop.

### Variables (facultatives)

| Variable | Rôle | Par défaut |
| --- | --- | --- |
| `MOODIX_PROJECT` | Projet Moodix où vont les créations quand tu n'en nommes pas | `inbox` (« Conversations ») |
| `MOODIX_DIR` | Dossier des données de Moodix (chemins des prises, FFmpeg) | `%LOCALAPPDATA%\Moodix`, trouvé tout seul |
| `MOODIX_URL` | Adresse de Moodix | `http://127.0.0.1:8787` |
| `MOODIX_MCP_STATE` | Où le MCP retient sa conversation par projet | `state.json` ici |

## 4. Ce que Claude peut faire (31 outils)

| Outil | Ce qu'il fait |
| --- | --- |
| `moodix_status` | Moodix tourne ? version, modèle de chat, génération en cours, mémoire de la carte, modèles prêts |
| `moodix_launch` | Lance l'application Moodix (`Moodix.exe`) et attend qu'elle réponde ; jamais la version navigateur |
| `moodix_models` | Modèles par action : ce qu'ils font, entrées, tailles, durées, réglages ; LoRA ; mouvements de caméra |
| `moodix_loras` | Tes LoRA : nom court (« 90s Cyber Goth », « rétro »…), le modèle pour lequel chacun est fait, son mot déclencheur, utilisable ou pas |
| `moodix_projects` | Liste les projets (avec leurs conversations), en crée un, choisit le **projet actuel**, en renomme un |
| `moodix_conversations` | Les conversations d'un projet avec leurs prises ; **lit** une conversation (tes consignes, les modèles et tailles utilisés, les PRISES) ; en crée une (« Épisode 2 »), choisit la **conversation actuelle**, renomme, déplace vers un autre projet |
| `moodix_note` | Écrit un message dans une conversation : plan de l'épisode, bible des personnages, résumé… |
| `moodix_library` | Les prises d'un projet (PRISE n, modèle, taille, durée, prompt, **chemin du fichier**) ; le détail d'une prise |
| `moodix_references` | Les références `#refN` d'un projet ; importe des fichiers du PC |
| `moodix_create_image` | Krea 2 (photo, illustration, 3D, LoRA), MOSS Image (affiches avec du texte) ; `angle` = angle de caméra de l'image (côté, hauteur, distance). Qwen-Image-Edit seulement si **tu** le demandes (section 5) |
| `moodix_reprendre` | **Refaire une prise validée en changeant un détail** : même prompt mot pour mot, même seed, mêmes LoRA, même taille ; on ajoute, remplace ou retire un passage. `copies` = plusieurs essais |
| `moodix_create_video` | pi H3, LTX 2.5, MiniMax H3 Omni, Wan 2.2 : texte, image de début/fin, références de personnages, format, durée, brouillon/final, caméra (travelling, latéral, panoramique, zoom, épaule, suivi… ; orbite et grue refusées comme dans le Studio, pas fiables), son, LoRA |
| `moodix_extend_video` | Prolonge une vidéo (LTX 2.5, MiniMax H3) |
| `moodix_create_audio` | Musique avec paroles ou instrumentale (ACE-Step 1.5 XL), bruitages (MOSS-SoundEffect) |
| `moodix_upscale` | Agrandir et affiner : SeedVR2, Real-ESRGAN image ×4, Real-ESRGAN vidéo ×2 |
| `moodix_interpolate` | RIFE : plus fluide ou ralenti |
| `moodix_refilm` | Changer la caméra d'une vidéo (LTX 2.5 + MoGe-2) |
| `moodix_create_object` | Objet 3D à faire tourner (TRELLIS.2 par défaut, ou TRELLIS) d'après 1 à 4 vues du même objet |
| `moodix_replace_character` | Remplacer une personne d'une vidéo par un personnage (Wan 2.1 SCAIL-2, s'il est installé) ; `subject` = qui remplacer (« girl, umbrella »), `reference_subject` = qui est le personnage de l'image |
| `moodix_look` | **Claude regarde** : l'image, ou une planche de 4 à 16 images d'une vidéo |
| `moodix_job` | La génération en cours (lancée par Claude, par toi dans le Studio ou par le chat) ; attendre sa fin |
| `moodix_cancel` | Arrêter la génération en cours |
| `moodix_bible` | **La bible d'un projet** : la description fixe de chaque personnage (en anglais) et du monde, avec leurs images de référence. Toute création qui nomme ses personnages (`cast`) la reçoit mot pour mot |
| `moodix_sequence` | **Enchaîner des plans sans saccade** depuis UNE image de départ : chaque plan part de la dernière image du précédent, un changement d'angle refait le même instant sous un autre angle, la dernière image est nettoyée avant qu'elle ne dérive. `plan` (rien de lancé) → `run` (en arrière-plan) → `status` (et les plans du montage tout prêts) |
| `moodix_model_version` | Les **versions d'un modèle** (MiniMax H3 : « Omni », rapide en 8 étapes, ou « De base », complète en 20 étapes) et le choix de celle que Moodix utilise. Pour une seule vidéo, le paramètre `version` de `moodix_create_video` bascule puis remet la tienne tout seul |
| `moodix_defaults` | Tes réglages gardés : la durée d'un plan vidéo quand aucune n'est demandée (7 s au départ) et le nombre d'enchaînements avant nettoyage |
| `moodix_montage` | Monter un film dans la **Bobine** de Moodix (plans + musique + bruitages) et l'exporter ; une prolongation posée après sa vidéo d'origine ne garde que sa suite |
| `moodix_file` | **File d'attente** : plusieurs créations (images, vidéos, sons, agrandissements…) données en une fois, faites l'une après l'autre par le MCP pendant que Claude fait autre chose. `voir` donne les PRISES faites ; `attendre` rend les PRISES + une planche ; `valider` range les 10/10 dans ton storyboard ; `retirer`, `vider`, `pause`, `reprendre`. Une génération lancée ailleurs (Studio, chat) est attendue avant la suivante |
| `moodix_planche` | **Planche de comparaison** : plusieurs prises côte à côte sur une image, numéros écrits dessus, tes images de référence (RÉF) en premier |
| `moodix_storyboard` | Ton **storyboard** (`storyboard.json` de l'appli Storyboard) : `ajouter` des prises en haut d'une étape, `voir`, `choix` (tes clics), `gouts` (tes images choisies avec leur prompt entier, seed et LoRA : le point de départ de toute nouvelle image) |
| `moodix_recette` | **Blocs de prompt validés** sous un nom court (une DA, un perso, un décor) ; `{{nom}}` dans n'importe quel prompt le recopie mot pour mot |

### La file d'attente (`moodix_file`)

Comme « Générer ensuite » dans le Studio, mais pour Claude : tu valides une liste (par ex. 4 plans de ta vidéo), Claude l'envoie **en une seule fois** et rend la main tout de suite. Le MCP les lance l'une après l'autre (une génération à la fois, comme Moodix), et Claude continue le montage pendant ce temps.

```text
« Mets ces 3 plans dans la file : Link tranche le monstre, Zelda de dos, le château en feu. »
→ moodix_file action=ajouter, creations=[{outil: moodix_create_video, args: {...}, label: "Plan 1"}, …]
« Où en est la file ? »  → moodix_file action=voir   (#1 [faite] → PRISE 1090, #2 [en cours]…)
```

- Elle vit dans le processus du MCP : elle est perdue si Claude est fermé (ce qui tourne déjà dans Moodix continue).
- Si tu lances toi-même quelque chose dans le Studio, la file attend que ce soit fini : elle ne te vole jamais la carte.

### Projets et conversations : comme dans Moodix

Moodix range tout en **projets** (ex. « LE BOUTON ») qui contiennent des **conversations** (ex. « Épisode 1 », « Épisode 2 »). Le MCP fait pareil :

- **Projet actuel** : celui où vont les créations de Claude. Il change quand tu dis « crée le projet LE BOUTON » ou « passe sur le projet MATRIX » (`moodix_projects` create / use). Il est retenu d'une session à l'autre. Au départ : `MOODIX_PROJECT`.
- **Conversation actuelle** : la discussion du projet où s'écrivent les créations. « Nouvel épisode : LE BOUTON — Épisode 2 » crée la conversation et la rend actuelle (`moodix_conversations` create). Tu peux aussi nommer une conversation dans la demande (« mets-le dans Épisode 3 ») : si elle n'existe pas, elle est créée.
- **Chaque création s'écrit dans la conversation**, exactement comme une création du Studio : la phrase de Claude (« Plan 3 : Kevin appuie sur le bouton »), puis la carte de l'image, de la vidéo ou du son avec sa **PRISE** et son temps de génération. Quand tu ouvres la conversation dans Moodix, ça se lit comme une vraie discussion, et le chat de Moodix (ChatGPT) voit tout si tu continues là-bas.
- **Les notes** (`moodix_note`) : le plan de l'épisode, la bible des personnages, un résumé de ce qui a été fait.
- Une création qui échoue ou que tu arrêtes ne laisse rien dans la conversation, comme dans le Studio.
- Si tu as la conversation ouverte dans Moodix pendant que Claude écrit, rien n'est écrasé : Claude relit la conversation et ajoute à la suite. Moodix te propose alors de la recharger (« Cette conversation a changé dans un autre onglet »).
- **Reprendre un travail** : « fais la suite de l'épisode 1 » → Claude lit d'abord la conversation (un bout du titre suffit, « Épisode 1 ») : il y voit tes consignes et que les prises sont en pi H3 768×1344, et garde le même modèle, la même taille et le même format.
- Sans rien choisir, les créations vont dans la conversation **« Claude (MCP) »** du projet.

Tu retrouves aussi chaque création dans le Studio, la Pellicule et le Montage de Moodix, et tu peux la reprendre à la main.

Chaque appel d'outil passe par la demande d'autorisation de Claude Code : tu vois ce qui va être lancé avant que ça parte. Pour ne plus être interrogé sur les outils qui ne font que lire, ajoute-les à tes permissions (`mcp__moodix__moodix_status`, `mcp__moodix__moodix_library`, `mcp__moodix__moodix_look`…).

### Les LoRA

« Montre-moi mes LoRA » → Claude affiche la liste, rangée par modèle. Ensuite tu dis simplement « avec mon LoRA rétro », « cyber goth à 0,8 », « le LoRA personnage en pied » :
- Claude retrouve le bon fichier d'après ce nom court ;
- il prend celui qui va avec le modèle utilisé (un LoRA H3 n'est jamais mis sur une image Krea 2) ;
- il ajoute son mot déclencheur au prompt s'il y manque (« ldr_toon », « FBcs », « 3d render »…).

Les LoRA s'appliquent aux **images Krea 2**. pi H3 et MiniMax H3 n'en prennent pas dans Moodix : le style d'une vidéo vient de son **image de départ**, faite avec Krea 2 et tes LoRA. Tes LoRA H3 deviendront utilisables une fois ajoutés au modèle dans Moodix › Paramètres › Modèles.

## 5. Tes règles, tenues par le MCP

Ces règles viennent de toi, au fil des épisodes. Elles ne dépendent pas de la mémoire de Claude : l'outil lui-même les applique.

| Règle | Ce que fait le MCP |
| --- | --- |
| **Pas de Qwen-Image-Edit** sauf si tu le demandes (« je t'avais dit de pas utiliser Qwen ») | `moodix_create_image` le refuse, même par un angle sur une source, tant que Claude ne recopie pas tes mots dans `qwen_demande`. Une retouche passe par `moodix_reprendre` |
| **Retoucher = reprendre** | `moodix_reprendre` : Krea, même prompt mot pour mot, même seed, une phrase changée, 1 à 2 essais. Si Krea ignore le changement, il va juste après le nom du personnage (Krea écoute surtout le début du prompt) |
| **Les plans que Krea rate toujours** (un membre en moins, un plan large avec le détail des yeux) | refusés avant de prendre la carte, avec comment recadrer ; `piege_assume` (tes mots) pour passer outre |
| **Le bon dossier à chaque fois** | une création dont le prompt nomme un univers (« One Piece ») est rangée d'office dans la conversation de cet univers, qui devient l'actuelle ; le résultat le dit (« Rangée dans … ») |
| **Bon du premier coup** | avant une nouvelle image d'un projet avec storyboard : `moodix_storyboard action=gouts`, et on part du prompt de ton image choisie la plus proche, jamais d'un prompt réécrit de zéro |
| **Rien ne va tout seul dans ton storyboard** | après une file, chaque image est notée sur 10 ; seules les 10/10 sont rangées (`moodix_file action=valider`) |

Ce que tu gardes, d'après tes choix : un sujet, gros plan ou plan moyen, fond simple, une action, une seule chose forte (les yeux rouges, le sang). Une scène compliquée = plusieurs gros plans.

## 6. Comment lui parler

Des exemples de demandes, telles quelles :

- « Regarde où en est Moodix et quels modèles vidéo sont prêts. »
- « Crée le projet LE BOUTON, puis la conversation "Épisode 1 — Ne touche pas" avec le pitch : Kevin appuie sur le bouton interdit. »
- « Nouvel épisode : crée "Épisode 2" et écris dedans le plan en 6 plans de 5 secondes. »
- « Montre-moi les conversations du projet ANIMATION et les prises de "LE BOUTON — Épisode 1". »
- « Dans le projet ANIMATION, montre-moi les 5 dernières prises et regarde la PRISE 49. »
- « Fais une image de Kevin de face, style ldr_toon, en 9:16, avec le LoRA ldrToonStylized3DCartoon à 1.0. »
- « Fais le plan suivant à partir de la dernière image de la PRISE 49 : Gilbert bébé appuie sur le bouton, 5 secondes, pi H3, en 9:16. Montre-moi la planche quand c'est fini. »
- « Fais-moi d'abord un aperçu (dry run) avec le temps estimé, sans rien lancer. »
- « Refais la 1024 en ajoutant les God Hand derrière lui, 2 essais. » → `moodix_reprendre`
- « Mets les prises 1072, 1085 et 1090 côte à côte avec ma réf de Guts. » → `moodix_planche`
- « Range les 10/10 dans l'étape 3 de mon storyboard. »
- « Garde ce passage comme recette "eclipse-sol". » → ensuite `{{eclipse-sol}}` dans les prompts
- « Une musique de 30 s, chiptune joyeuse 140 BPM, instrumentale. »
- « Monte les prises 45 à 49 avec la musique PRISE 50 dessous, appelle la bobine "LE BOUTON — Épisode 1" et exporte le film. »

### Nommer une image ou une vidéo (les « sources »)

| Tu écris | Ça veut dire |
| --- | --- |
| `PRISE 12` | la prise 12 du projet |
| `PRISE 12@last` (ou `PRISE 12 fin`) | **sa dernière image** : pour que le plan suivant commence exactement où il finit |
| `PRISE 12@first` | sa première image |
| `#ref3` | la référence #ref3 du projet |
| `C:\…\kevin.png` | un fichier du PC (importé comme référence) |
| `C:\…\Moodix\output\image\….png` | un fichier de sortie de Moodix : **sa vraie prise** (pas réimportée) ; le chemin complet est la façon la plus sûre de nommer une prise |

## 7. Faire un film qui se suit (la méthode de continuité)

Le problème des vidéos IA : chaque plan de 5 s qui repart d'une nouvelle image, c'est un nouveau lieu et un nouveau visage, et on ne comprend rien. La méthode, depuis la v1.5 :

1. **Un projet par série, une conversation par épisode** (« crée le projet LE BOUTON », puis « nouvel épisode : Épisode 1 »).
2. **La bible** (`moodix_bible`) : la description fixe de chaque personnage, en anglais, plus le monde (style, lumière, rendu), plus leurs images de référence (une planche faite avec Krea 2 et ton LoRA). Ensuite, chaque création qui nomme ses personnages (`cast: ["Pico"]`) reçoit ces mots tels quels : c'est ce qui garde les visages d'un plan à l'autre.
3. **UNE image de départ** (Krea 2 + LoRA + `cast`). Jamais une nouvelle image par plan, et pas d'image de fin imposée sauf si elle vient de la même scène.
4. **La séquence** (`moodix_sequence`), qui tourne tout le film à partir de cette image :

   | Lien | Ce qui se passe | Quand |
   | --- | --- | --- |
   | `continue` (défaut) | le plan part de **la dernière image du plan d'avant**, et le prompt dit au modèle de continuer l'action sans couper | l'action continue |
   | `angle` | le **même instant sous un autre angle** : la dernière image retouchée par Qwen-Image-Edit (avec les références des personnages), puis animée | une réaction en gros plan, un contrechamp : une coupe de film d'animation |
   | `cut` | le plan part d'une image donnée | un nouveau lieu, une ellipse |

   Après 2 plans `continue` d'affilée (réglable), la dernière image est **nettoyée** (SeedVR2, même taille) avant de repartir : sinon chaque plan est un peu plus mou que le précédent.
5. **Plans longs** : sans durée, un plan dure 7 s (`moodix_defaults`), donc moins de raccords et moins de prises. pi H3 va de 5 à 15 s ; plus long demande plus de mémoire à la carte.
6. **Brouillon puis final** : `quality: "draft"` pour voir toute l'histoire en quelques minutes, puis la même séquence en `final`.
7. **Montage sans saccade** : un plan qui part de la dernière image du précédent commence par la même image ; `moodix_sequence status` donne les plans de `moodix_montage` avec `from: 0.042` (sa 2e image) pour ceux-là.

Exemple de demande : « Bible : Pico, a tiny round hedgehog… ; Gaston, an old fat toad… ; monde : stylized 3D animated film look… Puis l'image de départ, puis la séquence de 5 plans du Piment en brouillon : montre-moi le plan avant de lancer. »

## 7 bis. Le format officiel de MiniMax H3 (le plus gros gain de qualité)

MiniMax H3 (et pi H3, qui est le même modèle) a son propre format de prompt, décrit dans ses guides officiels ([guide de base](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_base_en.md), [guide des références](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_ref_en.md)). Moodix envoie le prompt tel quel : c'est donc au MCP de l'écrire dans ce format. Le paramètre `minimax` de `moodix_create_video` le fait tout seul : tu donnes chaque image et ce qu'elle est (`subjects`), une phrase de résumé, les plans, ce qui ne doit pas changer, les sons.

Testé le 30/11/2026 sur la 4070, même scène (un hérisson croque un piment) :

| Essai | Résultat | Temps (5 s) |
| --- | --- | --- |
| pi H3 enchaîné | action très bien suivie, mais le perso dérive de bloc en bloc | 2 min 30 |
| LTX 2.5 + fiches | le plus net, mais c'est l'autre perso qui mange le piment | 3 min 50 |
| MiniMax Omni, prompt libre | persos fidèles aux fiches, mais le piment se dédouble | 5 min |
| MiniMax de base (20 étapes), prompt libre | persos fidèles, un seul piment | 9 min 50 |
| **MiniMax Omni, format officiel** | **persos fidèles, un seul piment qui garde sa morsure** | **5 min 25** |

## 8. Testé en vrai

Sur RTX 4070 12 Go. Chaque outil a tourné sur la vraie app (Moodix 0.6.509, 29/11/2026), dans un projet de test, puis vérifié à l'œil (aperçus, planches, conversation ouverte dans Moodix). Depuis, chaque mise à jour de Moodix est revérifiée avec `npm run smoke` ; dernière : **Moodix 0.7.5, le 17/12/2026** (état, modèles, projets, prises, aperçu).

| Ce qui a été fait | Temps |
| --- | --- |
| Créer, renommer un projet ; créer une conversation ; note ; import d'une image (préparée par le MCP) | < 1 s |
| Image Krea 2 512×768 avec LoRA LDR Toon 1,0 | 30 s |
| Retouche Qwen-Image-Edit (« le bouton devient bleu ») | 44 s |
| Upscale Real-ESRGAN ×4 · SeedVR2 ×2 (2048×2048) | 3 s · 15 s |
| Vidéo pi H3 brouillon 9:16 depuis une image, panoramique lent | 57 s |
| Interpolation RIFE ×2 · prolongation LTX 2.5 de 2 s · upscale vidéo ×2 | 4 s · 55 s · 23 s |
| Changer la caméra (20° à droite) | 3 min |
| Bruitage 3 s · musique 15 s | 1 min 11 · 32 s |
| Montage 3 plans + musique + bruitage, exporté en 9:16 | 3 s |
| Arrêt d'une génération lancée sans attendre (rien ne reste dans la conversation) | 3 s |
| Aperçu sans lancer : LTX 2.5 final 896×1600, 5 s | ~3 min 14 estimées |

Une vidéo pi H3 **finale** 768×1344 de 5 s prend environ 3 min.

## 9. Après une mise à jour de Moodix

Lance Moodix, puis :

```powershell
cd $HOME\Desktop\MOODIX\moodix-mcp
npm run smoke
```

Ce test lit tout sans rien générer (état, modèles, projets, prises, planche de la dernière prise). S'il finit par `OK`, le MCP marche avec la nouvelle version. Options : `node scripts/smoke.mjs --image` (une petite image, ~30 s de carte), `--video` (un brouillon pi H3, ~1 min), `--project=ANIMATION`. Il ne lance jamais rien si Moodix génère déjà.

## 10. Dépannage

- **« Moodix n'est pas lancé »** : demande à Claude de lancer Moodix (`moodix_launch`), ou ouvre Moodix avec son raccourci (bureau ou menu Démarrer). Une seule instance : jamais la version navigateur à côté de l'appli.
- **« Une opération GPU est déjà en cours »** : une génération tourne (peut-être la tienne dans le Studio). Claude l'attend avec `moodix_job`, sans jamais l'arrêter sans ta demande.
- **Un modèle marqué ✗ dans `moodix_status`** : ses fichiers manquent (par ex. après une nouvelle installation : Wan 2.2, TRELLIS, SCAIL-2). Moodix › Paramètres › Modèles, bouton « Localiser » sur la page du modèle.
- **Les chemins des prises sont faux** : le MCP cherche les données dans `%LOCALAPPDATA%\Moodix` ; si elles sont ailleurs, règle `MOODIX_DIR`.
- **Le MCP n'apparaît pas dans Claude** : `claude mcp list` ; relance une nouvelle session après `claude mcp add`.
- **Voir ce que fait le MCP** : ses messages vont dans les journaux MCP de Claude (stderr), jamais dans la conversation.

## 11. Comment ça marche (pour les curieux)

```
Claude ──(MCP, stdio)──> moodix-mcp ──(HTTP 127.0.0.1:8787, jeton de session)──> Moodix ──> moteur Python (GPU)
```

- `server.mjs` : point d'entrée, consignes données à Claude à la connexion.
- `lib/protocol.mjs` : le protocole MCP (JSON-RPC sur stdin/stdout), sans dépendance.
- `lib/moodix.mjs` : le client HTTP de Moodix (jeton lu sur `/api/bootstrap`, redemandé si Moodix redémarre).
- `lib/loras.mjs` : lit l'en-tête de tes fichiers LoRA (modèle, déclencheur), jamais leurs poids.
- `lib/tools.mjs` : les 31 outils et tes règles (Qwen verrouillé, pièges de Krea, garde-fou d'univers) ; les conversations s'écrivent par `/api/history/save` avec la révision lue, comme la page ; une création suit le même chemin que le bouton « Générer » du Studio : proposition → révision (taille, réglages) → exécution → suivi.
- `lib/sources.mjs` : « PRISE 12@last », « #ref3 », formats.
- `lib/continuity.mjs` : bible, séquences de plans, format officiel de MiniMax.
- `lib/atelier.mjs` : reprendre une prise, storyboard, recettes, pièges de Krea.
- `lib/look.mjs` : aperçus et planches avec FFmpeg (celui du PATH, ou celui de Moodix dans `engines\ffmpeg`).
- `tests/` : tests contre un faux Moodix ; `scripts/smoke.mjs` : test contre le vrai.
