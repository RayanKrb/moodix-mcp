import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addToStoryboard, choicesText, chosenOf, editPrompt, expandRecipes, insertInBoard, kreaTraps, realFile, stepOf, takesOf, trapsText } from '../lib/atelier.mjs';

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

test('le storyboard : étape par numéro ou nom, prises en haut, sans doublon', async () => {
  const board = { titre: 'T', etapes: [{ nom: 'Regard de Guts', prises: [] }, { nom: 'Les God Hand apparaissent', prises: [{ prise: 1, fichier: 'C:/a.png' }] }] };
  assert.equal(stepOf(board, '2').number, 2);
  assert.equal(stepOf(board, 'god hand').number, 2);
  assert.throws(() => stepOf(board, '9'), /Pas d’étape 9/);
  insertInBoard(board, 2, [{ prise: 2, fichier: 'C:\b.png', note: 'n' }, { prise: 1, fichier: 'c:/A.png' }]);
  assert.deepEqual(board.etapes[1].prises.map(item => item.prise), [2, 1]);
  insertInBoard(board, 'Regard', [{ fichier: 'C:/v.mp4' }], 'clip');
  assert.equal(board.etapes[0].clips.length, 1);

  const folder = await mkdtemp(join(tmpdir(), 'atelier-'));
  try {
    await writeFile(join(folder, 'storyboard.json'), '\uFEFF' + JSON.stringify(board));
    const done = await addToStoryboard(folder, 1, [{ prise: 5, fichier: 'C:/z.png' }]);
    assert.equal(done.number, 1);
    const saved = JSON.parse(await readFile(join(folder, 'storyboard.json'), 'utf8'));
    assert.equal(saved.etapes[0].prises[0].prise, 5);
    assert.match(await choicesText(folder), /Pas encore de choix/);
    await writeFile(join(folder, 'storyboard_choix.json'), JSON.stringify({ maj: 'x', resume: [{ etape: 1, nom: 'Regard', image_choisie: '618', clip_choisi: '' }] }));
    assert.match(await choicesText(folder), /Étape 1, Regard : image 618, clip —/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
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

test('chosenOf : l’image choisie de chaque étape, son fichier (même avec *), ce qu’il demande', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gouts-'));
  try {
    await writeFile(join(dir, '2026-12-04_04-26-48_krea-2_a66f.png'), 'x');
    await writeFile(
      join(dir, 'storyboard.json'),
      JSON.stringify({
        etapes: [
          { nom: 'Regard', prises: [{ prise: '618', fichier: join(dir, '2026-12-04_04-26-48_krea-2_*.png') }] },
          { nom: 'Charge', prises: [] },
        ],
      }),
    );
    await writeFile(
      join(dir, 'storyboard_choix.json'),
      JSON.stringify({ resume: [{ etape: 1, image_choisie: '618' }, { etape: 2, image_choisie: '', demande: 'a refaire', mot: 'pareil que l’étape 8' }] }),
    );
    const steps = await chosenOf(dir);
    assert.equal(steps[0].fichier, join(dir, '2026-12-04_04-26-48_krea-2_a66f.png'));
    assert.equal(steps[1].fichier, '');
    assert.equal(steps[1].demande, 'a refaire');
    assert.equal(realFile(join(dir, 'rien_*.png')), join(dir, 'rien_*.png'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
