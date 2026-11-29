import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchLoras, readLoras, shortName } from '../lib/loras.mjs';

/** A safetensors file with only its header: its metadata, no weights. */
async function lora(folder, file, metadata) {
  const header = Buffer.from(JSON.stringify({ __metadata__: metadata }));
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length));
  await writeFile(join(folder, file), Buffer.concat([size, header]));
}

test('les LoRA : nom court, modèle, mot déclencheur, ceux de Moodix mis à part', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'loras-'));
  try {
    await lora(folder, '90sCyberGothKrea2Raw.safetensors', { ss_base_model_version: 'krea2' });
    await lora(folder, 'ldrToonStylized3DCartoon_v1.safetensors', { ss_base_model_version: 'krea2', 'modelspec.title': 'ldr_toon' });
    await lora(folder, 'retro-fantasy.safetensors', { ss_base_model_version: 'krea2', 'modelspec.title': 'retro-fantasy' });
    await lora(folder, 'retro-fantasy-step00003750.safetensors', { ss_base_model_version: 'minimax_h3', 'modelspec.title': 'retro-fantasy' });
    await lora(folder, 'pi_h3_4step_dwd_adapter_int8_convrot.safetensors', {});
    const list = await readLoras(folder);
    const byFile = Object.fromEntries(list.map(item => [item.file, item]));
    assert.equal(byFile['90sCyberGothKrea2Raw.safetensors'].name, '90s Cyber Goth');
    assert.equal(byFile['ldrToonStylized3DCartoon_v1.safetensors'].trigger, 'ldr_toon');
    assert.equal(byFile['retro-fantasy-step00003750.safetensors'].family, 'minimax_h3');
    assert.equal(byFile['pi_h3_4step_dwd_adapter_int8_convrot.safetensors'].internal, true);
    assert.deepEqual(matchLoras(list, 'cyber goth').map(item => item.file), ['90sCyberGothKrea2Raw.safetensors']);
    // « rétro » means both; the model asked chooses (tools.mjs, lorasFor).
    assert.deepEqual(matchLoras(list, 'rétro').map(item => item.family).sort(), ['krea2', 'minimax_h3']);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('noms courts', () => {
  assert.equal(shortName('Modern_PS2_Style_krea2_3371883_epoch_10.safetensors'), 'Modern PS2 Style');
  assert.equal(shortName('FullBody-character-sheet_Krea2_LOREVER.safetensors'), 'Full Body character sheet');
  assert.equal(shortName('80s Fantasy (Background) (Krea2) (AD).safetensors'), '80s Fantasy');
});
