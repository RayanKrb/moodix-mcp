/**
 * Continuity: what makes a series of plans one film instead of a slideshow.
 *
 * The method (chosen with the user, 29/11/2026):
 *   - ONE start image (Krea 2 + the style LoRA) and the characters' bible; never a new Krea image per plan
 *     (each one changes the place and the faces: « on comprend rien »);
 *   - each plan starts on the LAST frame of the one before (`continue`): the action goes on, nothing restarts;
 *   - plans as long as the card allows (pi H3 takes 5 to 15 s): fewer joins, fewer takes;
 *   - a change of angle (`angle`) is a NEW image of the same instant (Qwen-Image-Edit of the last frame, with the
 *     characters' references), then a plan from it: a real cut, as an animated film cuts, the action going on;
 *   - a chain of `continue` drifts (each last frame a little softer than the one before): after `reanchor_every`
 *     of them, the frame handed over is restored first (SeedVR2, same size), then the chain goes on from it;
 *   - in the edit, a plan that starts on the frame the one before ends on loses its first frame (the same image
 *     twice is a stutter): montagePlans() says it.
 *
 * Pure functions here; the tools that run them are in tools.mjs.
 */

/** How long a video plan is when none is asked: the most the user's card makes well (his rule: 6 to 7 s at least). */
export const LONG_SECONDS = 7;
/** Plans chained on a last frame before that frame is restored. */
export const REANCHOR_EVERY = 2;

export const LINKS = ['continue', 'angle', 'cut'];

const key = name =>
  String(name ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '');

/** A bible as it is kept: { world, characters: { key: { name, description, refs } } }. */
export function emptyBible() {
  return { world: '', characters: {} };
}

/** The characters of a bible named by `names` (any case, accents aside); an unknown name is refused with the known ones. */
export function castOf(bible, names = []) {
  const out = [];
  for (const name of names ?? []) {
    const found = bible?.characters?.[key(name)];
    if (!found) {
      const known = Object.values(bible?.characters ?? {}).map(item => item.name);
      throw new Error(`Personnage inconnu dans la bible : « ${name} ». ${known.length ? `Personnages : ${known.join(', ')}.` : 'La bible est vide : moodix_bible (set) pour en ajouter.'}`);
    }
    out.push(found);
  }
  return out;
}

/**
 * The prompt a model gets: the action asked, then the fixed words of each character (the same, word for word, in
 * every plan: what keeps a face from one plan to the next) and of the world. A plan that goes on from the frame
 * before says so first, so that the model goes on with the motion instead of starting a new shot.
 */
export function composePrompt(prompt, { cast = [], world = '', link = '' } = {}) {
  const parts = [];
  if (link === 'continue')
    parts.push('Continuous shot: the action continues seamlessly from the first frame, with the same camera framing, the same lighting and the same characters, with no cut and no change of scene.');
  parts.push(String(prompt).trim());
  if (cast.length) parts.push(`Characters, exactly as described: ${cast.map(item => `${item.name}: ${item.description.trim().replace(/\.$/, '')}.`).join(' ')}`);
  if (world.trim()) parts.push(`Style and world: ${world.trim().replace(/\.$/, '')}.`);
  return parts.join(' ');
}

/**
 * The steps of a sequence, in the order they run:
 *   { kind: 'video', shot, from }   a plan, from `from`: 'start' (the start image), 'last' (the last frame of the
 *                                   plan before), 'clean' (that frame restored), 'angle' (the new angle's image),
 *                                   'cut' (an image of its own)
 *   { kind: 'clean', shot }         restore the last frame of the plan before (SeedVR2, same size)
 *   { kind: 'angle', shot }         the same instant from another angle (Qwen-Image-Edit of the last frame)
 */
export function planSequence(shots, { reanchorEvery = REANCHOR_EVERY } = {}) {
  if (!Array.isArray(shots) || !shots.length) throw new Error('Une séquence a au moins un plan.');
  const steps = [];
  let chained = 0;
  shots.forEach((shot, index) => {
    if (!String(shot?.prompt ?? '').trim()) throw new Error(`Plan ${index + 1} : prompt vide.`);
    const link = index === 0 ? 'start' : (shot.link ?? 'continue');
    if (index > 0 && !LINKS.includes(link)) throw new Error(`Plan ${index + 1} : lien « ${link} » inconnu (continue, angle ou cut).`);
    if (link === 'angle' && !String(shot.angle ?? '').trim())
      throw new Error(`Plan ${index + 1} : un changement d’angle dit en anglais ce qu’on voit du même instant (angle), ex. « Close-up on Gaston's face, same moment, same light ».`);
    if (link === 'cut' && !shot.start) throw new Error(`Plan ${index + 1} : une coupe franche part d’une image à elle (start).`);
    if (link === 'start' || link === 'cut') {
      chained = 0;
      steps.push({ kind: 'video', shot: index, from: link === 'start' ? 'start' : 'cut' });
      return;
    }
    if (link === 'angle') {
      chained = 0;
      steps.push({ kind: 'angle', shot: index }, { kind: 'video', shot: index, from: 'angle' });
      return;
    }
    chained++;
    if (reanchorEvery > 0 && chained > reanchorEvery) {
      chained = 1;
      steps.push({ kind: 'clean', shot: index }, { kind: 'video', shot: index, from: 'clean' });
    } else steps.push({ kind: 'video', shot: index, from: 'last' });
  });
  return steps;
}

