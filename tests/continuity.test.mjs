import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composePrompt, montagePlans, planSequence } from '../lib/continuity.mjs';

test('planSequence : départ, enchaînements, nettoyage, angle, coupe', () => {
  const steps = planSequence(
    [{ prompt: 'a' }, { prompt: 'b' }, { prompt: 'c' }, { prompt: 'd' }, { prompt: 'e', link: 'angle', angle: 'close-up' }, { prompt: 'f', link: 'cut', start: 'PRISE 3' }],
    { reanchorEvery: 2 },
  );
  assert.deepEqual(
    steps.map(step => `${step.kind}:${step.shot}:${step.from ?? ''}`),
    ['video:0:start', 'video:1:last', 'video:2:last', 'clean:3:', 'video:3:clean', 'angle:4:', 'video:4:angle', 'video:5:cut'],
  );
  assert.deepEqual(planSequence([{ prompt: 'a' }, { prompt: 'b' }, { prompt: 'c' }], { reanchorEvery: 0 }).map(step => step.from), ['start', 'last', 'last']);
  assert.throws(() => planSequence([]), /au moins un plan/);
  assert.throws(() => planSequence([{ prompt: 'a' }, { prompt: 'b', link: 'cut' }]), /coupe franche/);
});

test('composePrompt : la suite de l’action, puis la bible mot pour mot', () => {
  assert.equal(
    composePrompt('Pico runs.', { cast: [{ name: 'Pico', description: 'a tiny hedgehog.' }], world: 'warm 3D look', link: 'continue' }),
    'Continuous shot: the action continues seamlessly from the first frame, with the same camera framing, the same lighting and the same characters, with no cut and no change of scene. Pico runs. Characters, exactly as described: Pico: a tiny hedgehog. Style and world: warm 3D look.',
  );
  assert.equal(composePrompt('Pico runs.'), 'Pico runs.');
});

test('montagePlans : un plan qui reprend la dernière image perd sa première image', () => {
  assert.deepEqual(
    montagePlans([
      { kind: 'video', from: 'start', take: 1 },
      { kind: 'video', from: 'last', take: 2, fps: 24 },
      { kind: 'clean', take: 3 },
      { kind: 'video', from: 'clean', take: 4 },
      { kind: 'angle', take: 5 },
      { kind: 'video', from: 'angle', take: 6 },
    ]),
    [{ take: 'PRISE 1' }, { take: 'PRISE 2', from: 0.042 }, { take: 'PRISE 4', from: 0.042 }, { take: 'PRISE 6' }],
  );
});
