/**
 * L'atelier (1.8.0) : ce qui fait gagner du temps entre deux créations, sans rien changer à Moodix.
 *
 *   - reprendre une prise validée : son prompt, sa seed, ses LoRA, sa taille, avec seulement une phrase ajoutée
 *     ou remplacée (editPrompt) ;
 *   - des blocs de prompt validés, rappelés par {{nom}} (expandRecipes) ;
 *   - le storyboard de l'utilisateur (storyboard.json de son appli Storyboard) rempli tout seul (addToStoryboard),
 *     et ses choix relus (choicesText) ;
 *   - ce qu'une création a donné, lu dans son résultat (takesOf).
 *
 * Rien ici ne parle à Moodix : des fonctions pures et des fichiers JSON du dossier du projet.
 */
import { existsSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export class AtelierError extends Error {}

const normal = text =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** A path as one way of writing it, to compare two paths of Windows (case, slashes). */
export const samePath = path => resolve(String(path ?? '')).replace(/\\/g, '/').toLowerCase();

/**
 * A prompt changed as asked, the rest kept word for word: `remplacer` [{ de, par }] (each `de` must be in it),
 * `retirer` [texte], `ajout` (a sentence added at the end, or `avant` a given sentence of it).
 */
export function editPrompt(prompt, { ajout = '', avant = '', remplacer = [], retirer = [] } = {}) {
  let text = String(prompt ?? '');
  const missing = [];
  for (const item of remplacer ?? []) {
    if (!item?.de) continue;
    if (!text.includes(item.de)) missing.push(item.de);
    else text = text.split(item.de).join(item.par ?? '');
  }
  for (const piece of retirer ?? []) {
    if (!piece) continue;
    if (!text.includes(piece)) missing.push(piece);
    else text = text.split(piece).join('');
  }
  if (missing.length)
    throw new AtelierError(
      `Pas trouvé mot pour mot dans le prompt de départ : ${missing.map(item => `« ${item.slice(0, 120)} »`).join(' ; ')}. Recopie le passage exact (moodix_library take).`,
    );
  if (ajout) {
    const sentence = String(ajout).trim();
    if (avant) {
      if (!text.includes(avant)) throw new AtelierError(`« ${avant.slice(0, 120)} » n’est pas dans le prompt de départ : impossible d’ajouter avant.`);
      text = text.replace(avant, `${sentence} ${avant}`);
    } else text = `${text.trim()} ${sentence}`;
  }
  return text.replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,;])/g, '$1').trim();
}

/** {{nom}} remplacé par le bloc validé de ce nom ; un nom inconnu est une erreur (jamais un prompt troué). */
export function expandRecipes(text, recipes = {}) {
  if (typeof text !== 'string' || !text.includes('{{')) return text;
  const byName = new Map(Object.entries(recipes).map(([name, value]) => [normal(name), value]));
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, name) => {
    const found = byName.get(normal(name));
    if (!found) throw new AtelierError(`Recette inconnue : {{${name}}}. Recettes : ${[...byName.keys()].join(', ') || 'aucune'} (moodix_recette).`);
    return found.texte;
  });
}

/** The takes and files a creation gave, read in its result (its text, or the content of a tool). */
export function takesOf(result) {
  const text =
    typeof result === 'string' ? result : (result?.content ?? []).map(part => (part.type === 'text' ? part.text : '')).join('\n');
  const takes = [...text.matchAll(/PRISE (\d+)/g)].map(match => Number(match[1]));
  const files = [...text.matchAll(/fichier : (.+)/g)].map(match => match[1].trim());
  return { takes: [...new Set(takes)], files: [...new Set(files)], text };
}

