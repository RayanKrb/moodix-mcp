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

test('minimaxPrompt : le format officiel, mode références et mode image de début', async () => {
  const { minimaxPrompt } = await import('../lib/continuity.mjs');
  const ref = minimaxPrompt({
    subjects: [{ is: 'the sunny garden with one red chili' }, { is: 'Pico, the tiny round baby hedgehog', keep: 'his round face and huge brown eyes' }],
    summary: 'The target video shows <Subject 2> biting the chili of <Subject 1>.',
    style: 'The target video uses a stylized 3D CG animated feature film style.',
    shots: [{ text: '3D CG. A static medium shot shows <Subject 2> bite the chili.' }, { at: 3.5, text: 'A close-up of <Subject 2> freezing.' }],
    keep: 'Exactly one chili.',
    soundscape: 'Birds and a crunch.',
  });
  assert.equal(
    ref,
    [
      'subject_definitions:\n<Subject 1> is the sunny garden with one red chili in <Picture 1>.\n<Subject 2> is Pico, the tiny round baby hedgehog in <Picture 2>.',
      'summary:\n[reference generation] The target video shows <Subject 2> biting the chili of <Subject 1>.',
      'retention_analysis:\n<Subject 1> (appears in [Shot 1], [Shot 2]): fully_preserved - the sunny garden with one red chili\n<Subject 2> (appears in [Shot 1], [Shot 2]): fully_preserved - his round face and huge brown eyes',
      'detailed_description:\nThe target video uses a stylized 3D CG animated feature film style.\n[Shot 1] 3D CG. A static medium shot shows <Subject 2> bite the chili.\n[Shot 2] At 00:03.500, the shot cuts to a close-up of <Subject 2> freezing. Exactly one chili.',
      'overall_soundscape: Birds and a crunch.',
      'non_diegetic_music: N/A',
    ].join('\n\n'),
  );
  const start = minimaxPrompt({ start: true, shots: [{ text: '3D CG. Pico bites.' }] });
  assert.match(start, /^For the target video, at 0\.00 seconds into the target video, <Picture 1> \(from \[Shot 1\]\) is fully referenced\.\n\nintegrated_multimodal_description: \[Shot 1\] 3D CG\. Pico bites\.\n\noverall_soundscape: N\/A\n\nnon_diegetic_music: N\/A$/);
  assert.throws(() => minimaxPrompt({ shots: [{ text: 'a' }] }), /subjects/);
  assert.throws(() => minimaxPrompt({ subjects: [{ is: 'x' }], shots: [{ text: 'a' }, { text: 'b' }] }), /instant de début/);
});
