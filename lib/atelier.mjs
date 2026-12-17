/**
 * L'atelier (1.8.0) : ce qui fait gagner du temps entre deux créations, sans rien changer à Moodix.
 *
 *   - reprendre une prise validée : son prompt, sa seed, ses LoRA, sa taille, avec seulement une phrase ajoutée
 *     ou remplacée (editPrompt) ;
 *   - des blocs de prompt validés, rappelés par {{nom}} (expandRecipes) ;
 *   - les pièges de Krea, refusés avant de lancer (kreaTraps) ;
 *   - ce qu'une création a donné, lu dans son résultat (takesOf).
 *
 * Rien ici ne parle à Moodix : des fonctions pures.
 */
import { resolve } from 'node:path';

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

// ------------------------------------------------------------------ les pièges de Krea (1.10.0)
// Ce que Krea 2 rate à chaque fois sur ses projets (Berserk, 06-07/12/2026) : on s'arrête AVANT de lancer, au lieu
// de refaire 5 fois. Les images qu'il garde : un seul sujet en gros plan, fond simple, une seule chose forte.
const WIDE = /\b(extreme wide|wide shot|wide angle|establishing shot|full[- ]body|long shot|from (far|miles) away|seen from afar|aerial view)\b/i;
const FACE_DETAIL = /\b(his|her) (eyes?|gaze|expression|face|teeth|tears|pupils)\b/i;
const AMPUTATION = /\b(severed|stumps?|one-armed|amputat\w*|missing (his|her|the|an?|one) (left |right )?(arm|hand|leg)|without (his|her|an?) (left |right )?(arm|hand|leg)|cut(s|ting)? off (his|her|the) (left |right )?(arm|hand|leg))\b/i;

/** The traps of Krea 2 found in a prompt: [{ piege, conseil }] (empty: nothing known to fail). */
export function kreaTraps(prompt) {
  const text = String(prompt ?? '');
  const found = [];
  if (AMPUTATION.test(text))
    found.push({
      piege: 'membre en moins (bras / main coupés)',
      conseil: 'Krea ignore « un bras en moins » (678, 1091-1097 ratées) : cadre de façon que le membre ne se voie pas (gros plan du visage, épaule hors champ) ou montre seulement la lame / le sang en gros plan ; sinon dis à l’utilisateur que Krea n’y arrive pas.',
    });
  if (WIDE.test(text) && FACE_DETAIL.test(text))
    found.push({
      piege: 'plan large + détail du visage (yeux, regard, dents)',
      conseil: 'en plan large le visage fait quelques pixels : les yeux rouges ne se voient pas (1083, 1094, 1095 ratées). Fais deux images : un plan large sans détail de visage, puis un gros plan du regard.',
    });
  // Pas de piège « héros en action dans une foule » : il a aimé 1072 et 1085, qui en sont. Ne bloquer que ce qui
  // a raté à chaque fois.
  return found;
}

export function trapsText(traps) {
  return [
    'Piège connu de Krea, création PAS lancée (règle de l’utilisateur : des images bonnes du premier coup, pas 5 essais) :',
    ...traps.map(item => `- ${item.piege} : ${item.conseil}`),
    'Réécris le plan (un sujet, gros plan, une action) en repartant du prompt d’une image qu’il a gardée (moodix_reprendre depuis son fichier). ' +
      'Si l’utilisateur veut quand même ce plan, recopie ses mots dans piege_assume.',
  ].join('\n');
}
