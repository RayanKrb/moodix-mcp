import test from 'node:test';
import assert from 'node:assert/strict';
import { editPrompt, expandRecipes, kreaTraps, takesOf, trapsText } from '../lib/atelier.mjs';

const PROMPT = 'A colossal hand. On the fingertips stand the four God Hand as tiny black silhouettes. Behind it a black sun.';

test('editPrompt garde tout mot pour mot sauf ce qui change', () => {
  assert.equal(editPrompt(PROMPT, { ajout: 'Heavy grain.' }), PROMPT + ' Heavy grain.');
  assert.equal(
    editPrompt(PROMPT, { remplacer: [{ de: 'as tiny black silhouettes', par: 'as dark backlit silhouettes' }] }),
    'A colossal hand. On the fingertips stand the four God Hand as dark backlit silhouettes. Behind it a black sun.',
  );
  assert.equal(editPrompt(PROMPT, { ajout: 'Red ash.', avant: 'Behind it' }), 'A colossal hand. On the fingertips stand the four God Hand as tiny black silhouettes. Red ash. Behind it a black sun.');
  assert.equal(editPrompt(PROMPT, { retirer: [' Behind it a black sun.'] }), 'A colossal hand. On the fingertips stand the four God Hand as tiny black silhouettes.');
  assert.throws(() => editPrompt(PROMPT, { remplacer: [{ de: 'giant palm', par: 'x' }] }), /Pas trouvé mot pour mot/);
});

test('expandRecipes remplace {{nom}} et refuse un nom inconnu', () => {
  const recettes = { 'eclipse-sol': { texte: 'an endless sea of giant smooth blood-red human faces' } };
  assert.equal(expandRecipes('Ground: {{ Eclipse-Sol }}.', recettes), 'Ground: an endless sea of giant smooth blood-red human faces.');
  assert.equal(expandRecipes('rien', recettes), 'rien');
  assert.throws(() => expandRecipes('{{inconnue}}', recettes), /Recette inconnue/);
});

test('takesOf lit les prises et fichiers d’un résultat', () => {
  const got = takesOf({ content: [{ type: 'text', text: '✅ Image créée\nPRISE 1032 · image · Krea 2\n  fichier : C:\out\a.png\n  ids : run x' }] });
  assert.deepEqual(got.takes, [1032]);
  assert.deepEqual(got.files, ['C:\out\a.png']);
});

test('kreaTraps : les plans que Krea rate, pas ceux qu’il réussit', () => {
  const names = prompt => kreaTraps(prompt).map(item => item.piege);
  assert.equal(names('Extreme close-up of young Guts from Berserk screaming, his eyes glowing red.').length, 0);
  assert.equal(names('Extreme wide shot of the Eclipse, a sea of red faces, no people.').length, 0);
  assert.match(names('Guts kneeling, severed left arm, blood.')[0], /membre/);
  assert.match(names('Guts missing his left arm, shirtless.')[0], /membre/);
  assert.match(names('Extreme wide shot, Guts stands far away, his eyes glowing red.')[0], /plan large/);
  assert.equal(names('Guts swinging a greatsword amid hundreds of Apostles, eyes glowing red.').length, 0); // la 1072 qu’il aime
  assert.match(trapsText(kreaTraps('severed arm')), /piege_assume/);
});
