/**
 * How a tool names an input: a short string, as the user names things in Moodix.
 *
 *   "PRISE 45", "take 45", "45"          the take n° 45 of the project
 *   "PRISE 45@last", "PRISE 45 fin"      its last frame (first: "@first", "début"), as an image
 *   "#ref3", "ref 3"                     the reference #ref3 of the project (a frame suffix works too)
 *   "C:\\images\\perso.png"              a file of this computer: imported as a reference first
 *   "run:<uuid>", "run:<uuid>/1"         a creation by its run identifier (and its output index)
 *   "resource:<uuid>"                    a reference by its identifier
 */
const FRAME_WORDS = new Map([
  ['last', 'last'],
  ['end', 'last'],
  ['fin', 'last'],
  ['derniere', 'last'],
  ['dernière', 'last'],
  ['first', 'first'],
  ['start', 'first'],
  ['debut', 'first'],
  ['début', 'first'],
  ['premiere', 'first'],
  ['première', 'first'],
]);
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';

/** The parts of a source string: { kind, number|id|path, index, frame }; throws on what it cannot read. */
export function parseSource(text) {
  if (typeof text === 'number' && Number.isInteger(text) && text > 0) return { kind: 'take', number: text };
  if (typeof text !== 'string' || !text.trim()) throw new Error('Source vide : donne une prise (« PRISE 12 »), une référence (« #ref3 ») ou un chemin de fichier.');
  let value = text.trim(),
    frame;
  // A frame asked at the end: "@last", ":fin", " (dernière image)", " last".
  const tail = /(?:\s*[@:]\s*|\s+\(?)(?:image\s+|frame\s+)?(last|end|fin|derni[eè]re|first|start|d[ée]but|premi[eè]re)(?:\s+image|\s+frame)?\)?$/i.exec(value);
  if (tail && !/^[a-z]:[\\/]/i.test(value.slice(tail.index)) && !looksLikePath(value)) {
    frame = FRAME_WORDS.get(tail[1].toLowerCase());
    value = value.slice(0, tail.index).trim();
  }
  let match;
  if ((match = /^(?:prise|take|t)\s*[#n°.:]*\s*(\d+)$/i.exec(value)) || (match = /^(\d+)$/.exec(value)))
    return { kind: 'take', number: Number(match[1]), ...(frame ? { frame } : {}) };
  if ((match = /^#?\s*ref\s*[#n°.:]*\s*(\d+)$/i.exec(value)))
    return { kind: 'ref', number: Number(match[1]), ...(frame ? { frame } : {}) };
  if ((match = new RegExp(`^run:(${UUID})(?:/(\\d+))?$`, 'i').exec(value)))
    return { kind: 'run', id: match[1].toLowerCase(), index: Number(match[2] ?? 0), ...(frame ? { frame } : {}) };
  if ((match = new RegExp(`^resource:(${UUID})$`, 'i').exec(value)))
    return { kind: 'resource', id: match[1].toLowerCase(), ...(frame ? { frame } : {}) };
  if (looksLikePath(text.trim())) return { kind: 'path', path: text.trim().replace(/^["']|["']$/g, '') };
  throw new Error(
    `Source illisible : « ${text} ». Exemples : « PRISE 12 », « PRISE 12@last » (sa dernière image), « #ref3 », ou un chemin complet de fichier.`,
  );
}

function looksLikePath(value) {
  return /^["']?(?:[a-z]:[\\/]|\\\\|\/|~[\\/]|\.{1,2}[\\/])/i.test(value) || /\.(png|jpe?g|webp|mp4|webm|mov)["']?$/i.test(value);
}

/** The usual sizes of a format, as Moodix lists them (public/formats.mjs): every side a multiple of 32. */
const sizes = (...list) => list.map(([width, height]) => ({ width, height }));
const portrait = list => list.map(({ width, height }) => ({ width: height, height: width }));
const landscape = sizes([512, 288], [768, 448], [1024, 576], [1344, 768], [1600, 896], [1920, 1088]);
const classic = sizes([384, 288], [512, 384], [640, 480], [768, 576], [1024, 768], [1280, 960], [1536, 1152]);
const photo = sizes([384, 256], [576, 384], [768, 512], [960, 640], [1152, 768], [1344, 896], [1536, 1024]);
export const FORMATS = {
  '16:9': landscape,
  '9:16': portrait(landscape),
  '1:1': sizes([384, 384], [512, 512], [768, 768], [1024, 1024], [1280, 1280], [1536, 1536]),
  '4:3': classic,
  '3:4': portrait(classic),
  '3:2': photo,
  '2:3': portrait(photo),
};
const ALIASES = {
  portrait: '9:16',
  vertical: '9:16',
  verticale: '9:16',
  tiktok: '9:16',
  reels: '9:16',
  shorts: '9:16',
  paysage: '16:9',
  landscape: '16:9',
  horizontal: '16:9',
  youtube: '16:9',
  carre: '1:1',
  carré: '1:1',
  square: '1:1',
};
export function formatId(text) {
  if (text === undefined || text === null || text === '') return undefined;
  const value = String(text).trim().toLowerCase().replace(/\s+/g, '');
  const id = ALIASES[value] ?? value.replace('/', ':').replace('x', ':');
  if (!FORMATS[id]) throw new Error(`Format inconnu : « ${text} ». Formats : ${Object.keys(FORMATS).join(', ')} (ou portrait, paysage, carré).`);
  return id;
}
/** The size of a format closest to about a million pixels (1344 × 768 for 16:9), as a montage takes it. */
export function usualSize(format, points = 1344 * 768) {
  const list = FORMATS[format].filter(size => Math.max(size.width, size.height) >= 512);
  return list.reduce((best, item) =>
    Math.abs(item.width * item.height - points) < Math.abs(best.width * best.height - points) ? item : best,
  );
}
