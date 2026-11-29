/**
 * What lets Claude see a creation: an image brought down to a size a conversation can hold, a video laid
 * out as a contact sheet of its frames. FFmpeg does it: the one in PATH, or the one Moodix's own Python
 * environment carries (imageio-ffmpeg). Nothing is written in the folder of Moodix.
 */
import { execFile } from 'node:child_process';
import { readdir, readFile, rm, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = (command, args, { timeout = 120_000 } = {}) =>
  new Promise((resolve, reject) =>
    execFile(command, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stderr: String(stderr) })) : resolve(String(stdout)),
    ),
  );

let found;
/** FFmpeg's path, or '' when there is none. */
export async function ffmpegPath(appDir = '') {
  if (found !== undefined) return found;
  const candidates = ['ffmpeg'];
  if (appDir) {
    const folder = join(appDir, 'data', 'runtime', 'venv', 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries');
    const linux = join(appDir, 'data', 'runtime', 'venv', 'lib');
    try {
      for (const name of await readdir(folder)) if (/^ffmpeg/i.test(name)) candidates.push(join(folder, name));
    } catch {
      // Not on Windows, or no environment yet.
    }
    if (existsSync(linux))
      try {
        for (const version of await readdir(linux)) {
          const binaries = join(linux, version, 'site-packages', 'imageio_ffmpeg', 'binaries');
          for (const name of await readdir(binaries).catch(() => [])) if (/^ffmpeg/i.test(name)) candidates.push(join(binaries, name));
        }
      } catch {
        // No environment.
      }
  }
  for (const candidate of candidates)
    try {
      await run(candidate, ['-hide_banner', '-version'], { timeout: 15_000 });
      return (found = candidate);
    } catch {
      // The next one.
    }
  return (found = '');
}

async function scratch() {
  return mkdtemp(join(tmpdir(), 'moodix-mcp-'));
}

/** An image file as a JPEG of at most `side` pixels on its longest side. */
export async function imagePreview(path, { appDir, side = 768 } = {}) {
  const ffmpeg = await ffmpegPath(appDir);
  if (!ffmpeg) return { bytes: await readFile(path), mime: path.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg' };
  const folder = await scratch(),
    target = join(folder, 'preview.jpg');
  try {
    await run(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', path,
      '-vf', `scale='if(gt(iw,ih),min(${side},iw),-2)':'if(gt(iw,ih),-2,min(${side},ih))'`,
      '-frames:v', '1', '-q:v', '4', target,
    ]);
    return { bytes: await readFile(target), mime: 'image/jpeg' };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * A video as one picture: `count` frames spread over its length, in a grid, each with its time. `seconds`:
 * its length when known (the record of the take says it), else FFmpeg reads it.
 */
export async function contactSheet(path, { appDir, count = 8, seconds = 0, fps = 0, tile = 320 } = {}) {
  const ffmpeg = await ffmpegPath(appDir);
  if (!ffmpeg) throw new Error('FFmpeg est introuvable : impossible de regarder une vidéo (installe-le, ou prépare l’environnement de génération de Moodix).');
  if (!(seconds > 0) || !(fps > 0)) {
    // What FFmpeg says of the file when asked nothing else: its length and its frames a second.
    let said = '';
    try {
      await run(ffmpeg, ['-hide_banner', '-i', path]);
    } catch (error) {
      said = error.stderr || '';
    }
    const length = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(said),
      rate = /, (\d+(?:\.\d+)?) fps/.exec(said) ?? /, (\d+(?:\.\d+)?) tbr/.exec(said);
    if (!(seconds > 0) && length) seconds = Number(length[1]) * 3600 + Number(length[2]) * 60 + Number(length[3]);
    if (!(fps > 0) && rate) fps = Number(rate[1]);
  }
  if (!(seconds > 0)) seconds = 5;
  if (!(fps > 0)) fps = 24;
  // Frames chosen by their number, the first and the last one included: the `fps` filter lost the last one
  // at the end of the file (a black tile).
  const total = Math.max(1, Math.floor(seconds * fps) - 1);
  count = Math.max(1, Math.min(16, Math.round(count), total + 1));
  const numbers = [...new Set(Array.from({ length: count }, (_, index) => (count === 1 ? 0 : Math.round((index * total) / (count - 1)))))];
  count = numbers.length;
  const columns = count <= 4 ? count : Math.ceil(count / 2) > 4 ? 4 : Math.ceil(count / 2),
    rows = Math.ceil(count / columns),
    folder = await scratch(),
    target = join(folder, 'sheet.jpg');
  try {
    await run(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', path,
      '-vf',
      `select='${numbers.map(number => `eq(n\\,${number})`).join('+')}',` +
        `scale='if(gt(iw,ih),${tile},-2)':'if(gt(iw,ih),-2,${tile})',` +
        `tile=${columns}x${rows}:padding=4:color=black`,
      '-fps_mode', 'vfr', '-frames:v', '1', '-q:v', '4', target,
    ]);
    return {
      bytes: await readFile(target),
      mime: 'image/jpeg',
      seconds,
      times: numbers.map(number => Math.round((number / fps) * 100) / 100),
      grid: `${columns}x${rows}`,
    };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
