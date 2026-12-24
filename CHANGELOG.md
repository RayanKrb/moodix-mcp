# Historique des versions — Moodix MCP

## 1.13.0 — 24/12/2026
Pour **Moodix 0.7.288**.
- **Maquettes HTML** : `moodix_conversations action=read` liste celles que Moodix AI a montrées dans la conversation (dernière version de chacune, taille, fichier).
- **Création arrêtée** : l'arrêt dit où elle en était (« arrêtée à 42 % »).
- Modèles, réglages, règle des prompts courts (140 caractères) et file de Moodix : comparés à la 0.7.232, inchangés pour le MCP.
- Vérifié sur Moodix 0.7.288 (état, file, conversations, aperçus ; sans génération). 49 tests.

## 1.12.0 — 23/12/2026
Pour **Moodix 0.7.232**.
- **Prompts courts de Krea 2** : sans image source, Moodix réécrit maintenant un prompt de moins de 140 caractères, et rien dans la demande ne permet de l'empêcher. L'aperçu et le résultat le disent, et la prise montre le texte vraiment utilisé (« réécrit par Moodix »). À partir de 140 caractères, le prompt part mot pour mot.
- **`moodix_reprendre`** repart du prompt vraiment utilisé quand Moodix l'avait réécrit, et prévient si le nouveau est trop court pour partir tel quel.
- **File de Moodix** (celle du Studio et du Chat) : visible dans `moodix_status` et `moodix_file action=voir` ; la file de Claude attend qu'elle soit vide avant de lancer la suite.
- **Nouvelle version de Moodix** annoncée par `moodix_status` quand l'appli en propose une.
- Vérifié sur Moodix 0.7.232 (état, file, aperçus image et reprise ; sans génération). 47 tests.

## 1.11.0 — 17/12/2026
- **Storyboard retiré du MCP** (l'utilisateur : « on s'en ballec ») : plus d'outil `moodix_storyboard`, plus de paramètre `storyboard` dans `moodix_file` et `moodix_reprendre`, plus d'action `valider` ni de notation sur 10 après `attendre`. Son appli Storyboard et ses fichiers ne sont pas touchés.
- Le refus d'un piège de Krea renvoie vers `moodix_reprendre` depuis une image gardée. 30 outils, 44 tests.

