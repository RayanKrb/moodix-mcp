# Historique des versions — Moodix MCP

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
