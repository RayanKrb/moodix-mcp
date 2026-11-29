import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatId, parseSource, usualSize } from '../lib/sources.mjs';

test('une prise se nomme comme dans Moodix', () => {
  assert.deepEqual(parseSource('PRISE 45'), { kind: 'take', number: 45 });
  assert.deepEqual(parseSource('prise 7'), { kind: 'take', number: 7 });
  assert.deepEqual(parseSource('take 12'), { kind: 'take', number: 12 });
  assert.deepEqual(parseSource('45'), { kind: 'take', number: 45 });
  assert.deepEqual(parseSource(3), { kind: 'take', number: 3 });
});

test('la première ou la dernière image d’une vidéo', () => {
  assert.deepEqual(parseSource('PRISE 45@last'), { kind: 'take', number: 45, frame: 'last' });
  assert.deepEqual(parseSource('PRISE 45 fin'), { kind: 'take', number: 45, frame: 'last' });
  assert.deepEqual(parseSource('PRISE 45 (dernière image)'), { kind: 'take', number: 45, frame: 'last' });
  assert.deepEqual(parseSource('PRISE 45:first'), { kind: 'take', number: 45, frame: 'first' });
  assert.deepEqual(parseSource('#ref3@début'), { kind: 'ref', number: 3, frame: 'first' });
});

test('références, runs, ressources et fichiers', () => {
  assert.deepEqual(parseSource('#ref3'), { kind: 'ref', number: 3 });
  assert.deepEqual(parseSource('ref 12'), { kind: 'ref', number: 12 });
  assert.deepEqual(parseSource('run:45854d18-70d1-4281-8bd2-a7dcb9b68a57/1'), {
    kind: 'run',
    id: '45854d18-70d1-4281-8bd2-a7dcb9b68a57',
    index: 1,
  });
  assert.deepEqual(parseSource('resource:6d939be1-ac48-4bc5-bc33-e4d08eea5702'), {
    kind: 'resource',
    id: '6d939be1-ac48-4bc5-bc33-e4d08eea5702',
  });
  assert.deepEqual(parseSource('C:\\Users\\moi\\Images\\fin.png'), { kind: 'path', path: 'C:\\Users\\moi\\Images\\fin.png' });
  assert.deepEqual(parseSource('"D:/clips/plan 1.mp4"'), { kind: 'path', path: 'D:/clips/plan 1.mp4' });
});

test('une source illisible est refusée avec des exemples', () => {
  assert.throws(() => parseSource('le chat de tout à l’heure'), /Exemples/);
  assert.throws(() => parseSource(''), /Source vide/);
});

test('formats et tailles', () => {
  assert.equal(formatId('portrait'), '9:16');
  assert.equal(formatId('TikTok'), '9:16');
  assert.equal(formatId('16/9'), '16:9');
  assert.equal(formatId('carré'), '1:1');
  assert.equal(formatId(undefined), undefined);
  assert.throws(() => formatId('5:4'), /Format inconnu/);
  assert.deepEqual(usualSize('9:16'), { width: 768, height: 1344 });
  assert.deepEqual(usualSize('16:9'), { width: 1344, height: 768 });
  assert.deepEqual(usualSize('1:1', 1024 * 1024), { width: 1024, height: 1024 });
});