/** The plans of moodix_montage for the takes of a sequence: one that starts on the frame before loses that frame. */
export function montagePlans(done, fps = 24) {
  return done
    .filter(step => step.kind === 'video' && step.take)
    .map(step => ({
      take: `PRISE ${step.take}`,
      ...(['last', 'clean'].includes(step.from) ? { from: Math.round((1 / (step.fps || fps)) * 1000) / 1000 } : {}),
    }));
}

/**
 * A MiniMax H3 prompt in the official format of its guides (huggingface.co/MiniMaxAI/MiniMax-H3, docs/
 * VIDEO_PROMPT_WRITING_GUIDE_ref_en.md and _base_en.md): plain text, one `name:` line per section, blank lines
 * between. Tried on 30/11/2026: the same scene written this way kept ONE chili with its bite mark in Omni (8 steps),
 * where a free-form prompt doubled it; as good as the full 20-step version in half the time.
 *
 * Reference mode (`subjects`: what each reference image is, in the order the images are given):
 *   subject_definitions / summary / retention_analysis / detailed_description / overall_soundscape / non_diegetic_music
 * Start-image mode (`start: true`, pi H3 and MiniMax's FL2VA): its alignment line, then
 *   integrated_multimodal_description / overall_soundscape / non_diegetic_music
 *
 * `shots`: [{ at (seconds, from the second shot on), text }]; one shot is one continuous take. `style`: one
 * sentence of the look. `keep`: what must stay as it is (objects and their state, counts), said in the shot.
 */
export function minimaxPrompt({ subjects = [], task = 'reference generation', summary = '', style = '', shots = [], keep = '', soundscape = '', music = '', start = false } = {}) {
  if (!shots.length) throw new Error('Un prompt MiniMax a au moins un plan (shots).');
  const stamp = seconds => {
    const whole = Math.floor(seconds);
    return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}.${String(Math.round((seconds - whole) * 1000)).padStart(3, '0')}`;
  };
  const body = shots
    .map((shot, index) => {
      const text = String(shot.text).trim();
      if (index === 0) return `[Shot 1] ${text}`;
      if (!(shot.at > 0)) throw new Error(`Plan ${index + 1} : son instant de début (at, en secondes) manque.`);
      return `[Shot ${index + 1}] At ${stamp(shot.at)}, the shot cuts to ${text.replace(/^[A-Z]/, letter => letter.toLowerCase())}`;
    })
    .map((line, index) => (index === shots.length - 1 && keep ? `${line} ${keep.trim()}` : line));
  const sound = `overall_soundscape: ${String(soundscape).trim() || 'N/A'}`;
  const score = `non_diegetic_music: ${String(music).trim() || 'N/A'}`;
  if (start)
    return [
      'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.',
      `integrated_multimodal_description: ${[style.trim(), ...body].filter(Boolean).join(' ')}`,
      sound,
      score,
    ].join('\n\n');
  if (!subjects.length) throw new Error('Le mode références dit ce qu’est chaque image (subjects).');
  const shotsOf = subject => (subject.shots?.length ? subject.shots : shots.map((_, index) => index + 1)).map(number => `[Shot ${number}]`).join(', ');
  return [
    `subject_definitions:\n${subjects.map((subject, index) => `<Subject ${index + 1}> is ${subject.is.trim().replace(/\.$/, '')} in <Picture ${index + 1}>.`).join('\n')}`,
    `summary:\n[${task}] ${String(summary).trim()}`,
    `retention_analysis:\n${subjects.map((subject, index) => `<Subject ${index + 1}> (appears in ${shotsOf(subject)}): ${subject.retention ?? 'fully_preserved'} - ${String(subject.keep ?? subject.is).trim().replace(/\.$/, '')}`).join('\n')}`,
    `detailed_description:\n${[style.trim(), ...body].filter(Boolean).join('\n')}`,
    sound,
    score,
  ].join('\n\n');
}

/** A step said in French, for the plan and the progress. */
export function stepLine(step, shots) {
  const shot = shots[step.shot];
  const head = `Plan ${step.shot + 1}`;
  if (step.kind === 'clean') return `${head} · nettoyage de la dernière image du plan ${step.shot} (SeedVR2, même taille)`;
  if (step.kind === 'angle') return `${head} · nouvel angle du même instant (Qwen-Image-Edit) : ${shot.angle}`;
  const from = { start: 'l’image de départ', last: 'la dernière image du plan d’avant', clean: 'cette image nettoyée', angle: 'ce nouvel angle', cut: `son image (${shot.start})` }[step.from];
  return `${head} · vidéo depuis ${from}${shot.duration ? ` · ${shot.duration} s` : ''}${shot.camera ? ` · caméra ${shot.camera}` : ''} : ${shot.prompt}`;
}
