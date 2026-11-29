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
- Les créations vont dans la conversation « Claude (MCP) » du projet choisi (paramètre project, ex. « ANIMATION ») : l'utilisateur les retrouve dans le Studio, la Pellicule et le Montage de Moodix. Chaque création reçoit un numéro de PRISE dans son projet.
- Sources (images de début/fin, références, vidéo à prolonger) : « PRISE 12 », « PRISE 12@last » (sa dernière image : pour enchaîner un plan exactement là où le précédent finit), « #ref3 », ou le chemin complet d'un fichier du PC.
- Prompts toujours en anglais, concrets et complets : le modèle ne connaît rien de la conversation. Vidéo : un paragraphe de 5 à 8 phrases au présent, dans l'ordre de l'action, avec l'allure exacte des personnages, le lieu, la lumière, la caméra, le rendu et le son (paroles entre guillemets dans leur langue).
- Séries d'animation : garde une « bible » des personnages (une description fixe de chacun, répétée mot pour mot dans chaque prompt), des images de référence (#ref) pour leur allure, et enchaîne les plans avec start_image = « PRISE n@last ». Le style LoRA se donne avec loras (Krea 2, LTX 2.5).
- Regarde ce que tu as fait : les images reviennent avec un aperçu ; pour une vidéo, moodix_look (planche d'images). Corrige et relance si ce n'est pas bon.
- Temps : une image Krea 2 ~10-30 s ; une vidéo pi H3 de 5 s en final ~3 min ; LTX 2.5 et MiniMax H3 plus longues. dry_run: true montre le plan et le temps estimé sans rien lancer. Avant une série de plusieurs vidéos, présente le plan à l'utilisateur et attends son accord.
- Si Moodix répond « Une opération GPU est déjà en cours », une génération tourne déjà (peut-être lancée par l'utilisateur) : attends-la avec moodix_job (wait: true), ne l'arrête jamais sans qu'il le demande.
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