// ------------------------------------------------------------------ storyboard.json (appli Storyboard)
/** The storyboard.json of a project: the file itself, or the folder of the project that holds it. */
export function storyboardFile(path) {
  if (!path) throw new AtelierError('Donne le chemin du storyboard.json (ou du dossier du projet).');
  let file = resolve(String(path).replace(/^["']|["']$/g, ''));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'storyboard.json');
  if (!existsSync(file)) throw new AtelierError(`Storyboard introuvable : ${file}`);
  return file;
}

async function readJson(file) {
  return JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, ''));
}

/** The step asked: its number (1 = the first) or its name (or a part of it). */
export function stepOf(board, wanted) {
  const steps = board?.etapes;
  if (!Array.isArray(steps) || !steps.length) throw new AtelierError('Ce storyboard n’a pas d’étapes.');
  if (Number.isInteger(Number(wanted)) && String(wanted).trim() !== '') {
    const index = Number(wanted) - 1;
    if (!steps[index]) throw new AtelierError(`Pas d’étape ${wanted} : le storyboard en a ${steps.length}.`);
    return { step: steps[index], number: index + 1 };
  }
  const word = normal(wanted);
  const index = steps.findIndex(step => normal(step.nom) === word);
  const loose = index >= 0 ? index : steps.findIndex(step => normal(step.nom).includes(word));
  if (loose < 0) throw new AtelierError(`Étape introuvable : « ${wanted} ». Étapes : ${steps.map((step, i) => `${i + 1}. ${step.nom}`).join(' ; ')}`);
  return { step: steps[loose], number: loose + 1 };
}

/**
 * Takes put at the top of a step (`prises` for images, `clips` for videos), as the user's app shows them: the
 * newest first. A file already there moves to the top with its new note.
 */
export function insertInBoard(board, wanted, items, kind = 'image') {
  const { step, number } = stepOf(board, wanted);
  const key = kind === 'clip' || kind === 'video' || kind === 'vidéo' ? 'clips' : 'prises';
  const list = Array.isArray(step[key]) ? step[key] : [];
  const added = items.map(item => ({
    ...(Number.isInteger(item.prise) ? { prise: item.prise } : {}),
    fichier: String(item.fichier).replace(/\\/g, '/'),
    ...(item.note ? { note: item.note } : {}),
  }));
  const names = new Set(added.map(item => samePath(item.fichier)));
  step[key] = [...added, ...list.filter(item => !names.has(samePath(item.fichier)))];
  return { number, name: step.nom, key, count: added.length };
}

export async function addToStoryboard(path, wanted, items, kind = 'image') {
  const file = storyboardFile(path);
  const board = await readJson(file);
  const done = insertInBoard(board, wanted, items, kind);
  await writeFile(file, JSON.stringify(board, null, 2) + '\n', 'utf8');
  return { ...done, file };
}

export async function boardText(path) {
  const file = storyboardFile(path);
  const board = await readJson(file);
  return [
    `Storyboard « ${board.titre ?? ''} » · ${file}`,
    ...(board.etapes ?? []).map((step, index) => {
      const takes = (step.prises ?? []).slice(0, 6).map(item => item.prise ?? '?').join(', ');
      const clips = (step.clips ?? []).slice(0, 4).map(item => item.prise ?? '?').join(', ');
      return `Étape ${index + 1}, ${step.nom} : ${step.prises?.length ?? 0} images${takes ? ` (${takes}…)` : ''}, ${step.clips?.length ?? 0} clips${clips ? ` (${clips}…)` : ''}`;
    }),
  ].join('\n');
}

/** What the user clicked in the app (storyboard_choix.json beside the storyboard), step by step. */
export async function choicesText(path) {
  const file = storyboardFile(path);
  const chosen = join(file, '..', 'storyboard_choix.json');
  if (!existsSync(chosen)) return 'Pas encore de choix : storyboard_choix.json n’existe pas (rien cliqué dans l’appli).';
  const data = await readJson(chosen);
  const steps = data.resume ?? data.etapes ?? [];
  return [
    `Choix de l’utilisateur (mis à jour le ${data.maj ?? '?'}) :`,
    ...steps.map(step =>
      [
        `Étape ${step.etape}, ${step.nom} : image ${step.image_choisie || '—'}, clip ${step.clip_choisi || '—'}`,
        step.monte ? ' · monté' : '',
        step.demande ? ` · demande : « ${step.demande} »` : '',
        step.mot ? ` · mot : « ${step.mot} »` : '',
        step.idee_clip ? ` · idée de clip : « ${step.idee_clip} »` : '',
      ].join(''),
    ),
  ].join('\n');
}