## 1.10.3 — 17/12/2026
- **Moodix 0.7.5 installé** (installeur : le programme dans `%LOCALAPPDATA%\Programs\Moodix`, les données dans `%LOCALAPPDATA%\Moodix`) : le MCP trouve tout seul le dossier des données (prises, `output`, FFmpeg dans `engines\ffmpeg`), et `moodix_launch` ouvre l'appli installée. L'ancien dossier `Local-AI-Chat-Vision-GGUF-WebUI` n'est plus utilisé.
- **`moodix_replace_character`** : `subject` (qui remplacer dans la vidéo, « girl, umbrella ») et `reference_subject` (qui est le personnage de l'image), les « Qui remplacer » / « Qui dessiner » du Studio 0.7.5.
- Vérifié sur Moodix 0.7.5 (état, modèles, prises, aperçu ; sans génération). 46 tests.

## 1.10.2 — 09/12/2026
- Le garde-fou ne refuse plus : une création qui nomme un univers est **rangée d'office** dans la conversation de cet univers (la plus récente), qui devient l'actuelle ; le résultat le dit (« Rangée dans … »). Lui : « faut qu'à chaque fois qu'on génère, ce soit dans le bon dossier ».

## 1.10.1 — 09/12/2026
- **Garde-fou de conversation** (16 prises One Piece parties dans Attack on Titan et Solo Leveling ; lui : « améliore le MCP, évite de te tromper ») : avant toute création, si le prompt nomme l’univers d’une autre conversation du projet (« One Piece », « Attack on Titan »… = le titre avant « — »), rien n’est lancé et l’erreur donne la bonne conversation. Vaut aussi pour la file (`moodix_file`). 45 tests.

## 1.10.0 — 07/12/2026
Pour des images bonnes du premier coup (l’utilisateur : « pourquoi on prend du temps ? les images que je kiffe, je les ai sélectionnées »).
- **`moodix_storyboard action=gouts`** : pour chaque étape, l’image qu’il a choisie avec son prompt entier, sa seed et ses LoRA (fichier retrouvé même avec un `*` dans le storyboard), puis les étapes à refaire avec ses mots. On part de ces prompts au lieu d’en réécrire.
- **Pièges de Krea refusés avant de lancer** (`moodix_create_image`, et dès l’ajout dans la file) : membre en moins, plan large + détail des yeux (pas « héros dans une foule » : il a aimé 1072 et 1085). Le refus dit comment recadrer ; `piege_assume` (ses mots) pour passer outre.
- **Rien ne va tout seul dans son storyboard** : une création de la file garde son étape, et `moodix_file action=valider ids=[…]` l’y range une fois notée 10/10. `attendre` rappelle la grille de notation.
- Guide du MCP : la méthode « bon du premier coup ». 44 tests.

## 1.9.1 — 07/12/2026
- **Qwen-Image-Edit verrouillé** (règle de l'utilisateur : « je t'avais dit de pas utiliser Qwen ») : `moodix_create_image` le refuse, même via un angle sur une source, tant que `qwen_demande` ne recopie pas ses propres mots. Le refus renvoie vers `moodix_reprendre` (Krea, même prompt, même seed, une phrase changée, 1 à 2 essais ; changement mis juste après le nom du personnage si Krea l'ignore).
- Guide et description des outils réécrits dans ce sens (plus d'exception « changer un détail / une blessure »).
- `moodix_file action=attendre` réparé (« context is not defined »).
- 42 tests.

## 1.9.0 — 06/12/2026
- **3D : `moodix_create_object`** (« Objet 3D » du Studio) : TRELLIS.2 (défaut, quality 512 / 1024) ou TRELLIS, d'après 1 à 4 vues du même objet ; réglages detail, texture, steps, cfg ; passe aussi par la file d'attente. Un objet 3D est dit dans le résultat (pas d'aperçu : il se fait tourner dans Moodix).
- **Angle de caméra des images** (`angle` de `moodix_create_image`, comme la boule du Studio, Moodix 0.6.521) : côté, hauteur, distance. Krea 2 / MOSS Image : l'angle de l'image créée ; Qwen-Image-Edit + source : la même image remontrée sous cet angle (« Changer la caméra » d'une image, Moodix 0.6.612).
- Guide du MCP : la caméra dans tous les cas (vidéo, refilm, image), la 3D, MOSS Image (texte dans l'image), Wan 2.2, et que faire d'un modèle marqué ✗ (fichiers manquants).
- Règle Qwen-Image-Edit complétée : ajouter ou DÉPLACER un personnage d'après sa référence ; toujours repartir de l'image Krea d'origine, jamais d'une image déjà sortie de Qwen.
- Vérifié sur Moodix 0.6.850 (aperçus sans génération). 31 outils, 42 tests.

## 1.8.1 — 06/12/2026
- **`moodix_launch` ouvre l'application Moodix (`Moodix.exe`)**, plus `Lancer-Windows.cmd` : son `--open` ouvrait aussi Moodix dans le navigateur, à côté de l'appli (deux instances). Sans Moodix.exe, il le dit au lieu de lancer la version navigateur.
- Message « Moodix n'est pas lancé » : renvoie vers l'application.
- Vérifié avec Moodix 0.6.850.

## 1.8.0 — 05/12/2026
- **`moodix_reprendre`** : refaire une prise validée (même prompt mot pour mot, seed, LoRA, taille, modèle) en ajoutant / remplaçant / retirant seulement un passage ; plusieurs essais (`copies`) ; passe par la file.
- **`moodix_planche`** : plusieurs prises côte à côte sur une image, numéros écrits dessus, images de référence (RÉF) en premier.
- **`moodix_storyboard`** : ajoute des prises en haut d'une étape du storyboard.json de l'appli Storyboard, liste les étapes, relit les choix (storyboard_choix.json).
- **`moodix_recette`** : blocs de prompt validés, rappelés par `{{nom}}` dans n'importe quel prompt.
- File d'attente : `attendre` (PRISES + planche), `planche`, `copies`, rangement automatique dans le storyboard, résultats courts (PRISE + fichier), `voir` court par défaut.
- Un fichier de sortie de Moodix donné comme source = sa vraie prise (plus de réimport en référence) ; `moodix_look` d'un fichier dit sa prise et son prompt.
- `moodix_job` dit clairement quand rien ne tourne et qu'il montre la dernière génération terminée.
- 30 outils, 40 tests. Moodix lui-même n'est pas modifié.

## 1.7.0 — 03/12/2026
- **File d'attente** `moodix_file` : plusieurs créations données en une fois, faites l'une après l'autre par le MCP pendant que Claude continue (voir, retirer, vider, pause, reprendre). Une génération lancée ailleurs est attendue avant la suivante.
- 26 outils, 36 tests.

## 1.6.0 — 30/11/2026
- MiniMax H3 : choix de la version (« Omni » rapide ou « De base » 20 étapes) et format officiel des prompts (`minimax`).

## 1.5.0 — 29/11/2026
- Continuité sans saccade : bible des personnages (`moodix_bible`), plans enchaînés (`moodix_sequence`), durée longue par défaut (`moodix_defaults`).

## 1.4.0 — 29/11/2026
- Les LoRA : liste par modèle, noms courts, mot déclencheur ajouté tout seul.

## 1.3.0 — 29/11/2026
- Tous les outils testés sur la vraie app ; corrections trouvées en route.

## 1.2.0 — 29/11/2026
- Lire une conversation ; mouvements de caméra pas fiables refusés comme dans le Studio.

## 1.1.0 — 29/11/2026
- Projets et conversations comme dans Moodix : chaque création s'écrit dans sa discussion.

## 1.0.0 — 29/11/2026
- Premier MCP : piloter Moodix depuis Claude (18 outils, sans dépendance).
