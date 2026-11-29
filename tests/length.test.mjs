import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lengthOf, transcript } from '../lib/tools.mjs';

test('une prolongation dure sa source plus sa suite, comme Moodix la compte', () => {
  // LTX 2.5 extend: 57 frames made (9 of overlap + 48 new), its file holds the 124 of its source too.
  const record = {
    mediaType: 'video',
    parameters: { frames: 57, fps: 24, continuation: { overlapFrames: 9, sourceFrames: 124, newFrames: 48 } },
  };
  assert.equal(Math.round(lengthOf(record) * 1000) / 1000, 7.167);
  assert.equal(lengthOf({ mediaType: 'video', parameters: { frames: 124, fps: 24 } }), 124 / 24);
  assert.equal(lengthOf({ mediaType: 'audio', parameters: { seconds: 15 } }), 15);
  assert.equal(lengthOf({ mediaType: 'image', parameters: { width: 1 } }), null);
});

test('la lecture d’une conversation résume les créations sans leur JSON', () => {
  const lines = transcript([
    { role: 'user', content: 'Toujours pi H3 en 768×1344.' },
    { role: 'assistant', content: 'Plan 1.', tool_calls: [{ id: 'a', type: 'function', function: { name: 'create_video', arguments: '{"workflow":"pi H3","duration":5}' } }] },
    { role: 'tool', tool_call_id: 'a', content: JSON.stringify({ status: 'success', takes: [3], workflow: 'pi H3', parameters: { width: 768, height: 1344, frames: 124, fps: 24 } }) },
    { role: 'tool', tool_call_id: 'b', content: JSON.stringify({ status: 'denied', message: 'Refusée.' }) },
  ]);
  assert.deepEqual(lines, [
    'UTILISATEUR : Toujours pi H3 en 768×1344.',
    'ASSISTANT : Plan 1. → create_video (modèle pi H3, 5 s)',
    '  = PRISE 3 · pi H3 · 768×1344 · 5,17 s',
    '  = denied : Refusée.',
  ]);
});
