#!/usr/bin/env node
/**
 * Moodix MCP: Moodix (the local studio of images, videos and sounds) as tools of Claude, over stdio.
 *
 * It lives in its own folder, beside Moodix and never inside it: an update of Moodix replaces its own
 * sources (server.mjs, lib/, public/, runner/…) and would never see this one, and this one only speaks
 * to Moodix through the HTTP API its page uses. No npm dependency.
 *
 * Environment:
 *   MOODIX_URL       where Moodix listens (default http://127.0.0.1:8787)
 *   MOODIX_DIR       the folder of Moodix (default: the folder beside this one that holds server.mjs)
 *   MOODIX_PROJECT   the project the creations go to when none is named (default: inbox)
 *   MOODIX_MCP_STATE where the MCP keeps its conversation of each project (default: state.json here)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from './lib/protocol.mjs';
import { Moodix } from './lib/moodix.mjs';
import { createTools } from './lib/tools.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));

/** The folder of Moodix: MOODIX_DIR, else a folder beside this one whose package.json is Moodix's. */
function moodixFolder() {
  if (process.env.MOODIX_DIR) return resolve(process.env.MOODIX_DIR);
  // Moodix installé (0.7+) : ses données dans %LOCALAPPDATA%\Moodix, le programme à part (Programs\Moodix).
  const installed = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Moodix') : '';
  if (installed && existsSync(join(installed, 'moodix.sqlite'))) return installed;
  const parent = dirname(here);
  for (const name of ['Local-AI-Chat-Vision-GGUF-WebUI', ...safeList(parent)]) {
    const folder = join(parent, name);
    try {
      if (JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).name === 'atelier-local') return folder;
    } catch {
      // Not Moodix.
    }
  }
  return '';
}
function safeList(folder) {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

export const INSTRUCTIONS = `Moodix est le studio local de l'utilisateur (son appli, faite avec un ami) : il génère images, vidéos, musiques et bruitages sur SA carte graphique (RTX 4070, 12 Go), une génération à la fois. Ces outils font ce que fait le Studio de Moodix à la main.

Méthode :
- Commence par moodix_status (Moodix tourne-t-il ? une génération est-elle déjà en cours ?), puis moodix_models une fois pour connaître les modèles prêts, leurs durées et les LoRA.
- Projets et conversations comme dans Moodix : un projet (ex. « LE BOUTON ») contient des conversations (ex. « Épisode 1 », « Épisode 2 »). moodix_projects (create / use) choisit le projet actuel, moodix_conversations (create / use / list) la conversation actuelle. Chaque création s'écrit dans la conversation actuelle comme une création du Studio : une carte avec son numéro de PRISE, que le chat de Moodix voit aussi. Le paramètre conversation d'une création la met ailleurs (un titre nouveau crée la conversation). Sans rien choisir : la conversation « Claude (MCP) » du projet.
- Avant de continuer un travail existant (« fais la suite de l'épisode 1 »), lis sa conversation (moodix_conversations action read) et ses prises (moodix_library) : les consignes de l'utilisateur y sont (modèle, taille, LoRA, style). Garde le même modèle, la même taille et le même format que les prises précédentes sauf s'il demande autre chose. Sans consigne : vidéo TikTok/Reels = format 9:16, quality final.
- LoRA : l'utilisateur a ses LoRA de style et veut qu'on s'en serve. moodix_loras les liste (nom court, modèle, mot déclencheur) : montre-lui la liste quand il choisit un style, et accepte ses mots (« mon LoRA rétro », « cyber goth »). Ils s'appliquent aux images Krea 2 (loras de moodix_create_image, le déclencheur est ajouté tout seul). pi H3 et MiniMax H3 n'en prennent pas dans Moodix : le style d'une vidéo vient de son image de départ, faite avec Krea 2 et les LoRA. Dis-lui toujours quels LoRA tu as utilisés.
- Caméra, TOUS les cas :
  · Vidéo : camera (+ camera_speed) de moodix_create_video, un mouvement pendant le plan : dolly_in/out, truck, pan, tilt_up/down, zoom, handheld, follow. orbit et crane sont refusés (pas fiables par le prompt). Pour la DA Fantasy : dolly_in ou tilt_up, slow.
  · Vidéo déjà faite, vue d'un autre angle (vraie rotation autour de la scène) : moodix_refilm (azimuth, elevation, distance ; camera_start si la caméra bouge).
  · Image : angle de moodix_create_image = { view (front, front_right, right, back_right, back, back_left, left, front_left), height (low = contre-plongée, level, elevated = plongée, high), shot (close, medium, wide) }. Avec Krea 2 / MOSS : l'angle de l'image créée. Avec Qwen-Image-Edit + source : la même image remontrée sous cet angle (le « Changer la caméra » d'une image dans Moodix ; jamais essayé encore par l'utilisateur : le dire, et montrer le résultat avant d'en faire une série).
- 3D (moodix_create_object) : TRELLIS.2 (défaut, plus fidèle, quality 512 ou 1024) ou TRELLIS, d'après 1 à 4 vues du même objet. Une image Krea 2 faite exprès marche le mieux (objet seul, entier, fond gris uni, lumière studio). Plusieurs minutes de carte : demander avant. Le résultat se fait tourner dans Moodix.
- MOSS Image (model moss) : les images avec du TEXTE écrit dedans (affiches, titres, mises en page) ; pas de LoRA. Wan 2.2 (model wan22) : anime une image, sans son, 2 à 5 s. Si moodix_status montre ✗ pour un modèle, ses fichiers manquent : le dire à l'utilisateur (Moodix › Paramètres › Modèles), ne pas tenter.
- Quand l'utilisateur commence un nouvel épisode ou un nouveau sujet, crée sa conversation (moodix_conversations create, avec le pitch dans brief). Mets une phrase en français dans message à chaque création (ce qu'est ce plan), et écris le plan de l'épisode ou la bible des personnages avec moodix_note : la conversation dans Moodix doit se lire comme une vraie discussion.
- Sources (images de début/fin, références, vidéo à prolonger) : « PRISE 12 », « PRISE 12@last » (sa dernière image : pour enchaîner un plan exactement là où le précédent finit), « #ref3 », ou le chemin complet d'un fichier du PC.
- Prompts toujours en anglais, concrets et complets : le modèle ne connaît rien de la conversation. Vidéo : un paragraphe de 5 à 8 phrases au présent, dans l'ordre de l'action, avec l'allure exacte des personnages, le lieu, la lumière, la caméra, le rendu et le son (paroles entre guillemets dans leur langue).
- CONTINUITÉ, la méthode de l'utilisateur pour tout film ou épisode (des plans qui se suivent, sans saccade) :
  1. La bible d'abord (moodix_bible) : la description fixe de chaque personnage et du monde, avec leurs images de référence (une planche faite avec Krea 2 + son LoRA). Ensuite chaque création nomme ses personnages avec cast : la bible est ajoutée mot pour mot, c'est ce qui garde les visages.
  2. UNE seule image de départ (Krea 2 + LoRA + cast). Jamais une nouvelle image Krea par plan : chaque image change le lieu et les visages, « on comprend rien ». Pas d'image de fin imposée, sauf si elle vient de la même scène.
  3. Les plans se tournent avec moodix_sequence : chaque plan part de la dernière image du précédent (continue : l'action continue) ; un changement d'angle (angle) refait le même instant sous un autre angle puis l'anime, comme une coupe de film d'animation ; la dernière image est nettoyée après quelques enchaînements pour que la qualité ne dérive pas. Montre d'abord le plan (action plan), attends son accord, puis run.
  4. Plans longs : sans durée, une vidéo dure la durée longue de l'utilisateur (moodix_defaults, 7 s au départ) : moins de raccords, moins de prises.
  5. Au montage (moodix_montage), un plan qui part de la dernière image du précédent commence à sa 2e image (from = 1/24 s) : moodix_sequence status donne ces plans tout prêts.
  6. Pour tester toute l'histoire vite : quality draft, puis la même séquence en final.
- MINIMAX H3 / PI H3, ce qui marche le mieux (testé le 30/11/2026 sur sa 4070, même scène avec chaque modèle) :
  · MiniMax H3 Omni (rapide, ~5 min pour 5 s) avec en références l'image du décor + la fiche de chaque personnage : les visages et le lieu restent ceux des fiches, plan après plan, sans dérive. C'est le modèle à préférer pour l'animation ; on coupe entre les plans, comme un film d'animation.
  · Toujours le FORMAT OFFICIEL de MiniMax : paramètre minimax de moodix_create_video (subjects = chaque image et ce qu'elle est, summary, style, shots, keep, soundscape, music) au lieu d'un prompt libre. Avec ce format, Omni a gardé un seul piment avec sa morsure, là où un prompt libre le dédoublait ; aussi bon que la version de base à 20 étapes, en deux fois moins de temps.
  · Dans les plans : une action par plan, l'ordre des gestes, le nombre et l'état des objets (« exactly one chili, it keeps its bite mark »), la caméra en mots du guide (« The camera pushes in with small amplitude at slow speed »), aucun texte ni personnage en plus.
  · version « de base » (20 étapes, ~10 min pour 5 s) : un cran plus fidèle encore, pour un plan qui doit être parfait.
  · pi H3 enchaîné sur PRISE n@last : seulement pour prolonger une action sans coupure, deux fois au plus (il dérive : le perso change de bloc en bloc). LTX 2.5 : le plus net, mais il ne suit pas bien l'action.
  Le style LoRA se donne avec loras (Krea 2, LTX 2.5).
- Regarde ce que tu as fait : les images reviennent avec un aperçu ; pour une vidéo, moodix_look (planche d'images). Corrige et relance si ce n'est pas bon.
- Temps : une image Krea 2 ~10-30 s ; une vidéo pi H3 de 5 s en final ~3 min ; LTX 2.5 et MiniMax H3 plus longues. dry_run: true montre le plan et le temps estimé sans rien lancer. Avant une série de plusieurs vidéos, présente le plan à l'utilisateur et attends son accord.
- Si Moodix répond « Une opération GPU est déjà en cours », une génération tourne déjà (peut-être lancée par l'utilisateur) : attends-la avec moodix_job (wait: true), ne l'arrête jamais sans qu'il le demande.
- FILE D'ATTENTE : pour enchaîner plusieurs créations sans attendre, moodix_file action=ajouter avec toute la liste (après l'accord de l'utilisateur) ; le MCP les fait l'une après l'autre et rend la main tout de suite. moodix_file voir donne les PRISES faites. Pendant ce temps, continue le reste (montage, Resolve).
- ATELIER (1.8.0), pour aller vite sans se répéter :
  · Refaire une prise validée en changeant UN détail (« refais la 1024 en ajoutant les God Hand ») : moodix_reprendre depuis = le chemin du fichier (ou PRISE n), avec ajout / remplacer / retirer. Même prompt mot pour mot, même seed, mêmes LoRA, même taille ; copies = plusieurs essais. Ne jamais réécrire tout le prompt, ne jamais passer par Qwen pour ça.
  · Un fichier de sortie de Moodix donné comme source est reconnu comme sa vraie prise (pas réimporté) : le chemin complet est la façon fiable de nommer une prise.
  · Après une file : moodix_file action=attendre (rend les PRISES + une planche avec les numéros écrits) au lieu de surveiller les fichiers. moodix_planche compare des prises entre elles et avec les images de référence (RÉF) : la regarder AVANT de montrer quoi que ce soit, et ne montrer que ce qui tient la comparaison.
  · Le storyboard de l’utilisateur : storyboard = { fichier, etape } sur une création de la file ou dans moodix_reprendre dit où elle ira ; moodix_storyboard ajouter / voir / choix (ses clics, quand il dit « c’est trié »).
- BON DU PREMIER COUP (1.10.0, l’utilisateur : « pourquoi on prend du temps ? les images que je kiffe, je les ai sélectionnées ») :
  · AVANT d’écrire une image d’un projet qui a un storyboard : moodix_storyboard action=gouts. Ses images choisies, avec leur prompt entier, SONT son goût. Pars du prompt de la plus proche (moodix_reprendre depuis son fichier, ou ses phrases mot pour mot) ; ne réécris jamais un prompt de zéro.
  · Ce qu’il garde : UN sujet, gros plan ou plan moyen, fond simple, UNE action, une seule chose forte (les yeux rouges, le sang). Un plan large = le décor sans détail de visage. Une scène compliquée = plusieurs gros plans, pas une seule image.
  · Krea refuse ses pièges connus (membre en moins, plan large + yeux) : réécris le plan ; piege_assume seulement avec les mots de l’utilisateur.
  · Rien ne va tout seul dans son storyboard : après moodix_file attendre, note chaque image sur 10 (grille donnée) et moodix_file action=valider ids=[…] seulement les 10/10. Les autres : une ligne pour dire pourquoi, et refaire (1 à 2 essais).
  · QWEN-IMAGE-EDIT EST INTERDIT (règle de l’utilisateur, 07/12/2026 : « je t’avais dit de pas utiliser Qwen ») sauf s’il le demande LUI-MÊME dans son message : moodix_create_image le refuse tant que qwen_demande ne recopie pas ses mots. TOUTE retouche (ajouter, enlever, une blessure, un vêtement, un geste, le sol, les yeux) = moodix_reprendre : Krea, même prompt mot pour mot, même seed, une phrase changée, 1 à 2 essais. Si Krea ignore le changement, mets-le juste après le nom du personnage (Krea écoute surtout le début du prompt) ; s’il échoue encore, dis-le à l’utilisateur au lieu de changer d’outil.
  · Blocs validés : moodix_recette enregistre un passage de prompt validé (ou le prompt entier d’une prise) ; {{nom}} dans un prompt le recopie mot pour mot.
- Film final : moodix_montage assemble les prises (plans + musique + bruitages) dans la Bobine de Moodix et exporte le film.`;

const appDir = moodixFolder();
const moodix = new Moodix({ url: process.env.MOODIX_URL || 'http://127.0.0.1:8787', appDir });
const server = new McpServer({
  name: 'moodix',
  version,
  instructions: INSTRUCTIONS,
  tools: createTools({
    moodix,
    appDir,
    stateFile: process.env.MOODIX_MCP_STATE || join(here, 'state.json'),
    defaultProject: process.env.MOODIX_PROJECT || 'inbox',
  }),
});
server.onClose = () => process.exit(0);
server.start();
server.log(`prêt (v${version}) · Moodix ${moodix.base.host}${appDir ? ` · dossier ${appDir}` : ' · dossier introuvable (MOODIX_DIR)'}${existsSync(appDir) ? '' : ''}`);
