/**
 * The user's LoRAs as Claude needs them: a short name, the model each was trained for (read in the header of
 * its safetensors file: ss_base_model_version, modelspec.architecture), and its trigger word when its file says
 * one (modelspec.title). The folder is the one Moodix reads (its loraRoot, else <modelsDir>/loras, else its own
 * models/loras). Only the header is read, never the weights.
 */
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

// What Moodix uses itself (step adapters, reference and camera LoRAs): never a style to choose.
const INTERNAL = [/pi_h3_4step/i, /lightning/i, /msr/i, /crossview|ic-lora/i];
// Trigger words the files do not say, known from how they are used.
const TRIGGERS = { 'FullBody-character-sheet_Krea2_LOREVER.safetensors': 'FBcs' };
const FAMILIES = [
  [/krea/i, 'krea2'],
  [/minimax|h3/i, 'minimax_h3'],
  [/ltx/i, 'ltx25'],
  [/qwen/i, 'qwen_image_edit'],
  [/wan/i, 'wan22'],
];
export const FAMILY_NAMES = {
  krea2: 'Krea 2 (images)',
  minimax_h3: 'MiniMax H3 / pi H3 (vidéo)',
  ltx25: 'LTX 2.5 (vidéo)',
  qwen_image_edit: 'Qwen-Image-Edit',
  wan22: 'Wan 2.2 (vidéo)',
};

async function header(path) {
  const handle = await open(path, 'r');
  try {
    const size = Buffer.alloc(8);
    await handle.read(size, 0, 8, 0);
    const length = Number(size.readBigUInt64LE(0));
    if (!(length > 0) || length > 64 * 1024 * 1024) return {};
    const bytes = Buffer.alloc(length);
    await handle.read(bytes, 0, length, 8);
    return JSON.parse(bytes.toString('utf8')).__metadata__ ?? {};
  } catch {
    return {};
  } finally {
    await handle.close();
  }
}

/** « 90sCyberGothKrea2Raw.safetensors » → « 90s Cyber Goth ». */
export function shortName(file) {
  return file
    .replace(/\.safetensors$/i, '')
    .replace(/\((Krea2|AD|Background)\)/gi, ' ')
    .replace(/_\d{5,}_epoch_\d+$|-step\d+$|_c\d+-st\d+$|_LOREVER$|_v\d+$/gi, '')
    .replace(/krea-?2(raw)?|minimax_?h3|(^|[\s_-])h3$/gi, ' ')
    .replace(/Raw\b/g, ' ')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d[A-Z]?)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const cache = new Map();
/** Every LoRA of the folder: { file, name, family, trigger, internal }. */
export async function readLoras(folder) {
  let names;
  try {
    names = (await readdir(folder)).filter(name => name.toLowerCase().endsWith('.safetensors'));
  } catch {
    return [];
  }
  const list = [];
  for (const file of names) {
    const path = join(folder, file);
    const info = await stat(path).catch(() => null);
    const key = `${path}|${info?.mtimeMs}`;
    if (!cache.has(key)) {
      const meta = await header(path);
      const said = `${meta.ss_base_model_version ?? ''} ${meta['modelspec.architecture'] ?? ''} ${meta.base_model ?? ''}`;
      const family = (FAMILIES.find(([pattern]) => pattern.test(said)) ?? FAMILIES.find(([pattern]) => pattern.test(file)) ?? [null, ''])[1];
      const title = String(meta['modelspec.title'] ?? '').trim();
      // A title that is a trigger, not the name of a training run (« epoch_1 », the file name again).
      const trigger =
        TRIGGERS[file] ??
        (title && !/^(epoch|training|lora)\b/i.test(title) && title.replace(/[^a-z0-9]/gi, '').toLowerCase() !== file.replace(/\.safetensors$/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase()
          ? title.replace(/,\s*$/, '')
          : '');
      cache.set(key, { file, name: shortName(file), family, trigger, internal: INTERNAL.some(pattern => pattern.test(file)) });
    }
    list.push(cache.get(key));
  }
  return list.sort((a, b) => a.family.localeCompare(b.family) || a.name.localeCompare(b.name));
}

const plain = text =>
  String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\.safetensors$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * The LoRAs a name may mean, the best first: the file itself, then its short name, its trigger, then the words
 * asked found whole in its name (« rétro » → « retro fantasy », « cyber goth » → « 90s Cyber Goth »).
 */
export function matchLoras(list, wanted) {
  const asked = plain(wanted);
  if (!asked) return [];
  const exact = list.filter(item => item.file === wanted || plain(item.file) === asked || plain(item.name) === asked || plain(item.trigger) === asked);
  if (exact.length) return exact;
  const words = asked.split(' ');
  return list.filter(item => {
    const all = `${plain(item.file)} ${plain(item.name)} ${plain(item.trigger)}`.split(' ');
    return words.every(word => all.some(part => part === word || (word.length >= 4 && part.startsWith(word))));
  });
}
