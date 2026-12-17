/**
 * The tools of the MCP: what the Studio of Moodix does by hand, said to Claude. Each creation goes the way
 * the Studio's « Générer » goes (server.mjs): /api/tools/action proposes it (the model, its size, its
 * inputs), /api/tools/revise changes what the Studio would change, /api/tools/execute runs it, and
 * /api/tools/job follows it. The take is then a take of its project, as one made in the Studio: in the
 * conversation « Claude (MCP) » of that project, its Sortie, its Pellicule and its Montage.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { MoodixError } from './moodix.mjs';
import { board, contactSheet, imagePreview, prepareResource } from './look.mjs';
import {
  addToStoryboard,
  boardText,
  choicesText,
  chosenOf,
  editPrompt,
  expandRecipes,
  kreaTraps,
  samePath,
  storyboardFile,
  takesOf,
  trapsText,
} from './atelier.mjs';
import { FORMATS, formatId, parseSource, usualSize } from './sources.mjs';
import { FAMILY_NAMES, matchLoras, readLoras, shortName } from './loras.mjs';
import { LONG_SECONDS, REANCHOR_EVERY, castOf, composePrompt, emptyBible, minimaxPrompt, montagePlans, planSequence, stepLine } from './continuity.mjs';

const sleep = (ms, signal) =>
  new Promise((done, fail) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), fail(signal.reason)), { once: true });
  });
const ENDED = new Set(['done', 'error', 'cancelled']);
const MEDIA_FR = { image: 'image', video: 'vidéo', audio: 'son', object: 'objet 3D' };
const CREATED_FR = { image: 'Image créée', video: 'Vidéo créée', audio: 'Son créé', object: 'Objet 3D créé' };

// (1.9.1) The user's rule, 07/12/2026: no Qwen-Image-Edit unless he asks for it himself. A retouch is moodix_reprendre.
export const QWEN_REFUS =
  'Qwen-Image-Edit refusé : l’utilisateur l’a interdit (« je t’avais dit de pas utiliser Qwen »), sauf s’il le demande lui-même ' +
  '(qwen_demande = ses mots exacts). Pour retoucher une image (blessure, bras en moins, vêtement, geste, sol, yeux…) : ' +
  'moodix_reprendre depuis le chemin de l’image Krea, MÊME prompt mot pour mot, même seed, une phrase changée (remplacer / ajout), 1 à 2 essais. ' +
  'Si Krea ignore le changement, mets-le juste après le nom du personnage ; s’il échoue encore, dis-le à l’utilisateur.';

// (1.9.0) The angle of an image, as the ball of the Studio sets it (Moodix public/camera.mjs, 0.6.521): one of eight
// sides, four heights, three distances. Krea 2 and MOSS Image take it as the angle of the shot (`angle`);
// Qwen-Image-Edit as the angle to show an image again from (`turn`). Moodix adds its sentence to the prompt.
export const ANGLE_VIEWS = ['front', 'front_right', 'right', 'back_right', 'back', 'back_left', 'left', 'front_left'];
export const ANGLE_HEIGHTS = ['low', 'level', 'elevated', 'high'];
export const ANGLE_SHOTS = ['close', 'medium', 'wide'];
/** The camera of an image for a model whose kind is `angle` or `turn`: `kind:view:height:shot`. */
export function angleCamera(kind, { view = 'front', height = 'level', shot = 'medium' } = {}) {
  if (!['angle', 'turn'].includes(kind)) return null;
  if (!ANGLE_VIEWS.includes(view)) throw new Error(`Angle : côté inconnu « ${view} ». Côtés : ${ANGLE_VIEWS.join(', ')}.`);
  if (!ANGLE_HEIGHTS.includes(height)) throw new Error(`Angle : hauteur inconnue « ${height} ». Hauteurs : ${ANGLE_HEIGHTS.join(', ')}.`);
  if (!ANGLE_SHOTS.includes(shot)) throw new Error(`Angle : distance inconnue « ${shot} ». Distances : ${ANGLE_SHOTS.join(', ')}.`);
  return `${kind}:${view}:${height}:${shot}`;
}
const CAMERA_MOVES = [
  'static', 'dolly_in', 'dolly_out', 'truck_left', 'truck_right', 'pan_left', 'pan_right', 'tilt_up', 'tilt_down',
  'crane_up', 'crane_down', 'zoom_in', 'zoom_out', 'orbit_left', 'orbit_right', 'handheld', 'follow',
];
// (public/camera.mjs: ORBIT_FAILS, CRANE_FAILS) Greyed in the Studio for the models that read the camera in words.
const UNRELIABLE_MOVES = {
  orbit_left: 'à l’essai, la caméra est restée fixe',
  orbit_right: 'à l’essai, la caméra est restée fixe',
  crane_up: 'à l’essai, la caméra a fini en plongée',
  crane_down: 'à l’essai, la caméra a fini en plongée',
};
const CONVERSATION_TITLE = 'Claude (MCP)';

/**
 * How long a take is, as Moodix counts it (public/take-length.mjs): a continuation's file holds its source and
 * what follows (sourceFrames + newFrames), not only the frames it made. Null for an image.
 */
export function lengthOf(record) {
  const p = record?.parameters ?? {};
  if ((record?.mediaType || 'image') === 'image') return null;
  if (Number(p.seconds) > 0) return Number(p.seconds);
  if (!(p.fps > 0)) return null;
  const made = p.continuation;
  if (made?.sourceFrames > 0 && made?.newFrames > 0) return (made.sourceFrames + made.newFrames) / p.fps;
  return p.frames > 0 ? p.frames / p.fps : null;
}

const seconds = ms => {
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s`;
};
const decimal = (value, digits = 2) => String(Math.round(value * 10 ** digits) / 10 ** digits).replace('.', ',');
const clip = (text, length) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > length ? value.slice(0, length - 1) + '…' : value;
};
const normal = text =>
  String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\.safetensors$/, '')
    .replace(/[^a-z0-9]+/g, '');

export function createTools({ moodix, stateFile, defaultProject = 'inbox', appDir = '' }) {
  // ------------------------------------------------------------------ state of the MCP (its own folder)
  let state = null;
  const loadState = async () => {
    if (state) return state;
    try {
      state = JSON.parse(await readFile(stateFile, 'utf8'));
    } catch {
      state = {};
    }
    // `conversations`: the conversation « Claude (MCP) » of each project; `current`: the conversation the
    // creations go to in each project when none is named; `project`: the project they go to.
    state.conversations ??= {};
    state.current ??= {};
    // `bibles`: the characters and the world of each project (continuity.mjs); `defaults`: the user's choices
    // (how long a plan is); `sequences`: the chained plans and how far they went.
    state.bibles ??= {};
    state.defaults ??= {};
    state.sequences ??= {};
    // `recettes`: the prompt blocks the user validated, called by {{nom}} (1.8.0).
    state.recettes ??= {};
    return state;
  };
  const saveState = async () => {
    await mkdir(dirname(stateFile), { recursive: true });
    await writeFile(stateFile, JSON.stringify(state, null, 2));
  };

  // ------------------------------------------------------------------ what Moodix knows
  let studioCache = null;
  const studio = async ({ fresh = false } = {}) => {
    if (!fresh && studioCache && Date.now() - studioCache.at < 20_000) return studioCache.data;
    const data = await moodix.api('studio');
    studioCache = { at: Date.now(), data };
    return data;
  };
  const projects = async () => (await moodix.api('projects')).projects;

  async function projectOf(wanted) {
    const value = String(wanted ?? '').trim() || (await loadState()).project || defaultProject || 'inbox';
    if (['inbox', 'conversations', 'sans projet', 'aucun', 'none'].includes(value.toLowerCase())) return { id: 'inbox', name: 'Conversations' };
    const list = await projects();
    const found =
      list.find(item => item.id === value) ??
      list.find(item => item.name.toLowerCase() === value.toLowerCase()) ??
      list.find(item => normal(item.name) === normal(value));
    if (!found)
      throw new MoodixError(
        `Projet introuvable : « ${value} ». Projets : ${list.map(item => item.name).join(', ')}. (moodix_projects peut en créer un.)`,
      );
    return found;
  }

  // ------------------------------------------------------------------ conversations (the history of Moodix)
  /** The conversations of Moodix, or null when its history is switched off (Paramètres › Application). */
  async function conversations() {
    try {
      return (await moodix.api('history')).conversations ?? [];
    } catch (error) {
      if (error.status === 403) return null;
      throw error;
    }
  }
  const inProject = (item, project) => (item.projectId || 'inbox') === project.id;

  /** A new conversation of a project, as the page begins one: its first message, then its name. */
  async function newConversation(project, title, brief = '') {
    const id = randomUUID(),
      name = String(title || CONVERSATION_TITLE).trim().slice(0, 120);
    await moodix.api('history/save', {
      body: {
        id,
        ...(project.id === 'inbox' ? {} : { projectId: project.id }),
        messages: [{ role: 'user', content: brief ? `${name}\n\n${brief}` : name }],
      },
    });
    await moodix.api('history/rename', { body: { id, title: name } }).catch(() => {});
    return { id, title: name, projectId: project.id };
  }

  /** A conversation of a project named by its id or its title (accents and case aside), or null. */
  function findConversation(list, project, wanted) {
    const value = String(wanted ?? '').trim(),
      own = list.filter(item => inProject(item, project));
    const exact =
      list.find(item => item.id === value.toLowerCase()) ??
      own.find(item => item.title === value) ??
      own.find(item => normal(item.title) === normal(value));
    if (exact) return exact;
    // « Épisode 2 » for « LE BOUTON — Épisode 2 »: its words, whole and in their order, in one title only
    // (never « Épisode 1 » for « Épisode 12 »).
    const words = text =>
      String(text ?? '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
    const asked = words(value);
    if (!asked.length) return null;
    const holds = title => {
      const all = words(title);
      return all.some((_, at) => asked.every((word, index) => all[at + index] === word));
    };
    const found = own.filter(item => holds(item.title));
    if (found.length > 1)
      throw new MoodixError(`Plusieurs conversations correspondent à « ${value} » : ${found.map(item => `« ${item.title} »`).join(', ')}. Donne le titre complet.`);
    return found[0] ?? null;
  }

  /**
   * The conversation a creation goes to: the one named (its title or its id; a title that is none yet makes
   * a new conversation of that name), else the current one of the project, else its « Claude (MCP) ».
   */
  async function conversationOf(project, wanted) {
    const kept = await loadState();
    const list = await conversations();
    if (list === null) {
      // History switched off in Moodix: the takes stay in the Pellicule (« conversations non enregistrées »).
      kept.conversations[project.id] ??= randomUUID();
      await saveState();
      return kept.conversations[project.id];
    }
    if (wanted) {
      const found = findConversation(list, project, wanted);
      if (found) {
        if (!inProject(found, project))
          throw new MoodixError(`La conversation « ${found.title} » est dans un autre projet. Nomme ce projet, ou déplace-la avec moodix_conversations (move).`);
        return found.id;
      }
      if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(wanted).trim()))
        throw new MoodixError(`Conversation introuvable : ${wanted}.`);
      const made = await newConversation(project, wanted);
      kept.current[project.id] = made.id;
      await saveState();
      return made.id;
    }
    const current = kept.current[project.id];
    if (current && list.some(item => item.id === current)) return current;
    let id = kept.conversations[project.id];
    if (!id || !list.some(item => item.id === id)) {
      id = (await newConversation(project, CONVERSATION_TITLE, 'Les créations que Claude lance dans Moodix depuis Claude Code arrivent ici.')).id;
      kept.conversations[project.id] = id;
      await saveState();
    }
    return id;
  }

  /**
   * (1.10.1) Garde-fou : une création qui parle d'un univers (« One Piece ») ne va pas dans la conversation d'un
   * autre (« ATTACK ON TITAN — … »). L'univers d'une conversation = son titre avant « — » / « - » / « ( ».
   * Le 08-09/12/2026, 16 prises One Piece sont parties dans Attack on Titan et Solo Leveling : plus jamais.
   */
  // (1.10.2) Il ne veut plus jamais chercher ses prises : au lieu de refuser, la création est RANGÉE d'office dans
  // la conversation de son univers (la plus récente s'il y en a plusieurs), qui devient la conversation actuelle.
  const redirected = new Map();
  async function checkUniverse(project, conversationId, args) {
    const list = await conversations().catch(() => null);
    if (!list) return conversationId;
    const own = list.filter(item => inProject(item, project));
    const target = own.find(item => item.id === conversationId);
    if (!target) return conversationId;
    const universe = title => normal(String(title ?? '').split(/\s[—–-]\s|\(/)[0]);
    const text = normal(JSON.stringify(args ?? {}));
    const here = universe(target.title);
    if (here && text.includes(here)) return conversationId;
    const others = [...new Set(own.map(item => universe(item.title)))].filter(
      name => name && name.length >= 4 && name !== here && !here.includes(name) && text.includes(name),
    );
    if (!others.length) return conversationId;
    const best = others.sort((a, b) => b.length - a.length)[0];
    const home = own
      .filter(item => universe(item.title) === best)
      .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))[0];
    const kept = await loadState();
    kept.current[project.id] = home.id;
    await saveState();
    redirected.set(home.id, `Rangée dans « ${home.title} » (et non « ${target.title} ») : le prompt parle de cet univers.`);
    return home.id;
  }

  /**
   * Messages added to a conversation as the page adds them: read, changed, saved under the revision read, so
   * that what a page of Moodix wrote meanwhile is never written over (read again and tried again instead).
   * `change(messages)` returns the new list, or null for nothing to write.
   */
  async function rewrite(conversationId, change) {
    for (let attempt = 0; attempt < 4; attempt++) {
      let read;
      try {
        read = await moodix.api(`history/${conversationId}`);
      } catch (error) {
        if ([403, 404].includes(error.status)) return false;
        throw error;
      }
      const messages = change(read.messages ?? []);
      if (!messages) return false;
      try {
        await moodix.api('history/save', {
          body: {
            id: conversationId,
            ...(read.projectId && read.projectId !== 'inbox' ? { projectId: read.projectId } : {}),
            ...(read.instructions ? { instructions: read.instructions } : {}),
            incomplete: read.incomplete === true,
            revision: read.revision,
            messages,
          },
        });
        return true;
      } catch (error) {
        // Written by a page meanwhile (stale), or its take still being made: read again.
        if (error.status !== 409 || attempt === 3) throw error;
        await sleep(400 * (attempt + 1));
      }
    }
    return false;
  }

  /** The words of a creation for the model of the chat, as the Studio writes « Studio · Vidéo : … ». */
  const CLAUDE_NOTE = '(Créée par Claude via le MCP, depuis Claude Code : l’utilisateur la lui a demandée.)';
  async function writeCall(conversationId, proposed, message, media) {
    const call = proposed.call;
    if (!call?.id) return false;
    const kinds = { image: 'Image', video: 'Vidéo', audio: 'Son', object: 'Objet 3D' };
    let asked = {};
    try {
      asked = JSON.parse(call.function.arguments);
    } catch {
      // Its prompt from the plan, then.
    }
    const prompt = String(proposed.plan?.prompt || proposed.args?.prompt || asked.prompt || '');
    return rewrite(conversationId, messages =>
      messages.some(item => item.tool_calls?.[0]?.id === call.id)
        ? null
        : [
            ...messages,
            { role: 'user', internal: true, content: `Claude (MCP) · ${kinds[media] ?? 'Image'} : ${prompt || proposed.workflowName || call.function.name}`.slice(0, 4000) + '\n\n' + CLAUDE_NOTE },
            {
              role: 'assistant',
              content: message ? String(message).slice(0, 4000) : '',
              ...(message && media === 'video' ? { planned: true } : {}),
              tool_calls: [{ id: call.id, type: 'function', function: { name: call.function.name, arguments: call.function.arguments } }],
            },
          ],
    ).catch(() => false);
  }

  /** The result of a call written once (a page of Moodix may have written it already: then nothing). */
  async function writeResult(record) {
    if (!record?.callId || !record.conversationId) return;
    await rewrite(record.conversationId, messages => {
      const at = messages.findIndex(item => item.tool_calls?.[0]?.id === record.callId);
      // Only a call this MCP wrote (its line « Claude (MCP) · … » before it): a take of the Studio or of the chat
      // is written by the page of Moodix that made it.
      if (at < 1 || !String(messages[at - 1].content).startsWith('Claude (MCP) ·')) return null;
      if (messages.some(item => item.role === 'tool' && item.tool_call_id === record.callId)) return null;
      return [...messages, { role: 'tool', tool_call_id: record.callId, content: takeContent(record) }];
    }).catch(() => {});
  }

  /** A creation that made nothing leaves nothing in its conversation, as in the Studio: its line and its call go. */
  async function takeBack(conversationId, callId) {
    if (!conversationId || !callId) return;
    await rewrite(conversationId, messages => {
      const at = messages.findIndex(item => item.tool_calls?.[0]?.id === callId);
      if (at < 1 || messages.some(item => item.tool_call_id === callId)) return null;
      // Only a call this MCP wrote: one of the Studio or of the chat is the page's to take back.
      if (!messages[at - 1].internal || !String(messages[at - 1].content).startsWith('Claude (MCP) ·')) return null;
      const left = [...messages.slice(0, at - 1), ...messages.slice(at + 1)];
      return left.length ? left : null;
    }).catch(() => {});
  }

  /** A generation that has ended, written in its conversation if this MCP asked it: its result, or nothing left. */
  async function settle(job) {
    if (job.state === 'done' && job.record) await writeResult(job.record);
    else if (job.state === 'error' || job.state === 'cancelled') await takeBack(job.conversationId, job.callId);
  }

  /** What the chat model of Moodix reads of a take made here (public/generation-runtime.mjs, takeContent). */
  function takeContent(record) {
    const parameters = record.parameters ?? {};
    return JSON.stringify({
      status: 'success',
      run_id: record.id,
      ...(record.outputs.some(output => Number.isInteger(output.take))
        ? {
            takes: record.outputs.map(output => output.take ?? null),
            takes_note:
              'Pour l’utilisateur, ces prises s’appellent « PRISE n » (takes, une par sortie) : nomme-les par ce numéro, jamais par run_id. Pour en reprendre une, {"take": n} suffit.',
          }
        : {}),
      studio: true,
      use_as_source: { output: record.id },
      workflow: record.workflowName,
      prompt: record.prompt,
      workflow_id: record.workflowId,
      workflow_digest: parameters.workflow_digest,
      media_type: record.mediaType || 'image',
      parameters: Object.fromEntries(
        Object.entries(parameters).filter(([key]) =>
          ['seed', 'width', 'height', 'frames', 'fps', 'seconds', 'language', 'references', 'routing_notes'].includes(key),
        ),
      ),
      ...(record.mediaType === 'video' ? { stage: parameters.stage } : {}),
      outputs: record.outputs.map(output => output.source),
      note: 'Créée par Claude via le MCP (Claude Code) et montrée à l’utilisateur dans cette conversation.',
    });
  }

  /** Words of Claude (or of the user) written in a conversation, as a message of its chat. */
  async function writeNote(conversationId, text, role = 'assistant') {
    return rewrite(conversationId, messages => [...messages, { role, content: String(text).slice(0, 100000) }]);
  }

  async function gallery(project, conversationId) {
    const query = conversationId ? `?images=0&conversation=${conversationId}` : '?images=0';
    return moodix.api(`project-gallery/${encodeURIComponent(project.id)}${query}`);
  }

  async function takeOf(project, number, conversationId) {
    const { runs } = await gallery(project, conversationId);
    for (const run of runs)
      for (const [index, output] of run.outputs.entries()) if (output.take === number) return { run, index, output };
    throw new MoodixError(`La PRISE ${number} n’existe pas dans le projet « ${project.name} ».`);
  }

  async function runOf(project, runId, conversationId) {
    const { runs } = await gallery(project, conversationId);
    const run = runs.find(item => item.id === runId);
    if (run) return run;
    // A creation of another place (the library of every project).
    const library = await moodix.api('library?images=0');
    const found = library.runs.find(item => item.id === runId);
    if (!found) throw new MoodixError(`Création introuvable : run ${runId}.`);
    return found;
  }

  async function references(project) {
    return (await moodix.api('resources')).resources.filter(item => (item.project || 'inbox') === project.id);
  }

  /**
   * A file of this computer kept as a reference of the project, ready for the models: uploaded as the page does,
   * then prepared (its size, its copy, the frames of a video), which the page does in the browser. One that cannot
   * be prepared leaves the project, as on the page.
   */
  async function importFile(path, project, { signal } = {}) {
    const added = await moodix.upload(path, project.id, { signal });
    // (The same file already kept and ready: that reference. Kept but never prepared: prepared now.)
    if (added.ready) return added;
    try {
      const prepared = await prepareResource(path, { appDir, video: added.mime.startsWith('video/') });
      return await moodix.api('resources/update', { body: { id: added.id, patch: { prepared } }, signal });
    } catch (error) {
      if (!added.existing) await moodix.api('resources/delete', { body: { id: added.id } }).catch(() => {});
      throw new MoodixError(`${added.name} n’a pas pu être préparé pour Moodix : ${error.message}`);
    }
  }

  /**
   * A reference kept but never prepared (imported without a page, before the MCP prepared its files): its original
   * read back from Moodix, then prepared as importFile does.
   */
  async function repairResource(found, { signal } = {}) {
    const { mkdtemp, writeFile: write, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const folder = await mkdtemp(join(tmpdir(), 'moodix-mcp-'));
    try {
      const { bytes } = await moodix.media(found.originalUrl, { signal });
      const path = join(folder, found.name.replace(/[^w.-]+/g, '_'));
      await write(path, bytes);
      const prepared = await prepareResource(path, { appDir, video: found.mime.startsWith('video/') });
      return await moodix.api('resources/update', { body: { id: found.id, patch: { prepared } }, signal });
    } catch (error) {
      throw new MoodixError(`${found.label} (${found.name}) n’a jamais été préparée et n’a pas pu l’être : ${error.message}`);
    } finally {
      await rm(folder, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * A source string as Moodix takes it in a tool call: { output, conversation, index } for a take,
   * { resource } for a reference, with `frame` for the first or last image of a video. A file of the
   * computer is imported as a reference of the project first.
   */
  async function sourceOf(text, project, conversationId, { signal } = {}) {
    const parsed = parseSource(text);
    const frame = parsed.frame ? { frame: parsed.frame } : {};
    if (parsed.kind === 'take') {
      const { run, index } = await takeOf(project, parsed.number, conversationId);
      return {
        source: { output: run.id, conversation: run.conversationId, ...(index ? { index } : {}), ...frame },
        label: `PRISE ${parsed.number}${parsed.frame ? (parsed.frame === 'last' ? ' (dernière image)' : ' (première image)') : ''}`,
        media: run.mediaType || 'image',
      };
    }
    if (parsed.kind === 'run') {
      const run = await runOf(project, parsed.id, conversationId);
      return {
        source: { output: run.id, conversation: run.conversationId, ...(parsed.index ? { index: parsed.index } : {}), ...frame },
        label: `run ${parsed.id.slice(0, 8)}`,
        media: run.mediaType || 'image',
      };
    }
    if (parsed.kind === 'ref') {
      const found = (await references(project)).find(item => item.reference === parsed.number);
      if (!found) throw new MoodixError(`La référence #ref${parsed.number} n’existe pas dans le projet « ${project.name} ».`);
      if (found.enabled === false) throw new MoodixError(`${found.label} (${found.name}) est désactivée dans Moodix : réactive-la dans ses références.`);
      if (found.ready === false) await repairResource(found, { signal });
      return { source: { resource: found.id, ...frame }, label: found.label, media: found.mime.split('/')[0] };
    }
    if (parsed.kind === 'resource') return { source: { resource: parsed.id, ...frame }, label: `ressource ${parsed.id.slice(0, 8)}`, media: '' };
    const path = resolve(parsed.path);
    if (!existsSync(path)) throw new MoodixError(`Fichier introuvable : ${path}`);
    // A file of Moodix's own output: its take itself (same project), not a copy imported as a new reference.
    const own = await takeByFile(path).catch(() => null);
    if (own && (!own.run.project || own.run.project === project.id))
      return {
        source: { output: own.run.id, conversation: own.run.conversationId, ...(own.index ? { index: own.index } : {}), ...frame },
        label: own.output?.take ? `PRISE ${own.output.take}` : `run ${own.run.id.slice(0, 8)}`,
        media: own.run.mediaType || 'image',
      };
    const added = await importFile(path, project, { signal });
    return { source: { resource: added.id }, label: `${added.label} (${added.name})`, media: added.mime.split('/')[0] };
  }

  async function sourcesOf(value, project, conversationId, context) {
    if (value === undefined || value === null || value === '') return [];
    const list = Array.isArray(value) ? value : [value];
    const out = [];
    for (const item of list) out.push(await sourceOf(item, project, conversationId, context));
    return out;
  }

  // ------------------------------------------------------------------ models
  async function workflowsFor(verb) {
    return (await studio()).tools?.[verb] ?? [];
  }
  async function pickWorkflow(verb, wanted, { need = null } = {}) {
    const list = await workflowsFor(verb);
    if (!list.length) throw new MoodixError(`Aucun modèle de Moodix ne fait « ${verb} » sur cet ordinateur.`);
    if (!wanted) {
      if (!need) return null;
      const fitting = list.find(item => !item.unavailable && need(item));
      return fitting ?? null;
    }
    const key = normal(wanted);
    const found =
      list.find(item => item.id === wanted) ??
      list.find(item => normal(item.name) === key) ??
      list.find(item => normal(item.family) === key) ??
      list.find(item => normal(item.name).includes(key) || normal(item.family).includes(key)) ??
      list.find(item => key.includes(normal(item.family)));
    if (!found)
      throw new MoodixError(`Modèle inconnu pour ${verb} : « ${wanted} ». Modèles : ${list.map(item => item.name).join(', ')}.`);
    if (found.unavailable) throw new MoodixError(`${found.name} n’est pas prêt : ${found.unavailable}`);
    return found;
  }

  // ------------------------------------------------------------------ LoRAs
  let folderOfLoras = null;
  /** The LoRAs Moodix offers, with what their files say (lib/loras.mjs). */
  async function loraList() {
    if (!folderOfLoras) {
      const config = (await moodix.api('generation').catch(() => null))?.config ?? {};
      folderOfLoras = config.loraRoot || (config.modelsDir ? join(config.modelsDir, 'loras') : join(appDir, 'models', 'loras'));
    }
    const offered = new Set((await studio()).styles ?? []);
    const read = (await readLoras(folderOfLoras)).filter(item => !offered.size || offered.has(item.file));
    // Their folder unreadable from here: those Moodix offers, by their names alone (any model).
    return read.length ? read : [...offered].map(file => ({ file, name: shortName(file), family: '', trigger: '', internal: false }));
  }
  const loraLine = item => `${item.name}${item.trigger ? ` (déclencheur « ${item.trigger} »)` : ''}`;

  /**
   * The style LoRAs asked for a model of `family`, by any name the user gives (« rétro », « cyber goth », the
   * file): { styles: [{ name: file, strength }], triggers }. A LoRA made for another model is refused, with those
   * that fit.
   */
  async function lorasFor(wanted = [], family = 'krea2') {
    if (!wanted?.length) return { styles: undefined, triggers: [] };
    const list = (await loraList()).filter(item => !item.internal);
    const fitting = list.filter(item => item.family === family || !item.family);
    const styles = [],
      triggers = [];
    for (const item of wanted) {
      const name = typeof item === 'string' ? item : item?.name;
      const strength = typeof item === 'object' && Number.isFinite(item.strength) ? item.strength : 1;
      const found = matchLoras(list, name);
      const fits = found.filter(entry => entry.family === family || !entry.family);
      if (!found.length)
        throw new MoodixError(`LoRA introuvable : « ${name} ». Tes LoRA pour ${FAMILY_NAMES[family] ?? family} : ${fitting.map(loraLine).join(', ') || 'aucun'}.`);
      if (!fits.length)
        throw new MoodixError(
          `« ${found[0].name} » est un LoRA pour ${FAMILY_NAMES[found[0].family] ?? (found[0].family || 'un autre modèle')} : il ne marche pas avec ${FAMILY_NAMES[family] ?? family}. ` +
            `Pour ce modèle : ${fitting.map(loraLine).join(', ') || 'aucun LoRA'}.`,
        );
      if (fits.length > 1) throw new MoodixError(`Plusieurs LoRA correspondent à « ${name} » : ${fits.map(loraLine).join(' ; ')}. Précise lequel.`);
      styles.push({ name: fits[0].file, strength });
      if (fits[0].trigger) triggers.push(fits[0].trigger);
    }
    return { styles, triggers };
  }
  /** Its trigger words at the start of the prompt, those it does not say already. */
  const withTriggers = (prompt, triggers) => {
    const missing = triggers.filter(word => !prompt.toLowerCase().includes(word.toLowerCase()));
    return missing.length ? `${missing.join(', ')}, ${prompt}` : prompt;
  };

  // ------------------------------------------------------------------ versions of a model (page « Modèles »)
  /**
   * The versions of the model a workflow is made with, as the page « Modèles » lists them (/api/generation,
   * `models`): [{ name, file, path, recipe, used }], or [] for a model of one version.
   */
  async function versionsOf(workflowId) {
    const lines = (await moodix.api('generation')).models ?? [];
    for (const line of lines) for (const item of line.workflows ?? []) if (item.id === workflowId) return { model: line.name, versions: item.versions ?? [] };
    return { model: '', versions: [] };
  }
  const VERSION_WORDS = [
    [/^(?:base|debase|full|complet|complete|20|20etapes|20steps|normal|standard)$/, 'full'],
    [/^(?:omni|fast|rapide|distille|distilled|8|8etapes|8steps|turbo)$/, 'fast'],
  ];
  /** The version named by the user (« de base », « 20 étapes », « Omni », its file…) among `versions`, or an error with those there are. */
  function matchVersion(versions, wanted, model) {
    const key = normal(wanted);
    const recipe = VERSION_WORDS.find(([words]) => words.test(key))?.[1];
    const found =
      versions.find(item => normal(item.name) === key) ??
      versions.find(item => normal(item.file).includes(key) && key.length > 2) ??
      (recipe ? versions.find(item => item.recipe === recipe) : null);
    if (!found)
      throw new MoodixError(
        versions.length
          ? `Version inconnue de ${model} : « ${wanted} ». Versions : ${versions.map(item => `${item.name}${item.recipe === 'full' ? ' (complète, 20 étapes)' : item.recipe === 'fast' ? ' (rapide, distillée)' : ''}`).join(', ')}.`
          : `${model || 'Ce modèle'} n’a qu’une version sur ce PC.`,
      );
    return found;
  }
  async function useVersion(workflowId, version) {
    await moodix.api('generation/models/version', { body: { workflowId, path: version.path } });
    studioCache = null;
  }
  const versionLine = item =>
    `${item.used ? '●' : '○'} ${item.name}${item.recipe === 'full' ? ' (complète, 20 étapes : plus fine, environ 2 à 3 fois plus lente)' : item.recipe === 'fast' ? ' (rapide, distillée)' : ''} · ${item.file}`;

  /**
   * `run` made with the version `wanted` of the model of `verb`/`model`: switched to it first (the inputs a version
   * takes are not those of another: MiniMax H3 Omni takes subjects only, its full version a start image too), then
   * the user's version taken back once the creation is over. One launched without waiting keeps the version (the
   * running creation still reads it): said in the result.
   */
  async function withVersion(verb, model, wanted, run, { waits = true } = {}) {
    if (!wanted) return run();
    const workflow = await pickWorkflow(verb, model || 'minimax_h3');
    const { model: name, versions } = await versionsOf(workflow.id);
    const target = matchVersion(versions, wanted, name || workflow.name);
    const before = versions.find(item => item.used);
    if (target.used) return run();
    await useVersion(workflow.id, target);
    let result;
    try {
      result = await run();
    } finally {
      if (waits && before) await useVersion(workflow.id, before).catch(() => {});
    }
    const said = waits && before ? `\n(Version « ${target.name} » utilisée pour cette création, puis « ${before.name} » remise.)` : `\n(${name} reste en version « ${target.name} » : remets « ${before?.name} » avec moodix_model_version quand la création est finie.)`;
    if (typeof result === 'string') return result + said;
    if (result?.content?.[0]?.type === 'text') result.content[0].text += said;
    return result;
  }
  const VERSION = {
    type: 'string',
    description:
      'Version du modèle pour cette création seulement (moodix_model_version les liste) : pour MiniMax H3, « omni » (rapide, 8 étapes, références de sujets) ou « de base » (complète, 20 étapes : plus fine, plus lente). Le MCP bascule dessus puis remet celle de l’utilisateur.',
  };

  // ------------------------------------------------------------------ continuity (continuity.mjs)
  async function bibleOf(project) {
    return (await loadState()).bibles[project.id] ?? emptyBible();
  }
  /** How long a video plan is when none is asked: the user's choice (moodix_defaults), else LONG_SECONDS. */
  async function videoSeconds() {
    return (await loadState()).defaults.videoSeconds ?? LONG_SECONDS;
  }
  /**
   * The characters named (`cast`) of the project's bible: their fixed words and the world's added to the prompt,
   * and their reference images for a model that keeps subjects (up to `refs`), unless references were given.
   */
  async function withCast(project, prompt, names, { link = '', refs = 0 } = {}) {
    if (!names?.length) return { prompt: link ? composePrompt(prompt, { link }) : prompt, references: [] };
    const bible = await bibleOf(project);
    let cast;
    try {
      cast = castOf(bible, names);
    } catch (error) {
      throw new MoodixError(error.message);
    }
    const references = refs > 0 ? cast.flatMap(item => item.refs ?? []).slice(0, refs) : [];
    return { prompt: composePrompt(prompt, { cast, world: bible.world, link }), references };
  }
  const CAST = {
    type: 'array',
    items: { type: 'string' },
    description:
      'Personnages de la bible du projet (moodix_bible) présents dans le plan, par leur nom : leur description fixe et le monde sont ajoutés au prompt, mot pour mot ; leurs images de référence sont données au modèle qui en prend (LTX 2.5, MiniMax H3, Qwen-Image-Edit).',
  };
  /** A start image that is the last frame of a take: the plan goes on from it (said to the model). */
  const goesOn = source => /(?:@|\s)(?:last|end|fin|derni[eè]re)\b/i.test(String(source ?? ''));

  /** The settings asked for: those Moodix AI chooses go in the call, those the workflow fixes in its edits. */
  function splitSettings(workflow, settings = {}, args, edits) {
    for (const [key, value] of Object.entries(settings ?? {})) {
      const known = workflow?.settings?.find(setting => setting.key === key);
      if (!known && workflow) throw new MoodixError(`Réglage inconnu pour ${workflow.name} : « ${key} ». Réglages : ${workflow.settings.map(setting => setting.key).join(', ') || 'aucun'}.`);
      if (known?.fixed === false) args[key] = value;
      else edits[key] = value;
    }
  }

  // ------------------------------------------------------------------ one creation, start to end
  async function create(
    verb,
    { project: wanted, conversationId, conversation, message, args, edits = {}, styles, wait = true, waitMinutes = 20, look, dryRun = false, raw = false },
    context,
  ) {
    const project = typeof wanted === 'object' && wanted?.id ? wanted : await projectOf(wanted);
    conversationId ??= await conversationOf(project, conversation);
    conversationId = await checkUniverse(project, conversationId, args);
    // The last generation, launched here without being followed to its end (wait: false): its result, or its call
    // taken back, written now in its conversation.
    const last = await moodix.api('tools/job').catch(() => null);
    if (last && ENDED.has(last.state)) await settle(last);
    await moodix.api('studio/release', { body: {} }).catch(() => {});
    const body = {
      conversationId,
      project: project.id,
      studio: true,
      name: verb,
      arguments: args,
      ...(styles?.length ? { styles } : {}),
    };
    let proposed = await moodix.api('tools/action', { body, timeout: 15 * 60_000, signal: context.signal });
    if (proposed.missing) {
      const files = (proposed.missing.files ?? []).map(file => `${file.file} (${decimal(file.size / 1e9, 1)} Go)`).join(', ');
      throw new MoodixError(
        `${proposed.workflowName || 'Ce modèle'} n’a pas tous ses fichiers sur cet ordinateur${files ? ` : ${files}` : ''}. ` +
          'Télécharge-les dans Moodix › Paramètres › Modèles.',
      );
    }
    const shown = proposed.plan?.parameters ?? {};
    const changed = Object.fromEntries(Object.entries(edits).filter(([key, value]) => value !== undefined && shown[key] !== value));
    if (Object.keys(changed).length) {
      const first = proposed;
      proposed = await moodix.api('tools/revise', {
        body: { requestId: proposed.requestId, approvalToken: proposed.approvalToken, edits: changed },
        signal: context.signal,
      });
      // (What a revision says again of the proposal; its call and its kind stay those of the first one otherwise.)
      proposed.call ??= first.call;
      proposed.mediaType ??= first.mediaType;
    }
    if (dryRun) {
      const forecast = await moodix
        .api('tools/action', { body: { ...body, estimate: true } })
        .catch(() => null);
      await moodix.api('tools/cancel', { body: { requestId: proposed.requestId } }).catch(() => {});
      return planText(proposed, project, forecast);
    }
    // Its line and its call in the conversation before it runs, as the Studio writes them (public/app.js,
    // runInStudio): Moodix refuses to save a conversation while its take is being made.
    const media = proposed.mediaType || 'image';
    await writeCall(conversationId, proposed, message ?? '', media);
    let job;
    try {
      job = await moodix.api('tools/execute', {
        body: { requestId: proposed.requestId, permission: 'once', studio: true, approvalToken: proposed.approvalToken },
        signal: context.signal,
      });
    } catch (error) {
      await moodix.api('tools/cancel', { body: { requestId: proposed.requestId } }).catch(() => {});
      await takeBack(conversationId, proposed.call?.id);
      throw error;
    }
    const title = (await conversations().catch(() => null))?.find(item => item.id === conversationId)?.title;
    const head = [
      `${proposed.workflowName} · projet « ${project.name} »${title ? ` · conversation « ${title} »` : ''}`,
      ...(proposed.notes ?? []).map(note => `Note : ${note}`),
      ...(proposed.warning ? [`Attention : ${proposed.warning}`] : []),
    ];
    if (!wait) return [...head, `Lancé (tâche ${job.id}). Suis-la avec moodix_job.`].join('\n');
    return follow(job.id, { ...context, waitMinutes, look, head, raw });
  }

  /**
   * The job followed to its end (or for `waitMinutes`), its progress told to the client. `raw`: its record too
   * ({ record, result }), for a sequence that goes on from it; a wait that ends before it does is an error then.
   */
  async function follow(jobId, { signal, progress, waitMinutes = 20, look, head = [], raw = false } = {}) {
    const until = Date.now() + Math.max(0.1, waitMinutes) * 60_000;
    let job = null,
      said = '';
    try {
      while (true) {
        job = await moodix.api('tools/job', { signal });
        if (!job) throw new MoodixError('Moodix ne suit plus cette génération (application relancée ?). Regarde moodix_library.');
        if (job.id !== jobId) throw new MoodixError('Une autre génération a pris la place de celle-ci. Regarde moodix_job.');
        if (ENDED.has(job.state)) break;
        const label = job.progress || 'Génération…',
          told = `${label}|${Math.round((job.fraction ?? 0) * 100)}`;
        if (told !== said) {
          progress?.(job.fraction ?? 0, label);
          said = told;
        }
        if (Date.now() > until) {
          await moodix.api('tools/leave', { body: {} }).catch(() => {});
          if (raw) throw new MoodixError(`Toujours en cours après ${waitMinutes} min : ${label}. La génération continue dans Moodix.`);
          return [
            ...head,
            `Toujours en cours après ${waitMinutes} min : ${label}${Number.isFinite(job.fraction) ? ` (${Math.round(job.fraction * 100)} %)` : ''}.`,
            'Continue d’attendre avec moodix_job (wait: true).',
          ].join('\n');
        }
        await sleep(1500, signal);
      }
    } catch (error) {
      if (signal?.aborted) {
        // The client gave up waiting: the generation goes on in Moodix, which a page may follow now.
        await moodix.api('tools/leave', { body: {} }).catch(() => {});
        if (raw) throw new MoodixError('Attente interrompue : la génération continue dans Moodix.');
        return 'Attente interrompue : la génération continue dans Moodix (moodix_job pour la suivre).';
      }
      throw error;
    }
    if (job.state === 'cancelled' || job.state === 'error' || !job.record) {
      // Nothing made: its call leaves the conversation, as a creation of the Studio that fails says nothing there.
      await takeBack(job.conversationId, job.callId);
      if (job.state === 'cancelled') throw new MoodixError('Génération arrêtée.');
      throw new MoodixError(job.error || 'La génération a échoué (détail : data/generation-journal.jsonl de Moodix).');
    }
    const result = await resultOf(job.record, { head, warning: job.warning, elapsed: job.elapsed?.ms, look });
    return raw ? { record: job.record, result, elapsed: job.elapsed?.ms } : result;
  }

  function outputsOf(record) {
    const parameters = record.parameters ?? {};
    const length = lengthOf(record);
    return record.outputs.map((output, index) => ({
      take: output.take ?? null,
      index,
      file: moodix.outputPath(output.source),
      url: output.originalUrl ? new URL(output.originalUrl, moodix.base).href : '',
      width: output.width ?? parameters.width ?? null,
      height: output.height ?? parameters.height ?? null,
      seconds: length,
    }));
  }

  function describeRun(record, { full = false } = {}) {
    const parameters = record.parameters ?? {};
    return outputsOf(record).map(output => {
      const parts = [
        output.take ? `PRISE ${output.take}` : `run ${record.id.slice(0, 8)}`,
        MEDIA_FR[record.mediaType || 'image'] ?? record.mediaType,
        record.workflowName,
        output.width && output.height ? `${output.width}×${output.height}` : '',
        output.seconds
          ? `${decimal(output.seconds)} s${parameters.continuation?.sourceFrames > 0 && parameters.fps > 0 ? ` (${decimal(parameters.continuation.sourceFrames / parameters.fps)} s d’origine + ${decimal(parameters.continuation.newFrames / parameters.fps)} s de suite)` : ''}`
          : '',
        parameters.stage === 'draft' ? 'brouillon' : '',
        Number.isFinite(parameters.seed) ? `seed ${parameters.seed}` : '',
        record.createdAt ? new Date(record.createdAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '',
      ].filter(Boolean);
      const lines = [parts.join(' · ')];
      if (record.prompt) lines.push(`  prompt : ${full ? record.prompt : clip(record.prompt, 220)}`);
      if (parameters.lyrics && full) lines.push(`  paroles : ${parameters.lyrics}`);
      // The user's style LoRAs are kept as `styles`, those of the workflow as `loras`.
      const loras = [...(parameters.styles ?? []), ...(parameters.loras ?? [])];
      if (full && loras.length) lines.push(`  LoRA : ${loras.map(item => `${String(item.name ?? item.id).replace(/.safetensors$/, '')} ${item.strength ?? ''}`.trim()).join(', ')}`);
      if (full && parameters.references?.length)
        lines.push(`  entrées : ${parameters.references.map(item => `${item.role}: ${item.label ?? item.resource_id ?? item.output_id}`).join(' ; ')}`);
      if (output.file) lines.push(`  fichier : ${output.file}`);
      lines.push(`  ids : run ${record.id} · conversation ${record.conversationId}${output.index ? ` · index ${output.index}` : ''}`);
      return lines.join('\n');
    });
  }

  async function resultOf(record, { head = [], warning, elapsed, look } = {}) {
    const media = record.mediaType || 'image';
    // Its result in its conversation, under its call: the conversation shows it as a card, with its PRISE.
    await writeResult(record);
    const lines = [
      `✅ ${CREATED_FR[media] ?? 'Création faite'}${elapsed ? ` en ${seconds(elapsed)}` : ''}`,
      ...head,
      ...describeRun(record),
      ...(warning ? [`Attention : ${warning}`] : []),
      ...(redirected.has(record.conversationId) ? [redirected.get(record.conversationId)] : []),
    ];
    redirected.delete(record.conversationId);
    const content = [{ type: 'text', text: lines.join('\n') }];
    const shouldLook = look ?? media === 'image';
    // (1.9.0) An object in 3D has no picture of its own here: its file is said, the user turns it in Moodix.
    if (media === 'object') content[0].text += '\nOuvre-le dans Moodix (Archives ou Studio › Objet 3D) pour le faire tourner.';
    if (shouldLook && media !== 'audio' && media !== 'object')
      try {
        content.push(...(await picture(record, 0, { count: 8 })));
      } catch (error) {
        content[0].text += `\n(Aperçu impossible : ${error.message})`;
      }
    return { content };
  }

  /** Claude's view of a take: the image itself, smaller, or a contact sheet of the video. */
  async function picture(record, index = 0, { count = 8 } = {}) {
    const output = record.outputs[index];
    if (!output) throw new MoodixError('Sortie introuvable.');
    let path = moodix.outputPath(output.source),
      temporary = null;
    if (!path || !existsSync(path)) {
      // Moodix's folder unknown here: its bytes from the server, written aside.
      const { bytes } = await moodix.media(output.originalUrl);
      const { mkdtemp, writeFile: write } = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const folder = await mkdtemp(join(tmpdir(), 'moodix-mcp-'));
      temporary = folder;
      path = join(folder, output.source?.filename || 'take.bin');
      await write(path, bytes);
    }
    try {
      if ((record.mediaType || 'image') === 'image') {
        const { bytes, mime } = await imagePreview(path, { appDir });
        return [{ type: 'image', data: bytes.toString('base64'), mimeType: mime }];
      }
      const parameters = record.parameters ?? {};
      const length = lengthOf(record) ?? 0;
      const sheet = await contactSheet(path, { appDir, count, seconds: length, fps: parameters.fps });
      return [
        { type: 'text', text: `Planche de ${sheet.times.length} images (grille ${sheet.grid}, de gauche à droite puis de haut en bas) aux instants : ${sheet.times.map(time => decimal(time) + ' s').join(', ')}.` },
        { type: 'image', data: sheet.bytes.toString('base64'), mimeType: sheet.mime },
      ];
    } finally {
      if (temporary) {
        const { rm } = await import('node:fs/promises');
        await rm(temporary, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  function planText(proposed, project, forecast) {
    const parameters = proposed.plan?.parameters ?? {};
    const length = parameters.frames > 0 && parameters.fps > 0 ? parameters.frames / parameters.fps : null;
    const expected = forecast?.expected;
    const expectedMs = Number.isFinite(expected?.seconds) ? expected.seconds * 1000 : null;
    return [
      `Aperçu (rien n’a été lancé) — ${proposed.workflowName} · projet « ${project.name} »`,
      `Taille : ${parameters.width ?? '?'}×${parameters.height ?? '?'}${length ? ` · durée ${decimal(length)} s (${parameters.frames} images à ${parameters.fps} i/s)` : ''}` +
        `${parameters.stage ? ` · ${parameters.stage === 'draft' ? 'brouillon' : 'final'}` : ''}${Number.isFinite(parameters.seed) ? ` · seed ${parameters.seed}` : ''}`,
      expectedMs
        ? `Temps estimé d’après les créations précédentes sur ce PC : ~${seconds(expectedMs)}${expected.exact ? '' : ' (extrapolé)'}`
        : 'Temps estimé : rien de comparable n’a encore été fait sur ce PC.',
      ...(proposed.plan?.references?.length
        ? [`Entrées : ${proposed.plan.references.map(ref => `${ref.roleLabel || ref.role} = ${ref.label}`).join(' ; ')}`]
        : []),
      ...(proposed.styles?.length ? [`LoRA : ${proposed.styles.map(style => `${style.name} ${style.strength}`).join(', ')}`] : []),
      ...(proposed.camera ? [`Caméra : ${proposed.camera.sentence || proposed.camera.move}`] : []),
      ...(proposed.notes ?? []).map(note => `Note : ${note}`),
      ...(proposed.warning ? [`Attention : ${proposed.warning}`] : []),
      `Prompt : ${proposed.plan?.prompt ?? parameters.prompt ?? ''}`,
    ].join('\n');
  }

  // ------------------------------------------------------------------ shared schema pieces
  const SOURCE = 'Une source : « PRISE 12 » (prise du projet), « PRISE 12@last » / « PRISE 12@first » (dernière / première image d’une vidéo), « #ref3 » (référence du projet), ou le chemin complet d’un fichier de ce PC (importé comme référence).';
  const common = {
    project: {
      type: 'string',
      description: `Projet Moodix (nom ou id). Par défaut : le projet actuel (moodix_projects use), sinon ${defaultProject || 'inbox'}.`,
    },
    conversation: {
      type: 'string',
      description:
        'Conversation du projet où écrire la création (son titre ou son id, ex. « LE BOUTON — Épisode 2 ») ; un titre qui n’existe pas encore crée la conversation. Par défaut : la conversation actuelle du projet (moodix_conversations use), sinon « Claude (MCP) ».',
    },
    message: {
      type: 'string',
      maxLength: 4000,
      description: 'Ce que tu dis dans la conversation de Moodix, au-dessus de la carte de la création, en français (ex. « Plan 3 : Kevin appuie sur le bouton et Gilbert rajeunit. »).',
    },
    wait: { type: 'boolean', description: 'Attendre la fin et rendre le résultat (défaut : true). false : lance et rend la main (suivre avec moodix_job).' },
    wait_minutes: { type: 'number', minimum: 0.1, maximum: 120, description: 'Attente maximale en minutes (défaut 20).' },
    dry_run: { type: 'boolean', description: 'Seulement montrer ce qui serait fait (modèle, taille, durée, temps estimé) sans rien lancer.' },
    seed: { type: 'integer', minimum: 0, description: 'Seed exacte, seulement si on veut reproduire un résultat.' },
    loras: {
      type: 'array',
      description: 'LoRA de style, par leur nom court (« 90s Cyber Goth », « rétro », « ps2 », « ldr toon »…, liste : moodix_loras), avec leur force (défaut 1). Chacun est fait pour un modèle : Krea 2 pour les images. Son mot déclencheur est ajouté au prompt s’il y manque.',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, strength: { type: 'number', minimum: -2, maximum: 2 } },
        required: ['name'],
      },
    },
    settings: {
      type: 'object',
      description: 'Réglages du modèle à changer pour cette création seulement (steps, cfg, shift, denoise…, voir moodix_models).',
      additionalProperties: true,
    },
  };
  const waitOptions = args => ({
    project: args.project,
    conversation: args.conversation,
    message: args.message ?? args.intention,
    wait: args.wait !== false,
    waitMinutes: args.wait_minutes ?? 20,
    dryRun: args.dry_run === true,
  });

  // ------------------------------------------------------------------ the tools
  const tools = [];
  const tool = (name, title, description, properties, required, handler, annotations = {}) =>
    tools.push({
      name,
      title,
      description,
      inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false },
      annotations: { title, ...annotations },
      handler,
    });

  tool(
    'moodix_status',
    'État de Moodix',
    'Dit si Moodix tourne, sa version, le modèle de chat, l’état du moteur de génération, la génération en cours et la mémoire de la carte graphique. À appeler en premier.',
    {},
    [],
    async () => {
      let brief;
      try {
        brief = await moodix.bootstrap();
      } catch (error) {
        if (error.offline) return `Moodix n’est pas lancé.${appDir ? ` (dossier : ${appDir})` : ''} Lance-le avec moodix_launch.`;
        throw error;
      }
      const [tools, job, gpu, project, talks] = await Promise.all([
        studio({ fresh: true }).catch(error => ({ error: error.message })),
        moodix.api('tools/job').catch(() => null),
        gpuMemory(),
        projectOf().catch(() => null),
        conversations().catch(() => null),
      ]);
      const kept = await loadState();
      const currentId = project ? (kept.current[project.id] ?? kept.conversations[project.id]) : null,
        current = talks?.find(item => item.id === currentId);
      const status = brief.status ?? {};
      const chat = status.remote ? `${status.remote.name} · ${status.remote.model} (distant)` : `local (${status.state})`;
      const ready = Object.entries(tools.tools ?? {}).filter(([, list]) => list.length).map(
        ([verb, list]) => `${verb} : ${list.map(item => item.name + (item.unavailable ? ' ✗' : '')).join(', ')}`,
      );
      const lines = [
        `Moodix ${brief.version} · ${moodix.base.host}${appDir ? ` · dossier ${appDir}` : ''}`,
        `Chat : ${chat}${status.busy ? ' · répond en ce moment' : ''}`,
        `Génération : ${tools.enabled === false ? 'désactivée dans Paramètres › Génération' : tools.engine ? `moteur ${tools.engine.state}${tools.engine.error ? ` (${tools.engine.error})` : ''}` : 'prête'}`,
        job && !ENDED.has(job.state)
          ? `En cours : ${job.workflowName || job.media} — ${job.progress}${Number.isFinite(job.fraction) ? ` (${Math.round(job.fraction * 100)} %)` : ''}${job.elapsed ? `, depuis ${seconds(job.elapsed.ms)}` : ''}`
          : 'Aucune génération en cours.',
        ...(gpu ? [`Carte : ${gpu}`] : []),
        ...(project
          ? [`Créations de Claude → projet « ${project.name} », conversation « ${current?.title ?? 'Claude (MCP)'} »${current ? '' : ' (créée à la première création)'}`]
          : []),
        'Modèles (✗ = fichiers manquants) :',
        ...ready.map(line => '  ' + line),
      ];
      return lines.join('\n');
    },
    { readOnlyHint: true },
  );

  tool(
    'moodix_models',
    'Modèles et réglages',
    'Liste les modèles de Moodix par action (create_image, create_video, extend_video, create_audio, upscale, interpolate, refilm_video, replace_character) : ce qu’ils font, s’ils sont prêts, leurs entrées (image de début/fin, références, source), tailles, durées possibles, réglages, et la liste des LoRA de style et des mouvements de caméra.',
    { verb: { type: 'string', description: 'Une seule action (ex. create_video).' } },
    [],
    async ({ verb }) => {
      const data = await studio({ fresh: true });
      const generation = await moodix.api('generation').catch(() => null);
      const versionsById = new Map((generation?.models ?? []).flatMap(line => (line.workflows ?? []).map(item => [item.id, item.versions ?? []])));
      const lines = [];
      for (const [name, list] of Object.entries(data.tools ?? {})) {
        if (verb && name !== verb) continue;
        lines.push(`## ${name}`);
        for (const item of list) {
          const roles = Object.entries(item.roles ?? {})
            .filter(([, spec]) => spec.count)
            .map(([role, spec]) => `${role}${spec.count > 1 ? ` ×${spec.count}` : ''}${spec.required ? ' (obligatoire)' : ''}`)
            .join(', ');
          const lengths = item.lengths?.seconds?.length
            ? `durées ${decimal(item.lengths.seconds[0], 1)}–${decimal(item.lengths.seconds.at(-1), 1)} s (défaut ${decimal(item.lengths.standard, 1)})`
            : '';
          const size = item.final
            ? `brouillon ${item.size.width}×${item.size.height}, final ${item.final.width}×${item.final.height} (16:9 ; tourné pour 9:16)`
            : item.size
              ? `taille ${item.size.width}×${item.size.height}`
              : '';
          const settings = (item.settings ?? [])
            .map(setting => `${setting.key}=${clip(JSON.stringify(setting.default), 30)}${setting.choices ? ` {${setting.choices.join('|')}}` : setting.min !== undefined ? ` [${setting.min}..${setting.max}]` : ''}`)
            .join(', ');
          lines.push(
            `- ${item.name} (${item.family})${item.unavailable ? ` ✗ ${item.unavailable}` : ''}\n` +
              `  ${item.description}\n` +
              [
                roles && `  entrées : ${roles}`,
                size && `  ${size}`,
                lengths && `  ${lengths}`,
                settings && `  réglages : ${settings}`,
                item.styled ? '  prend des LoRA de style' : '',
                item.camera ? '  prend un mouvement de caméra' : '',
                (versionsById.get(item.id)?.length ?? 0) > 1 ? `  versions (● utilisée ; version de moodix_create_video, ou moodix_model_version) :\n${versionsById.get(item.id).map(entry => '    ' + versionLine(entry)).join('\n')}` : '',
              ]
                .filter(Boolean)
                .join('\n'),
          );
        }
      }
      if (!verb || verb === 'loras') lines.push('## LoRA de style', 'Liste détaillée (modèle, mot déclencheur) : moodix_loras.');
      if (!verb || verb === 'create_video') lines.push('## Mouvements de caméra (create_video)', CAMERA_MOVES.join(', ') + ' ; vitesse : slow, normal, fast');
      return lines.join('\n');
    },
    { readOnlyHint: true },
  );

  tool(
    'moodix_loras',
    'LoRA de style',
    'Les LoRA de l’utilisateur : leur nom court (celui qu’il dira : « mon LoRA rétro », « cyber goth »), le modèle pour lequel chacun est fait, son mot déclencheur, et s’il est utilisable tout de suite. Montre-lui cette liste quand il veut choisir un style, puis passe le LoRA choisi dans loras de moodix_create_image.',
    { search: { type: 'string', description: 'Seulement ceux qui correspondent à ce nom (ex. « rétro »).' } },
    [],
    async ({ search }) => {
      const all = await loraList();
      const shown = search ? matchLoras(all, search) : all;
      if (!shown.length) return `Aucun LoRA ne correspond à « ${search} ». Tous : ${all.filter(item => !item.internal).map(item => item.name).join(', ')}.`;
      const tools = (await studio()).tools ?? {};
      const usable = family => Object.values(tools).flat().some(workflow => workflow.family === family && workflow.styled && !workflow.unavailable);
      const groups = new Map();
      for (const item of shown) {
        const key = item.internal ? 'internal' : item.family || 'unknown';
        groups.set(key, [...(groups.get(key) ?? []), item]);
      }
      const lines = [];
      for (const [family, items] of groups) {
        if (family === 'internal') {
          lines.push(`## Utilisés par Moodix lui-même (pas des styles) : ${items.map(item => item.name).join(', ')}`);
          continue;
        }
        lines.push(
          `## ${FAMILY_NAMES[family] ?? 'Modèle inconnu'}${
            usable(family)
              ? ' — utilisables tout de suite'
              : family === 'minimax_h3'
                ? ' — pas encore branchés dans Moodix : à ajouter au modèle dans Paramètres › Modèles (en attendant, le style passe par l’image de départ faite avec Krea 2)'
                : ' — pas utilisables avec les modèles de Moodix'
          }`,
          ...items.map(item => `- ${loraLine(item)} · ${item.file}`),
        );
      }
      return lines.join('\n');
    },
    { readOnlyHint: true },
  );

  tool(
    'moodix_projects',
    'Projets',
    'Les projets de Moodix (avec leurs conversations et leurs prises) : les lister, en créer un (create), le choisir comme projet actuel (use : les créations y vont sans le renommer à chaque fois), ou en renommer un (rename + name). Un projet créé devient le projet actuel.',
    {
      create: { type: 'string', description: 'Nom d’un projet à créer (ex. « LE BOUTON »).' },
      use: { type: 'string', description: 'Le projet (nom ou id) où iront les créations à partir de maintenant.' },
      rename: { type: 'string', description: 'Le projet (nom ou id) à renommer, avec name.' },
      name: { type: 'string', description: 'Son nouveau nom.' },
    },
    [],
    async ({ create, use, rename, name }) => {
      const kept = await loadState();
      if (create) {
        const made = (await moodix.api('projects/save', { body: { name: create } })).project;
        kept.project = made.id;
        await saveState();
        return `Projet créé : ${made.name} (${made.id}). C’est maintenant le projet actuel : crée sa première conversation avec moodix_conversations (create).`;
      }
      if (rename) {
        if (!name) throw new MoodixError('Donne le nouveau nom dans name.');
        const project = await projectOf(rename);
        if (project.id === 'inbox') throw new MoodixError('Le projet Conversations ne se renomme pas.');
        const made = (await moodix.api('projects/save', { body: { id: project.id, name } })).project;
        return `Projet renommé : « ${project.name} » → « ${made.name} ».`;
      }
      if (use) {
        const project = await projectOf(use);
        kept.project = project.id;
        await saveState();
        return `Projet actuel : « ${project.name} ». Les créations iront dans sa conversation actuelle${kept.current[project.id] ? '' : ' (« Claude (MCP) » tant qu’aucune n’est choisie)'}.`;
      }
      const [list, talks, current] = await Promise.all([projects(), conversations(), projectOf()]);
      return list
        .map(item => {
          const count = talks?.filter(talk => inProject(talk, item)).length ?? 0;
          return `- ${item.name} · ${count} conversation${count > 1 ? 's' : ''} · ${item.id}${item.id === current.id ? ' · ← projet actuel' : ''}`;
        })
        .join('\n');
    },
  );

  tool(
    'moodix_conversations',
    'Conversations d’un projet',
    'Les conversations (discussions) d’un projet de Moodix, comme dans sa barre « projet / conversation » : list (défaut) avec leurs prises ; create une nouvelle conversation (ex. « LE BOUTON — Épisode 2 »), qui devient l’actuelle ; use pour choisir celle où vont les créations ; rename ; move vers un autre projet. Chaque création de Claude s’écrit dans la conversation actuelle comme une création du Studio : une carte avec sa PRISE, que le chat de Moodix voit aussi.',
    {
      action: {
        type: 'string',
        enum: ['list', 'read', 'create', 'use', 'rename', 'move'],
        description: 'Défaut : list. read : lire ce qui s’est dit dans une conversation (consignes de l’utilisateur, modèles, tailles, prises) avant de continuer son travail.',
      },
      limit: { type: 'integer', minimum: 1, maximum: 400, description: 'read : nombre de derniers messages (défaut 60).' },
      project: common.project,
      conversation: { type: 'string', description: 'La conversation (titre ou id) pour use, rename, move.' },
      title: { type: 'string', maxLength: 120, description: 'Titre pour create ou rename.' },
      brief: { type: 'string', maxLength: 8000, description: 'create : le premier message de la conversation (le sujet, le pitch de l’épisode…).' },
      to_project: { type: 'string', description: 'move : le projet où la déplacer (ses prises y prennent les numéros suivants).' },
    },
    [],
    async ({ action = 'list', project: wanted, conversation, title, brief, to_project: target, limit = 60 }) => {
      const kept = await loadState();
      const project = await projectOf(wanted);
      const list = await conversations();
      if (list === null) throw new MoodixError('L’historique de Moodix est désactivé (Paramètres › Application) : pas de conversations enregistrées.');
      const named = () => {
        if (!conversation) throw new MoodixError('Nomme la conversation (titre ou id).');
        const found = findConversation(list, project, conversation);
        if (!found) throw new MoodixError(`Conversation introuvable dans « ${project.name} » : « ${conversation} ».`);
        return found;
      };
      if (action === 'read') {
        const found = conversation ? named() : list.find(item => item.id === (kept.current[project.id] ?? kept.conversations[project.id]));
        if (!found) throw new MoodixError('Nomme la conversation à lire (titre ou id).');
        const read = await moodix.api(`history/${found.id}`);
        const messages = read.messages ?? [];
        return [`Conversation « ${found.title} » (projet « ${project.name} ») · ${messages.length} messages${messages.length > limit ? `, les ${limit} derniers` : ''} :`, ...transcript(messages.slice(-limit))].join('\n');
      }
      if (action === 'create') {
        if (!title) throw new MoodixError('Donne un titre (ex. « LE BOUTON — Épisode 2 »).');
        const made = await newConversation(project, title, brief);
        kept.current[project.id] = made.id;
        kept.project = project.id;
        await saveState();
        return `Conversation créée dans « ${project.name} » : « ${made.title} » (${made.id}). C’est la conversation actuelle : les créations y arrivent.`;
      }
      if (action === 'use') {
        const found = named();
        kept.current[project.id] = found.id;
        kept.project = project.id;
        await saveState();
        return `Conversation actuelle : « ${found.title} » (projet « ${project.name} »).`;
      }
      if (action === 'rename') {
        const found = named();
        if (!title) throw new MoodixError('Donne le nouveau titre dans title.');
        await moodix.api('history/rename', { body: { id: found.id, title } });
        return `Conversation renommée : « ${found.title} » → « ${title} ».`;
      }
      if (action === 'move') {
        const found = named();
        const to = await projectOf(target);
        const moved = await moodix.api('projects/move', { body: { id: found.id, projectId: to.id } });
        if (kept.current[project.id] === found.id) {
          delete kept.current[project.id];
          kept.current[to.id] = found.id;
          await saveState();
        }
        return `« ${moved.conversation?.title ?? found.title} » est maintenant dans « ${to.name} » (ses prises y ont pris les numéros suivants).`;
      }
      const own = list.filter(item => inProject(item, project)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      if (!own.length) return `Aucune conversation dans « ${project.name} ». Crée-en une avec action: "create".`;
      const { runs } = await gallery(project);
      const current = kept.current[project.id] ?? kept.conversations[project.id];
      return [
        `Projet « ${project.name} » · ${own.length} conversation${own.length > 1 ? 's' : ''} :`,
        ...own.map(item => {
          const takes = runs
            .filter(run => run.conversationId === item.id)
            .flatMap(run => run.outputs.map(output => output.take))
            .filter(Number.isInteger)
            .sort((a, b) => a - b);
          const span = takes.length ? ` · ${takes.length} prise${takes.length > 1 ? 's' : ''} (${takes.length > 1 ? `PRISE ${takes[0]} à ${takes.at(-1)}` : `PRISE ${takes[0]}`})` : ' · aucune prise';
          const when = item.updatedAt ? new Date(item.updatedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '';
          return `- « ${item.title} »${span} · ${when} · ${item.id}${item.id === current ? ' · ← actuelle' : ''}`;
        }),
      ].join('\n');
    },
  );

  tool(
    'moodix_note',
    'Écrire dans une conversation',
    'Écrit un message dans une conversation de Moodix, comme un message de son chat : ton plan d’épisode, la bible des personnages, un résumé de ce qui a été fait, ou (role: user) la demande de l’utilisateur telle qu’il l’a dite. Le chat de Moodix le lit aussi si l’utilisateur continue la conversation là-bas.',
    {
      text: { type: 'string', minLength: 1, maxLength: 100000 },
      role: { type: 'string', enum: ['assistant', 'user'], description: 'assistant (toi, défaut) ou user (les mots de l’utilisateur).' },
      project: common.project,
      conversation: common.conversation,
    },
    ['text'],
    async ({ text, role = 'assistant', project: wanted, conversation }) => {
      const project = await projectOf(wanted);
      const conversationId = await conversationOf(project, conversation);
      const written = await writeNote(conversationId, text, role);
      if (!written) throw new MoodixError('Message non écrit : l’historique de Moodix est désactivé ou la conversation est introuvable.');
      const title = (await conversations())?.find(item => item.id === conversationId)?.title ?? conversationId;
      return `Écrit dans « ${title} » (projet « ${project.name} »).`;
    },
  );

  tool(
    'moodix_library',
    'Prises d’un projet',
    'Les créations (prises) d’un projet, les plus récentes d’abord : numéro de PRISE, type, modèle, taille, durée, prompt, chemin du fichier. Avec conversation : seulement celles d’une conversation. Avec take : le détail complet d’une prise (prompt entier, entrées, LoRA, seed).',
    {
      project: common.project,
      conversation: { type: 'string', description: 'Seulement les prises de cette conversation (titre ou id).' },
      media: { type: 'string', enum: ['image', 'video', 'audio'] },
      limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Nombre de prises (défaut 15).' },
      take: { type: 'integer', minimum: 1, description: 'Le numéro d’une prise pour son détail.' },
    },
    [],
    async ({ project: wanted, conversation, media, limit = 15, take }) => {
      const project = await projectOf(wanted);
      const conversationId = (await loadState()).conversations[project.id];
      if (take) {
        const { run } = await takeOf(project, take, conversationId);
        return describeRun(run, { full: true }).join('\n');
      }
      let only = null;
      if (conversation) {
        only = findConversation((await conversations()) ?? [], project, conversation);
        if (!only) throw new MoodixError(`Conversation introuvable dans « ${project.name} » : « ${conversation} ».`);
      }
      const { runs, nextTake } = await gallery(project, conversationId);
      const shown = runs
        .filter(run => !media || (run.mediaType || 'image') === media)
        .filter(run => !only || run.conversationId === only.id)
        .slice(0, limit);
      const place = only ? `conversation « ${only.title} » du projet « ${project.name} »` : `« ${project.name} »`;
      if (!shown.length) return `Aucune prise${media ? ` (${media})` : ''} dans ${place}.`;
      return [
        `${only ? `Conversation « ${only.title} » (projet « ${project.name} »)` : `Projet « ${project.name} »`} · ${runs.length} créations dans le projet · prochaine prise : ${nextTake}`,
        ...shown.flatMap(run => describeRun(run)),
      ].join('\n');
    },
    { readOnlyHint: true },
  );

  tool(
    'moodix_references',
    'Références (#ref)',
    'Liste les références d’un projet (#ref1, #ref2… : images et vidéos données à Moodix), ou importe des fichiers de ce PC comme références (import). Une référence sert ensuite de source : « #ref3 ».',
    {
      project: common.project,
      import: { type: 'array', items: { type: 'string' }, description: 'Chemins complets de fichiers (PNG, JPEG, WebP, MP4, WebM, MOV) à importer.' },
    },
    [],
    async ({ project: wanted, import: paths }, context) => {
      const project = await projectOf(wanted);
      if (paths?.length) {
        const lines = [];
        for (const path of paths) {
          const full = resolve(path);
          if (!existsSync(full)) throw new MoodixError(`Fichier introuvable : ${full}`);
          const added = await importFile(full, project, context);
          lines.push(`${added.label} · ${added.mime} · ${added.name}${added.existing ? ' (déjà dans le projet)' : ''}`);
        }
        return `Importé dans « ${project.name} » :\n` + lines.join('\n');
      }
      const list = await references(project);
      if (!list.length) return `Aucune référence dans « ${project.name} ».`;
      return list
        .sort((a, b) => a.reference - b.reference)
        .map(item => `${item.label} · ${item.mime.split('/')[0]} · ${item.name}${item.width ? ` · ${item.width}×${item.height}` : ''}${item.enabled === false ? ' · désactivée' : ''}${item.ready === false ? ' · pas prête (à réimporter)' : ''}`)
        .join('\n');
    },
  );

  tool(
    'moodix_create_image',
    'Créer ou retoucher une image',
    'Crée une image (Krea 2 par défaut : photo, illustration, 3D), une affiche avec du texte écrit dedans (MOSS Image), ou retouche une image avec des mots (Qwen-Image-Edit : source obligatoire, jusqu’à 2 références en plus). ' +
      'ANGLE (angle) : l’angle de la prise de vue, comme la boule du Studio — côté (face, 3/4, profil, dos), hauteur (contre-plongée, à hauteur, plongée), distance (gros plan, plan moyen, plan large). Krea 2 / MOSS : l’angle de l’image créée. Qwen-Image-Edit avec source : la MÊME image montrée sous un autre angle (« changer la caméra » d’une image). ' +
      'QWEN-IMAGE-EDIT INTERDIT sauf si l’utilisateur le demande lui-même : refusé tant que qwen_demande ne recopie pas ses mots. Pour retoucher une image (blessure, vêtement, geste, sol, yeux…) : moodix_reprendre (Krea, même prompt + même seed, une phrase changée, 1 à 2 essais). Le prompt en anglais, 3 à 6 phrases concrètes : sujet et son allure, lieu, cadrage, lumière, type d’image. Rend la prise et un aperçu que tu peux regarder.',
    {
      prompt: { type: 'string', minLength: 1, maxLength: 8000 },
      model: { type: 'string', description: 'krea2 (défaut), moss — qwen_image_edit seulement avec qwen_demande.' },
      qwen_demande: {
        type: 'string',
        description: 'Seulement si l’utilisateur a demandé LUI-MÊME Qwen-Image-Edit dans son message : recopie ses mots exacts. Sans ça, Qwen est refusé.',
      },
      piege_assume: {
        type: 'string',
        description: 'Krea 2 refuse les plans qu’il rate toujours (membre en moins, plan large + yeux). Seulement si l’utilisateur veut quand même ce plan : recopie ses mots.',
      },
      source: { type: 'string', description: 'Image à modifier. ' + SOURCE },
      references: { type: 'array', items: { type: 'string' }, description: 'Images dont reprendre le sujet ou le style (Qwen-Image-Edit). ' + SOURCE },
      format: { type: 'string', description: '16:9, 9:16, 1:1, 4:3, 3:4, 3:2, 2:3 (ou portrait, paysage, carré). Ignoré si width/height.' },
      width: { type: 'integer', minimum: 64, maximum: 4096 },
      height: { type: 'integer', minimum: 64, maximum: 4096 },
      angle: {
        type: 'object',
        description: 'Angle de la caméra (Krea 2, MOSS Image ; Qwen-Image-Edit : remontrer la source sous cet angle). Ce qui n’est pas donné reste de face, à hauteur, en plan moyen.',
        properties: {
          view: { type: 'string', enum: ANGLE_VIEWS, description: 'Côté : front (face), front_right / front_left (3/4), right / left (profil), back_right / back_left (3/4 dos), back (dos).' },
          height: { type: 'string', enum: ANGLE_HEIGHTS, description: 'low (contre-plongée), level (à hauteur), elevated (plongée), high (plongée forte).' },
          shot: { type: 'string', enum: ANGLE_SHOTS, description: 'close (gros plan), medium (plan moyen), wide (plan large).' },
        },
      },
      cast: CAST,
      seed: common.seed,
      loras: common.loras,
      add_trigger: { type: 'boolean', description: 'Ajouter le mot déclencheur des LoRA au prompt s’il y manque (défaut true).' },
      settings: common.settings,
      look: { type: 'boolean', description: 'Joindre un aperçu de l’image (défaut true).' },
      project: common.project,
      conversation: common.conversation,
      message: common.message,
      wait: common.wait,
      wait_minutes: common.wait_minutes,
      dry_run: common.dry_run,
    },
    ['prompt'],
    async (args, context) => {
      const project = await projectOf(args.project);
      const conversationId = await conversationOf(project, args.conversation);
      // (1.9.0) An angle needs its model known (its kind, `angle` or `turn`): Krea 2 when none is named, Qwen-Image-Edit
      // for a source to show again from another angle.
      const wanted = args.model ?? (args.angle ? (args.source && !args.loras?.length ? 'qwen_image_edit' : 'krea2') : undefined);
      let workflow = await pickWorkflow('create_image', wanted, { need: item => (args.loras?.length ? item.styled : true) });
      if (workflow?.family === 'qwen_image_edit' && !/qwen|gwen|edit/i.test(args.qwen_demande ?? ''))
        throw new MoodixError(QWEN_REFUS);
      // (1.10.0) Les plans que Krea rate à chaque fois : arrêtés avant de prendre la carte.
      if (/krea/i.test(`${workflow?.family ?? 'krea2'} ${workflow?.name ?? ''}`) && !args.piege_assume?.trim()) {
        const traps = kreaTraps(args.prompt);
        if (traps.length) throw new MoodixError(trapsText(traps));
      }
      if (args.loras?.length && workflow && !workflow.styled)
        throw new MoodixError(`${workflow.name} ne prend pas de LoRA de style dans Moodix : Krea 2 en prend.`);
      const { styles, triggers } = await lorasFor(args.loras, workflow?.family ?? 'krea2');
      const casted = await withCast(project, args.prompt, args.cast, { refs: workflow?.family === 'qwen_image_edit' ? 2 : 0 });
      const call = { prompt: args.add_trigger === false ? casted.prompt : withTriggers(casted.prompt, triggers) },
        edits = {};
      // A LoRA chosen: its model named, so that Moodix makes it with the model the LoRA is for.
      if (styles && workflow && !args.model) call.workflow = workflow.id;
      if ((args.model || args.angle) && workflow) call.workflow = workflow.id;
      if (args.angle) {
        if (!workflow?.camera || !['angle', 'turn'].includes(workflow.camera))
          throw new MoodixError(`${workflow?.name ?? 'Ce modèle'} ne prend pas d’angle de caméra : Krea 2, MOSS Image et Qwen-Image-Edit en prennent.`);
        if (workflow.camera === 'turn' && !args.source)
          throw new MoodixError(`${workflow.name} remontre une image sous un autre angle : donne-lui source (l’image à tourner).`);
        try {
          call.camera = angleCamera(workflow.camera, args.angle);
        } catch (error) {
          throw new MoodixError(error.message);
        }
      }
      if (args.source) call.source = (await sourceOf(args.source, project, conversationId, context)).source;
      const refs = args.references?.length ? args.references : casted.references;
      if (refs.length) call.reference = (await sourcesOf(refs, project, conversationId, context)).map(item => item.source);
      let { width, height } = args;
      if ((!width || !height) && args.format) {
        const size = usualSize(formatId(args.format), 1024 * 1024);
        ({ width, height } = size);
      }
      if (width && height) {
        if (!workflow || workflow.direct) Object.assign(call, { width, height });
        else Object.assign(edits, { width, height });
      }
      if (args.seed !== undefined) call.seed = args.seed;
      splitSettings(workflow, args.settings, call, edits);
      return create('create_image', { ...waitOptions(args), project, conversationId, args: call, edits, styles, look: args.look ?? true }, context);
    },
  );

  tool(
    'moodix_create_video',
    'Créer une vidéo',
    'Crée un plan vidéo avec Moodix. Modèles : pi_h3 (le plus rapide, 5–14 s avec le son, image de début et/ou de fin), ltx25 (avec le son, début/fin, 2 références de sujet, LoRA, 1–10 s), minimax_h3 (5–14 s avec le son, garde les sujets de 1 à 3 images de référence, pas d’image de début/fin), wan22 (anime une image, sans son). ' +
      'Prompt en anglais, un paragraphe de 5 à 8 phrases au présent dans l’ordre de l’action : ce qu’on voit (personnages avec leur allure exacte, lieu, lumière), l’action temps par temps, le mouvement de caméra, le rendu, et le son (ambiance, bruits, paroles entre guillemets dans leur langue). ' +
      'Pour enchaîner des plans : start_image = « PRISE n@last ». Une vidéo prend plusieurs minutes de carte graphique : propose le plan à l’utilisateur avant d’en lancer plusieurs.',
    {
      prompt: { type: 'string', minLength: 1, maxLength: 8000, description: 'Le prompt (ou minimax pour MiniMax H3 / pi H3, au format officiel).' },
      model: { type: 'string', description: 'pi_h3, ltx25, minimax_h3, wan22 — ou leur nom. Sans : Moodix choisit selon les entrées.' },
      version: VERSION,
      minimax: {
        type: 'object',
        description:
          'MiniMax H3 et pi H3 (le même modèle) : le prompt écrit au FORMAT OFFICIEL de MiniMax à partir de ces champs, à la place de prompt — beaucoup plus fidèle (testé : objets qui gardent leur état, rien de dédoublé). ' +
          'Mode références (minimax_h3) : subjects = chaque image et ce qu’elle est, dans l’ordre (ex. le décor, puis chaque personnage), ses images vont dans references. ' +
          'Mode image de début (pi_h3 avec start_image) : la ligne d’alignement officielle est mise toute seule. Tout en anglais.',
        properties: {
          subjects: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                image: { type: 'string', description: 'Son image. ' + SOURCE },
                is: { type: 'string', description: 'Ce qu’elle est, ex. « Pico, the tiny round baby hedgehog » ou « the sunny vegetable garden with one red chili on its plant ».' },
                keep: { type: 'string', description: 'Ce qui doit être gardé tel quel (traits, couleurs, objets).' },
              },
              required: ['image', 'is'],
            },
          },
          summary: { type: 'string', description: 'Une phrase : ce que montre la vidéo, avec <Subject N>.' },
          style: { type: 'string', description: 'Une phrase de rendu (ex. « The target video uses a stylized 3D CG animated feature film style with warm light. »).' },
          shots: {
            type: 'array',
            items: { type: 'object', properties: { at: { type: 'number', description: 'Début en secondes (à partir du 2e plan).' }, text: { type: 'string' } }, required: ['text'] },
            description: 'Les plans : le 1er commence par le rendu (« 3D CG. A static medium shot… »), action temps par temps, caméra (« pushes in with small amplitude at slow speed »), nombre et état des objets (« exactly one chili, it keeps its bite mark »).',
          },
          keep: { type: 'string', description: 'Ce qui ne doit pas changer, ajouté à la fin (« No captions, no extra characters, no second chili. »).' },
          soundscape: { type: 'string', description: 'Les sons du lieu et des actions, 1 à 4 phrases ; paroles : « (S1) <d>[English] … </d> » dans les plans.' },
          music: { type: 'string', description: 'Musique hors champ (instruments, tempo), ou rien.' },
        },
        required: ['shots'],
      },
      start_image: { type: 'string', description: 'Image de début (premier plan exact). ' + SOURCE },
      end_image: { type: 'string', description: 'Image de fin exacte, seulement si demandée telle quelle. ' + SOURCE },
      references: { type: 'array', items: { type: 'string' }, description: 'Images de personnages, objets ou lieux à garder tels quels (pas des images du plan). ' + SOURCE },
      cast: CAST,
      duration: {
        type: 'number',
        minimum: 0.3,
        maximum: 20,
        description: `Durée en secondes (arrondie à la plus proche que le modèle permet). Sans : la durée longue de l’utilisateur (moodix_defaults, ${LONG_SECONDS} s au départ) : des plans longs, moins de raccords.`,
      },
      format: { type: 'string', description: '9:16 (TikTok), 16:9, 1:1… Sans : celui de l’image de début, sinon celui du modèle.' },
      quality: { type: 'string', enum: ['draft', 'final'], description: 'draft = petite taille rapide pour tester, final = pleine taille (défaut final).' },
      width: { type: 'integer', minimum: 64, maximum: 4096, description: 'Taille exacte (multiple de 32), au lieu du format.' },
      height: { type: 'integer', minimum: 64, maximum: 4096 },
      camera: {
        type: 'string',
        enum: CAMERA_MOVES,
        description:
          'Mouvement de caméra, ajouté au prompt par Moodix. Fiables : static, dolly_in/out (travelling avant/arrière), truck_left/right (latéral), pan_left/right, tilt_up/down, zoom_in/out, handheld, follow. orbit_* et crane_* ne sont pas fiables par le prompt (refusés) : pour un autre angle, moodix_refilm.',
      },
      camera_speed: { type: 'string', enum: ['slow', 'normal', 'fast'] },
      sound: { type: 'boolean', description: 'Générer le son (défaut : celui du modèle, oui pour LTX/pi H3/MiniMax).' },
      intention: { type: 'string', description: 'Une phrase en français : ce que sera ce plan (montré dans Moodix).' },
      seed: common.seed,
      loras: common.loras,
      settings: common.settings,
      look: { type: 'boolean', description: 'Joindre une planche d’images de la vidéo pour la vérifier (défaut false).' },
      project: common.project,
      conversation: common.conversation,
      message: common.message,
      wait: common.wait,
      wait_minutes: common.wait_minutes,
      dry_run: common.dry_run,
    },
    [],
    (args, context) =>
      withVersion('create_video', args.model, args.version, () => createVideo({ ...args, model: args.model ?? (args.version ? 'minimax_h3' : undefined) }, context), {
        waits: args.wait !== false,
      }),
  );
  async function createVideo(args, context) {
    if (args.minimax) {
      const subjects = args.minimax.subjects ?? [];
      try {
        args = {
          ...args,
          prompt: minimaxPrompt({ ...args.minimax, start: Boolean(args.start_image) }),
          ...(subjects.length && !args.references?.length && !args.start_image ? { references: subjects.map(item => item.image) } : {}),
        };
      } catch (error) {
        throw new MoodixError(error.message);
      }
    }
    if (!String(args.prompt ?? '').trim()) throw new MoodixError('Il faut prompt, ou minimax (le format officiel de MiniMax H3).');
    {
      const project = await projectOf(args.project);
      const workflow = await pickWorkflow('create_video', args.model, { need: item => (args.loras?.length ? item.styled : false) });
      // What is refused is refused before its conversation is made (a camera the Studio greys made one, empty).
      if (args.camera && !workflow?.camera?.moves && UNRELIABLE_MOVES[args.camera])
        throw new MoodixError(
          `Caméra « ${args.camera} » : pas fiable par les mots seuls (${UNRELIABLE_MOVES[args.camera]}) ; le Studio de Moodix la grise. ` +
            (args.camera.startsWith('orbit')
              ? 'Pour vraiment tourner autour de la scène : fais le plan, puis moodix_refilm (camera_start → camera, azimuth en degrés).'
              : 'Prends tilt_up / tilt_down, ou décris le mouvement dans le prompt.'),
        );
      let styles;
      if (args.loras?.length) {
        if (!workflow?.styled)
          throw new MoodixError(
            `${workflow?.name ?? 'Ce modèle'} ne prend pas de LoRA de style dans Moodix. Pour un style sur une vidéo pi H3 ou MiniMax H3 : ` +
              'fais l’image de départ avec Krea 2 et le LoRA (moodix_create_image), puis la vidéo depuis cette image (start_image) : le style suit. ' +
              'Tes LoRA H3 ne sont utilisables qu’une fois ajoutés au modèle dans Moodix › Paramètres › Modèles.',
          );
        ({ styles } = await lorasFor(args.loras, workflow.family));
      }
      // A plan that starts on the last frame of another goes on with its action (continuity.mjs).
      const casted = await withCast(project, args.prompt, args.cast, {
        link: goesOn(args.start_image) ? 'continue' : '',
        refs: ['ltx25', 'minimax_h3'].includes(workflow?.family) ? (workflow.family === 'ltx25' ? 2 : 3) : 0,
      });
      const call = {
          prompt: casted.prompt,
          intention: args.intention || 'Plan demandé par Claude via le MCP.',
          duration: args.duration ?? (await videoSeconds()),
        },
        edits = {};
      if (workflow && (args.model || styles)) call.workflow = workflow.id;
      const conversationId = await conversationOf(project, args.conversation);
      if (args.start_image) call.start_image = (await sourceOf(args.start_image, project, conversationId, context)).source;
      if (args.end_image) call.end_image = (await sourceOf(args.end_image, project, conversationId, context)).source;
      const refs = args.references?.length ? args.references : casted.references;
      if (refs.length) call.reference = (await sourcesOf(refs, project, conversationId, context)).map(item => item.source);
      if (args.format) call.format = formatId(args.format);
      call.stage = args.quality ?? 'final';
      if (args.width && args.height) Object.assign(edits, { width: args.width, height: args.height });
      if (args.camera) {
        if (workflow?.camera?.moves) {
          if (!workflow.camera.moves.includes(args.camera)) throw new MoodixError(`Caméra : ${workflow.name} ne fait pas « ${args.camera} ». Ses mouvements : ${workflow.camera.moves.join(', ')}.`);
          edits.camera = args.camera;
          if (args.camera_speed) edits.camera_speed = args.camera_speed;
        } else {
          // (A move the Studio greys was refused above, before its conversation was made.)
          call.camera = args.camera;
          if (args.camera_speed && !['static', 'handheld', 'follow'].includes(args.camera)) call.camera_speed = args.camera_speed;
        }
      }
      if (args.sound !== undefined) edits.audio = args.sound;
      if (args.seed !== undefined) call.seed = args.seed;
      splitSettings(workflow, args.settings, call, edits);
      return create('create_video', { ...waitOptions(args), project, conversationId, args: call, edits, styles, look: args.look ?? false }, context);
    }
  }

  tool(
    'moodix_extend_video',
    'Prolonger une vidéo',
    'Continue une vidéo existante avec un nouveau plan qui suit ses dernières images (LTX 2.5 ou MiniMax H3 ; par défaut le modèle qui a fait la vidéo). Prompt en anglais, 3 à 6 phrases : qui est à l’écran, la nouvelle action, la caméra, le son.',
    {
      source: { type: 'string', description: 'La vidéo à prolonger. ' + SOURCE },
      prompt: { type: 'string', minLength: 1, maxLength: 8000 },
      duration: { type: 'number', minimum: 0.3, maximum: 20, description: 'Secondes de suite à ajouter.' },
      model: { type: 'string', description: 'ltx25 ou minimax_h3.' },
      version: VERSION,
      references: { type: 'array', items: { type: 'string' }, description: 'Personnages ou objets qui entrent dans le plan. ' + SOURCE },
      end_image: { type: 'string', description: 'Image de fin exacte (LTX 2.5). ' + SOURCE },
      intention: { type: 'string' },
      seed: common.seed,
      settings: common.settings,
      look: { type: 'boolean' },
      project: common.project,
      conversation: common.conversation,
      message: common.message,
      wait: common.wait,
      wait_minutes: common.wait_minutes,
      dry_run: common.dry_run,
    },
    ['source', 'prompt'],
    (args, context) => withVersion('extend_video', args.model, args.version, () => extendVideo(args, context), { waits: args.wait !== false }),
  );
  async function extendVideo(args, context) {
    {
      const project = await projectOf(args.project);
      const conversationId = await conversationOf(project, args.conversation);
      const workflow = await pickWorkflow('extend_video', args.model);
      const call = {
          prompt: args.prompt,
          intention: args.intention || 'Suite demandée par Claude via le MCP.',
          duration: args.duration ?? null,
          source: (await sourceOf(args.source, project, conversationId, context)).source,
        },
        edits = {};
      if (workflow) call.workflow = workflow.id;
      if (args.references?.length) call.reference = (await sourcesOf(args.references, project, conversationId, context)).map(item => item.source);
      if (args.end_image) call.end_image = (await sourceOf(args.end_image, project, conversationId, context)).source;
      if (args.seed !== undefined) call.seed = args.seed;
      splitSettings(workflow, args.settings, call, edits);
      return create('extend_video', { ...waitOptions(args), project, conversationId, args: call, edits, look: args.look ?? false }, context);
    }
  }

  tool(
    'moodix_create_audio',
    'Créer une musique ou un bruitage',
    'Musique (ACE-Step 1.5 XL : chanson avec paroles ou instrumental, 10 s à 10 min) ou bruitage (MOSS-SoundEffect v2 : 1 à 30 s). Prompt en anglais : pour la musique, des tags séparés par des virgules puis une phrase (genre, ambiance, BPM, instruments, voix ou « instrumental ») ; pour un bruitage, ce qui fait le son, la matière, l’action, le lieu. Les paroles vont dans lyrics, jamais dans le prompt.',
    {
      kind: { type: 'string', enum: ['music', 'sfx'], description: 'music (musique) ou sfx (bruitage).' },
      prompt: { type: 'string', minLength: 1, maxLength: 8000 },
      lyrics: { type: 'string', maxLength: 8000, description: 'Paroles complètes (musique), avec [verse], [chorus]… Vide = instrumental.' },
      seconds: { type: 'number', minimum: 1, maximum: 600, description: 'Durée (musique 10–600 s, bruitage 1–30 s).' },
      language: { type: 'string', description: 'Langue des paroles : en, fr, es, de, it, pt, ja, ko, zh…' },
      seed: common.seed,
      project: common.project,
      conversation: common.conversation,
      message: common.message,
      wait: common.wait,
      wait_minutes: common.wait_minutes,
      dry_run: common.dry_run,
    },
    ['kind', 'prompt'],
    async (args, context) => {
      const workflow = await pickWorkflow('create_audio', args.kind === 'music' ? 'acestep15' : 'moss_sfx');
      const call = { prompt: args.prompt, workflow: workflow.id };
      if (args.lyrics !== undefined) call.lyrics = args.lyrics;
      if (args.seconds !== undefined) call.seconds = args.seconds;
      if (args.language) call.language = args.language;
      if (args.seed !== undefined) call.seed = args.seed;
      return create('create_audio', { ...waitOptions(args), args: call, look: false }, context);
    },
  );

  tool(
    'moodix_upscale',
    'Agrandir et affiner',
    'Agrandit une image ou une vidéo. Images : SeedVR2 (défaut, restaure aussi ; scale 1–4) ou Real-ESRGAN ×4 (rapide). Vidéos : Real-ESRGAN ×2 (garde le son).',
    {
      source: { type: 'string', description: SOURCE },
      model: { type: 'string', description: 'seedvr2, realesrgan_image, realesrgan_video.' },
      scale: { type: 'number', minimum: 1, maximum: 4, description: 'SeedVR2 : facteur (défaut 2).' },
      max_side: { type: 'integer', minimum: 0, maximum: 16384, description: 'Côté le plus long maximal (0 = sans limite).' },
      project: common.project,
      conversation: common.conversation,
      message: common.message,
      wait: common.wait,
      wait_minutes: common.wait_minutes,
      dry_run: common.dry_run,
      look: { type: 'boolean' },
    },
    ['source'],
    async (args, context) => {
      const project = await projectOf(args.project);
      const conversationId = await conversationOf(project, args.conversation);
      const source = await sourceOf(args.source, project, conversationId, context);
      const workflow = await pickWorkflow('upscale', args.model ?? (source.media === 'video' ? 'realesrgan_video' : 'seedvr2'));
      const call = { source: source.source, workflow: workflow.id, intention: 'Agrandissement demandé par Claude via le MCP.' };
      if (args.scale !== undefined) call.scale = args.scale;
      if (args.max_side !== undefined) call.max_side = args.max_side;
      return create('upscale', { ...waitOptions(args), project, conversationId, args: call, look: args.look }, context);
    },
  );

  tool(
    'moodix_interpolate',
    'Interpoler une vidéo',
    'Ajoute des images intermédiaires à une vidéo avec RIFE 4.26 : mouvement plus fluide (smooth) ou ralenti (slow_motion).',
    {
      source: { type: 'string', description: 'La vidéo. ' + SOURCE },
      multiplier: { type: 'integer', enum: [2, 4], description: 'Images ×2 ou ×4 (défaut 2).' },
      mode: { type: 'string', enum: ['smooth', 'slow_motion'] },
      project: common.project,
      conversation: common.conversation,
      message: common.message,
      wait: common.wait,
      wait_minutes: common.wait_minutes,
      dry_run: common.dry_run,
    },
    ['source'],
    async (args, context) => {
      const project = await projectOf(args.project);
      const conversationId = await conversationOf(project, args.conversation);
      const call = {
        source: (await sourceOf(args.source, project, conversationId, context)).source,
        intention: 'Interpolation demandée par Claude via le MCP.',
      };
      if (args.multiplier) call.multiplier = args.multiplier;
      if (args.mode) call.mode = args.mode;
      return create('interpolate', { ...waitOptions(args), project, conversationId, args: call, look: false }, context);
    },
  );

  const POSE = {
    type: 'object',
    properties: {
      azimuth: { type: 'number', description: 'Degrés vers la droite de la caméra d’origine (négatif : gauche).' },
      elevation: { type: 'number', description: 'Degrés au-dessus (négatif : en dessous).' },
      distance: { type: 'number', description: '1 = même distance, <1 plus près, >1 plus loin.' },
    },
    required: ['azimuth', 'elevation', 'distance'],
  };
  tool(
    'moodix_refilm',
    'Changer la caméra',
    'Refilme une vidéo depuis une autre caméra (LTX 2.5 + MoGe-2) : même scène, mêmes gestes, même son. camera = la caméra tenue, ou celle de la fin si elle bouge (avec camera_start).',
    {
      source: { type: 'string', description: 'La vidéo. ' + SOURCE },
      camera: POSE,
      camera_start: { ...POSE, description: 'Caméra du début, seulement si elle bouge pendant le plan.' },
      pivot: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, description: 'Point autour duquel tourner (0–1 sur la première image).' },
      width: { type: 'integer' },
      height: { type: 'integer' },
      project: common.project,
      conversation: common.conversation,
      message: common.message,
      wait: common.wait,
      wait_minutes: common.wait_minutes,
      dry_run: common.dry_run,
      look: { type: 'boolean' },
    },
    ['source', 'camera'],
    async (args, context) => {
      const project = await projectOf(args.project);
      const conversationId = await conversationOf(project, args.conversation);
      const call = {
        source: (await sourceOf(args.source, project, conversationId, context)).source,
        camera: args.camera,
        intention: 'Caméra changée, demandée par Claude via le MCP.',
      };
      if (args.camera_start) call.camera_start = args.camera_start;
      if (args.pivot) call.pivot = args.pivot;
      if (args.width && args.height) call.size = { width: args.width, height: args.height };
      return create('refilm_video', { ...waitOptions(args), project, conversationId, args: call, look: args.look }, context);
    },
  );

  tool(
    'moodix_create_object',
    'Objet 3D',
    'Fait un objet en 3D à faire tourner (« Objet 3D » du Studio), d’après une image de l’objet ou jusqu’à quatre vues du MÊME objet (face, côté, dos), détourées automatiquement. Pas de prompt : ce sont les images qui disent l’objet. ' +
      'TRELLIS.2 (défaut) : plus fidèle, avec sa texture ; quality 512 (défaut) ou 1024 pour plus de détails. TRELLIS : la première version. ' +
      'Pour un bon objet : une image nette de l’objet seul, entier, sur un fond simple (une image Krea 2 faite exprès : « on a plain grey background, full object visible, studio light »). ' +
      'Prend plusieurs minutes de carte graphique : demande d’abord à l’utilisateur. Le résultat se fait tourner dans Moodix (Archives, Studio › Objet 3D).',
    {
      sources: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        maxItems: 4,
        description: 'L’image de l’objet, puis d’autres vues du même objet (côté, dos). ' + SOURCE,
      },
      model: { type: 'string', description: 'trellis2 (défaut, TRELLIS.2) ou trellis (TRELLIS).' },
      quality: { type: 'integer', enum: [512, 1024], description: 'TRELLIS.2 : 512 (défaut) ou 1024 (plus de détails, plus long).' },
      detail: { type: 'string', enum: ['light', 'normal', 'fine', 'max'], description: 'Finesse du maillage (défaut normal).' },
      texture: { type: 'integer', enum: [0, 2048, 4096], description: 'Taille de la texture (0 = sans texture ; défaut 2048).' },
      settings: common.settings,
      project: common.project,
      conversation: common.conversation,
      message: common.message,
      wait: common.wait,
      wait_minutes: common.wait_minutes,
      dry_run: common.dry_run,
    },
    ['sources'],
    async (args, context) => {
      const project = await projectOf(args.project);
      const conversationId = await conversationOf(project, args.conversation);
      const workflow = await pickWorkflow('create_object', args.model ?? 'trellis2');
      const call = {
          source: (await sourcesOf(args.sources, project, conversationId, context)).map(item => item.source),
          workflow: workflow.id,
          intention: 'Objet 3D demandé par Claude via le MCP.',
        },
        edits = {};
      const settings = { ...(args.settings ?? {}) };
      for (const key of ['quality', 'detail', 'texture']) if (args[key] !== undefined) settings[key] = args[key];
      if (settings.quality !== undefined && workflow.family !== 'trellis2')
        throw new MoodixError(`${workflow.name} n’a pas de réglage quality : TRELLIS.2 en a un (512 ou 1024).`);
      splitSettings(workflow, settings, call, edits);
      return create('create_object', { ...waitOptions(args), project, conversationId, args: call, edits, look: false }, context);
    },
  );

  tool(
    'moodix_replace_character',
    'Remplacer un personnage',
    'Remplace une personne d’une vidéo par le personnage d’une image (Wan 2.1 SCAIL-2) : garde le mouvement, le cadrage, le décor et le son ; la vidéo dure autant que la source (10 s au plus). Sans image du personnage, décris-le dans character. ' +
      'subject = qui remplacer dans la vidéo, reference_subject = qui est le personnage de l’image (Moodix 0.7.5, « Qui remplacer » / « Qui dessiner » du Studio).',
    {
      source: { type: 'string', description: 'La vidéo. ' + SOURCE },
      reference: { type: 'string', description: 'Image du personnage. ' + SOURCE },
      character: { type: 'string', description: 'Sans image : qui dessiner, en anglais (genre, âge, cheveux, vêtements et couleurs).' },
      subject: {
        type: 'string',
        maxLength: 200,
        description:
          'Qui remplacer dans la vidéo : 1 à 3 mots anglais qu’un détecteur trouve sur chaque image (« girl », « man in red jacket »). Après une virgule, un objet dans ses mains à garder tel quel. Défaut : person.',
      },
      reference_subject: {
        type: 'string',
        maxLength: 200,
        description: 'Qui est le personnage de l’image de référence, en 1 ou 2 mots anglais (« woman », « robot », « cartoon cat »). Défaut : person.',
      },
      prompt: { type: 'string', description: 'Une ou deux phrases en anglais : qui remplace qui.' },
      project: common.project,
      conversation: common.conversation,
      message: common.message,
      wait: common.wait,
      wait_minutes: common.wait_minutes,
      dry_run: common.dry_run,
      look: { type: 'boolean' },
    },
    ['source', 'prompt'],
    async (args, context) => {
      const project = await projectOf(args.project);
      const conversationId = await conversationOf(project, args.conversation);
      const call = {
        prompt: args.prompt,
        intention: 'Personnage remplacé, demandé par Claude via le MCP.',
        source: (await sourceOf(args.source, project, conversationId, context)).source,
      };
      if (args.reference) call.reference = (await sourceOf(args.reference, project, conversationId, context)).source;
      if (args.character) call.character = args.character;
      if (args.subject?.trim()) call.subject = args.subject.trim();
      if (args.reference_subject?.trim()) call.reference_subject = args.reference_subject.trim();
      return create('replace_character', { ...waitOptions(args), project, conversationId, args: call, look: args.look }, context);
    },
  );

  tool(
    'moodix_job',
    'Génération en cours',
    'L’état de la génération en cours dans Moodix (lancée ici, dans le Studio ou dans le chat). wait: true pour attendre sa fin et obtenir le résultat.',
    { wait: { type: 'boolean' }, wait_minutes: common.wait_minutes, look: { type: 'boolean' } },
    [],
    async ({ wait = false, wait_minutes: minutes = 20, look }, context) => {
      const job = await moodix.api('tools/job');
      if (!job) return 'Aucune génération depuis le lancement de Moodix.';
      if (ENDED.has(job.state)) {
        if (job.state === 'done' && job.record) {
          // Nothing runs: the LAST one that ended (often an old one), said so, not taken for a new result.
          const result = await resultOf(job.record, { elapsed: job.elapsed?.ms, look });
          result.content[0].text = `Rien en cours. Dernière génération TERMINÉE (peut-être ancienne) :\n${result.content[0].text}`;
          return result;
        }
        await settle(job);
        return `Dernière génération : ${job.state === 'cancelled' ? 'arrêtée' : job.state}${job.error ? ` — ${String(job.error).replace(/[.\s]+$/, '')}` : ''}.`;
      }
      if (!wait)
        return `En cours : ${job.workflowName || job.media} — ${job.progress}${Number.isFinite(job.fraction) ? ` (${Math.round(job.fraction * 100)} %)` : ''}${job.elapsed ? `, depuis ${seconds(job.elapsed.ms)}` : ''}${String(job.owner || '').startsWith('moodix-mcp') ? ' · lancée par Claude (MCP)' : job.studio ? ' · lancée du Studio' : ' · lancée par le chat de Moodix'}.`;
      return follow(job.id, { ...context, waitMinutes: minutes, look });
    },
    { readOnlyHint: true },
  );

  tool(
    'moodix_cancel',
    'Arrêter la génération',
    'Arrête la génération en cours dans Moodix (où qu’elle ait été lancée).',
    {},
    [],
    async (_, context) => {
      const job = await moodix.api('tools/job');
      if (!job || ENDED.has(job.state)) return 'Aucune génération en cours.';
      await moodix.api('tools/cancel', { body: { jobId: job.id } });
      // Its end waited for (the worker stops within seconds), then its call taken out of its conversation.
      const until = Date.now() + 60_000;
      let now = job;
      while (Date.now() < until) {
        await sleep(1000, context.signal);
        now = await moodix.api('tools/job').catch(() => now);
        if (now?.id !== job.id || ENDED.has(now.state)) break;
      }
      if (now?.id === job.id && ENDED.has(now.state)) {
        await settle(now);
        return `Génération arrêtée : ${job.workflowName || job.media}${now.state === 'done' ? ' (elle avait fini juste avant : sa prise est gardée)' : ''}.`;
      }
      return `Arrêt demandé : ${job.workflowName || job.media} (pas encore confirmé par Moodix).`;
    },
    { destructiveHint: true },
  );

  tool(
    'moodix_look',
    'Regarder une prise',
    'Te montre une création pour la juger : une image (réduite), ou une vidéo en planche de 4 à 16 images réparties sur sa durée. Accepte une prise (« PRISE 12 »), une référence (« #ref3 ») ou un fichier.',
    {
      source: { type: 'string', description: SOURCE },
      frames: { type: 'integer', minimum: 1, maximum: 16, description: 'Images de la planche pour une vidéo (défaut 8).' },
      project: common.project,
    },
    ['source'],
    async ({ source, frames = 8, project: wanted }) => {
      const parsed = parseSource(source);
      const project = await projectOf(wanted);
      const conversationId = (await loadState()).conversations[project.id];
      if (parsed.kind === 'take' || parsed.kind === 'run') {
        let record, index;
        if (parsed.kind === 'take') ({ run: record, index } = await takeOf(project, parsed.number, conversationId));
        else {
          record = await runOf(project, parsed.id, conversationId);
          index = parsed.index;
        }
        return { content: [{ type: 'text', text: describeRun(record, { full: true })[index] ?? '' }, ...(await picture(record, index, { count: frames }))] };
      }
      let path;
      if (parsed.kind === 'path') {
        path = resolve(parsed.path);
        const own = await takeByFile(path).catch(() => null);
        if (own) return { content: [{ type: 'text', text: describeRun(own.run, { full: true })[own.index] ?? '' }, ...(await picture(own.run, own.index, { count: frames }))] };
      } else {
        const list = await moodix.api('resources');
        const found =
          parsed.kind === 'ref'
            ? list.resources.find(item => (item.project || 'inbox') === project.id && item.reference === parsed.number)
            : list.resources.find(item => item.id === parsed.id);
        if (!found) throw new MoodixError(`Référence introuvable : ${source}`);
        const { bytes, mime } = await moodix.media(found.originalUrl);
        if (mime.startsWith('image/')) return { content: [{ type: 'text', text: `${found.label} · ${found.name}` }, { type: 'image', data: bytes.toString('base64'), mimeType: mime }] };
        const { mkdtemp, writeFile: write, rm } = await import('node:fs/promises');
        const { tmpdir } = await import('node:os');
        const folder = await mkdtemp(join(tmpdir(), 'moodix-mcp-'));
        try {
          path = join(folder, found.name);
          await write(path, bytes);
          const sheet = await contactSheet(path, { appDir, count: frames });
          return { content: [{ type: 'text', text: `${found.label} · ${found.name} · ${decimal(sheet.seconds)} s` }, { type: 'image', data: sheet.bytes.toString('base64'), mimeType: sheet.mime }] };
        } finally {
          await rm(folder, { recursive: true, force: true }).catch(() => {});
        }
      }
      if (!existsSync(path)) throw new MoodixError(`Fichier introuvable : ${path}`);
      if (/\.(mp4|webm|mov|mkv)$/i.test(path)) {
        const sheet = await contactSheet(path, { appDir, count: frames });
        return { content: [{ type: 'text', text: `${path} · ${decimal(sheet.seconds)} s` }, { type: 'image', data: sheet.bytes.toString('base64'), mimeType: sheet.mime }] };
      }
      const { bytes, mime } = await imagePreview(path, { appDir });
      return { content: [{ type: 'text', text: path }, { type: 'image', data: bytes.toString('base64'), mimeType: mime }] };
    },
    { readOnlyHint: true },
  );

  tool(
    'moodix_montage',
    'Monter un film',
    'Assemble des prises en un film dans la Bobine (Montage) de Moodix : les plans dans l’ordre, avec musique et bruitages en dessous, puis exporte le film (sans carte graphique), qui devient une prise du projet. La bobine reste ouverte dans Moodix pour retoucher à la main. Une prolongation (moodix_extend_video) contient aussi sa vidéo d’origine : posée juste après elle, seule sa suite est gardée ; seule, elle donne tout le plan.',
    {
      name: { type: 'string', maxLength: 80, description: 'Nom de la bobine (ex. « LE BOUTON — Épisode 1 »).' },
      plans: {
        type: 'array',
        minItems: 1,
        maxItems: 200,
        description: 'Les plans dans l’ordre.',
        items: {
          type: 'object',
          properties: {
            take: { type: 'string', description: 'La prise (« PRISE 12 ») : vidéo ou image.' },
            from: { type: 'number', minimum: 0, description: 'Début dans la prise, en secondes (défaut 0).' },
            to: { type: 'number', minimum: 0.1, description: 'Fin dans la prise (défaut : sa fin ; une image dure 3 s).' },
            frame: { type: 'string', enum: ['fit', 'fill'], description: 'fit = entière (bandes), fill = remplit le cadre.' },
            volume: { type: 'number', minimum: 0, maximum: 2 },
          },
          required: ['take'],
        },
      },
      music: {
        type: 'array',
        description: 'Musiques sous le film.',
        items: {
          type: 'object',
          properties: {
            take: { type: 'string' },
            at: { type: 'number', minimum: 0, description: 'Instant du film où elle commence (défaut 0).' },
            from: { type: 'number', minimum: 0 },
            to: { type: 'number', minimum: 0.1 },
            volume: { type: 'number', minimum: 0, maximum: 2 },
          },
          required: ['take'],
        },
      },
      effects: { type: 'array', description: 'Bruitages, comme music.', items: { type: 'object', properties: { take: { type: 'string' }, at: { type: 'number' }, from: { type: 'number' }, to: { type: 'number' }, volume: { type: 'number' } }, required: ['take'] } },
      format: { type: 'string', description: '9:16, 16:9, 1:1… (défaut : celui du premier plan).' },
      export: { type: 'boolean', description: 'Exporter le film tout de suite (défaut true).' },
      project: common.project,
      conversation: { ...common.conversation, description: 'Conversation où le film exporté devient une prise (défaut : la conversation actuelle).' },
    },
    ['plans'],
    async (args, context) => {
      const project = await projectOf(args.project);
      const conversationId = await conversationOf(project, args.conversation);
      const piece = async item => {
        const parsed = parseSource(item.take);
        if (!['take', 'run'].includes(parsed.kind)) throw new MoodixError(`Un plan de montage est une prise (« PRISE 12 ») : « ${item.take} ».`);
        let run, index;
        if (parsed.kind === 'take') ({ run, index } = await takeOf(project, parsed.number, conversationId));
        else {
          run = await runOf(project, parsed.id, conversationId);
          index = parsed.index;
        }
        const output = run.outputs[index];
        const parameters = run.parameters ?? {};
        const length = run.mediaType === 'image' ? 3 : lengthOf(run);
        // A continuation: the take it goes on from, and how long that take was in its file.
        const continued =
          parameters.continuation?.sourceFrames > 0 && parameters.fps > 0
            ? {
                from: parameters.references?.find(ref => ref.role === 'source_video')?.output_id ?? null,
                seconds: parameters.continuation.sourceFrames / parameters.fps,
              }
            : null;
        return { run, index, output, length, continued, media: run.mediaType || 'image' };
      };
      const round = value => Math.round(value * 1000) / 1000;
      const plans = [];
      let at = 0,
        first = null,
        previous = null;
      const notes = [];
      for (const item of args.plans) {
        const found = await piece(item);
        if (found.media === 'audio') throw new MoodixError(`${item.take} est un son : mets-le dans music ou effects.`);
        if (found.media === 'video') first ??= found;
        // A continuation laid right after the clip it goes on from: only what it adds (its file holds that clip too).
        const follows = Boolean(found.continued && previous && found.continued.from === previous.run.id && item.from === undefined);
        if (follows) notes.push(`${item.take} prolonge le plan d’avant : seule sa suite est gardée (à partir de ${decimal(found.continued.seconds)} s).`);
        previous = found;
        const from = item.from ?? (follows ? found.continued.seconds : 0),
          to = item.to ?? found.length ?? from + 3;
        if (!(to > from)) throw new MoodixError(`${item.take} : la fin (${to}) doit être après le début (${from}).`);
        plans.push({
          id: randomUUID(),
          at: round(at),
          source: { conversationId: found.run.conversationId, runId: found.run.id, output: found.index },
          kind: found.media === 'video' ? 'video' : 'image',
          from: round(from),
          to: round(to),
          frame: item.frame ?? 'fill',
          volume: item.volume ?? 1,
        });
        at += to - from;
      }
      const sounds = [];
      for (const [track, list] of [['music', args.music ?? []], ['effects', args.effects ?? []]])
        for (const item of list) {
          const found = await piece(item);
          if (found.media !== 'audio') throw new MoodixError(`${item.take} n’est pas un son.`);
          const from = item.from ?? 0,
            to = item.to ?? Math.min(found.length ?? at, from + at);
          sounds.push({
            id: randomUUID(),
            source: { conversationId: found.run.conversationId, runId: found.run.id, output: found.index },
            track,
            at: round(item.at ?? 0),
            from: round(from),
            to: round(to),
            volume: item.volume ?? 1,
          });
        }
      // The film takes the format of its first video (else of its first image).
      first ??= await piece(args.plans[0]);
      const width = first.output?.width ?? first.run.parameters?.width,
        height = first.output?.height ?? first.run.parameters?.height;
      const format = args.format
        ? formatId(args.format)
        : width && height
          ? Object.entries({ '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '3:2': 3 / 2, '2:3': 2 / 3 }).reduce((best, entry) =>
              Math.abs(entry[1] - width / height) < Math.abs(best[1] - width / height) ? entry : best,
            )[0]
          : '16:9';
      const size = usualSize(format);
      const now = new Date().toISOString();
      const montage = {
        schemaVersion: 1,
        id: randomUUID(),
        name: (args.name || 'Montage de Claude').slice(0, 80),
        format,
        width: size.width,
        height: size.height,
        fps: 24,
        plans,
        sounds,
        createdAt: now,
        updatedAt: now,
      };
      const saved = await moodix.api('montages/save', { body: { project: project.id, montage } });
      const lines = [
        `Bobine « ${montage.name} » enregistrée dans « ${project.name} » : ${plans.length} plans, ${sounds.length} sons, ${decimal(at)} s, ${format} ${size.width}×${size.height}.`,
        `(id ${saved.id ?? montage.id} — visible dans Moodix › Studio › Montage)`,
        ...notes,
      ];
      if (args.export === false) return lines.join('\n');
      context.progress?.(0, 'Export du film…');
      const record = await moodix.api('montages/export', {
        body: { project: project.id, id: saved.id ?? montage.id, conversation: conversationId },
        timeout: 60 * 60_000,
        signal: context.signal,
      });
      // Said in its conversation, where the film is a take: its plans and its length.
      const take = record.outputs?.[0]?.take;
      await writeNote(
        conversationId,
        `🎬 Film « ${montage.name} » monté et exporté${take ? ` : PRISE ${take}` : ''} — ${plans.length} plans, ${decimal(at)} s, ${format}` +
          `${sounds.length ? `, ${sounds.length} son${sounds.length > 1 ? 's' : ''}` : ''}. La bobine reste dans le Montage pour la retoucher.`,
      ).catch(() => {});
      return { content: [{ type: 'text', text: [...lines, '🎬 Film exporté :', ...describeRun(record)].join('\n') }] };
    },
  );

  // ------------------------------------------------------------------ continuity: bible, defaults, sequences
  const bibleText = (project, bible) => {
    const list = Object.values(bible.characters ?? {});
    return [
      `Bible du projet « ${project.name} » :`,
      `Monde / style : ${bible.world || '(rien encore : world)'}`,
      ...(list.length
        ? list.map(item => `- ${item.name} : ${item.description}${item.refs?.length ? ` (références : ${item.refs.join(', ')})` : ''}`)
        : ['(aucun personnage : action set avec name et description)']),
    ].join('\n');
  };

  tool(
    'moodix_model_version',
    'Version d’un modèle',
    'Les versions d’un modèle sur ce PC, comme la page « Modèles » de Moodix (ex. MiniMax H3 : « Omni », rapide en 8 étapes, ou « De base », complète en 20 étapes), et laquelle Moodix utilise ; use la change pour de bon (le Studio de l’utilisateur aussi). Pour une seule création, préfère le paramètre version de moodix_create_video, qui remet la sienne ensuite.',
    {
      model: { type: 'string', description: 'Le modèle (minimax_h3, pi_h3, ltx25, krea2…). Sans : tous ceux qui ont plusieurs versions.' },
      use: { type: 'string', description: 'La version à utiliser désormais (« de base », « 20 étapes », « omni »…).' },
    },
    [],
    async ({ model, use }) => {
      const lines = (await moodix.api('generation')).models ?? [];
      if (use) {
        const verb = (await studio()).tools ?? {};
        const workflow = Object.values(verb).flat().find(item => [item.id, normal(item.name), normal(item.family)].includes(normal(model || 'minimax_h3')) || normal(item.name).includes(normal(model || 'minimax')));
        if (!workflow) throw new MoodixError(`Modèle introuvable : « ${model} ».`);
        const { model: name, versions } = await versionsOf(workflow.id);
        const target = matchVersion(versions, use, name || workflow.name);
        if (!target.used) await useVersion(workflow.id, target);
        const after = await versionsOf(workflow.id);
        return [`${name || workflow.name} :`, ...after.versions.map(versionLine)].join(String.fromCharCode(10));
      }
      const out = [];
      for (const line of lines)
        for (const item of line.workflows ?? []) {
          if ((item.versions ?? []).length < 2) continue;
          if (model && !normal(line.name).includes(normal(model)) && normal(item.family) !== normal(model)) continue;
          out.push(`${line.name} (${item.family}) :`, ...item.versions.map(entry => '  ' + versionLine(entry)));
        }
      return out.length ? out.join(String.fromCharCode(10)) : 'Aucun modèle n’a plusieurs versions sur ce PC.';
    },
  );

  tool(
    'moodix_bible',
    'Bible des personnages',
    'La bible d’un projet : la description FIXE de chaque personnage (forme, couleurs, vêtements, signes distinctifs, en anglais) et de son monde (style, lumière, rendu), plus ses images de référence. Elle est ajoutée mot pour mot à chaque création qui nomme ses personnages (cast) : c’est ce qui garde les visages et le monde identiques d’un plan à l’autre. Actions : list (défaut), set (ajoute ou remplace un personnage), remove, world (le monde).',
    {
      action: { type: 'string', enum: ['list', 'set', 'remove', 'world'] },
      name: { type: 'string', maxLength: 60, description: 'Nom du personnage (ex. « Pico »).' },
      description: {
        type: 'string',
        maxLength: 1200,
        description: 'En anglais, 1 à 3 phrases fixes : espèce ou corps, taille, couleurs, vêtements, accessoires, trait de caractère visible. Ex. « a tiny round hedgehog with soft brown spikes, huge green eyes, a red scarf ».',
      },
      refs: { type: 'array', items: { type: 'string' }, maxItems: 3, description: 'Ses images de référence (sa planche, une prise réussie). ' + SOURCE },
      world: { type: 'string', maxLength: 1200, description: 'world : le monde et le rendu en anglais (ex. « stylized 3D animated film look, warm golden hour light, lush cattail pond »).' },
      project: common.project,
    },
    [],
    async ({ action = 'list', name, description, refs, world, project: wanted }) => {
      const project = await projectOf(wanted);
      const kept = await loadState();
      const bible = (kept.bibles[project.id] ??= emptyBible());
      const id = normal(name);
      if (action === 'set') {
        if (!id || !String(description ?? '').trim()) throw new MoodixError('set : il faut name et description.');
        for (const ref of refs ?? [])
          try {
            parseSource(ref);
          } catch (error) {
            throw new MoodixError(error.message);
          }
        bible.characters[id] = { name: String(name).trim(), description: String(description).trim(), refs: refs ?? bible.characters[id]?.refs ?? [] };
      } else if (action === 'remove') {
        if (!bible.characters[id]) throw new MoodixError(`Personnage absent de la bible : « ${name} ».`);
        delete bible.characters[id];
      } else if (action === 'world') {
        if (world === undefined) throw new MoodixError('world : donne le monde et le rendu (world).');
        bible.world = String(world).trim();
      }
      if (action !== 'list') await saveState();
      return bibleText(project, bible);
    },
  );

  tool(
    'moodix_defaults',
    'Réglages par défaut',
    `Les choix de l’utilisateur que le MCP garde : la durée d’un plan vidéo quand aucune n’est demandée (video_seconds, ${LONG_SECONDS} s au départ : des plans longs, moins de raccords ; pi H3 va de 5 à 15 s, plus long = plus de mémoire de carte) et le nombre de plans enchaînés sur une dernière image avant de la nettoyer (reanchor_every, ${REANCHOR_EVERY} au départ). Sans rien : les montre.`,
    {
      video_seconds: { type: 'number', minimum: 1, maximum: 15 },
      reanchor_every: { type: 'integer', minimum: 0, maximum: 6, description: '0 = jamais nettoyer.' },
    },
    [],
    async ({ video_seconds, reanchor_every }) => {
      const kept = await loadState();
      if (video_seconds !== undefined) kept.defaults.videoSeconds = video_seconds;
      if (reanchor_every !== undefined) kept.defaults.reanchorEvery = reanchor_every;
      if (video_seconds !== undefined || reanchor_every !== undefined) await saveState();
      return [
        `Durée d’un plan vidéo sans durée demandée : ${decimal(kept.defaults.videoSeconds ?? LONG_SECONDS)} s`,
        `Plans enchaînés sur une dernière image avant de la nettoyer : ${kept.defaults.reanchorEvery ?? REANCHOR_EVERY}`,
      ].join('\n');
    },
  );

  /** The sequences running in this MCP: id → { stop }. */
  const running = new Map();

  /** A camera move asked for a plan, as moodix_create_video sets it. */
  function cameraInto(workflow, camera, speed, call, edits) {
    if (!camera) return;
    if (workflow?.camera?.moves) {
      if (!workflow.camera.moves.includes(camera)) throw new MoodixError(`Caméra : ${workflow.name} ne fait pas « ${camera} ». Ses mouvements : ${workflow.camera.moves.join(', ')}.`);
      edits.camera = camera;
      if (speed) edits.camera_speed = speed;
      return;
    }
    if (UNRELIABLE_MOVES[camera]) throw new MoodixError(`Caméra « ${camera} » : pas fiable par les mots seuls (${UNRELIABLE_MOVES[camera]}).`);
    call.camera = camera;
    if (speed && !['static', 'handheld', 'follow'].includes(camera)) call.camera_speed = speed;
  }

  const frameOf = (step, frame) => ({ output: step.run, conversation: step.conversation, ...(step.index ? { index: step.index } : {}), ...(frame ? { frame } : {}) });

  async function runSequence(id) {
    const kept = await loadState();
    const seq = kept.sequences[id];
    const control = { stop: false, controller: new AbortController() };
    running.set(id, control);
    seq.status = 'running';
    seq.error = null;
    await saveState();
    let restore = null;
    try {
      const project = await projectOf(seq.projectId);
      const bible = await bibleOf(project);
      const cast = castOf(bible, seq.cast);
      const conversationId = seq.conversationId;
      let video = await pickWorkflow('create_video', seq.model || 'pi_h3');
      if (seq.version) {
        const { model: name, versions } = await versionsOf(video.id);
        const target = matchVersion(versions, seq.version, name || video.name);
        restore = versions.find(item => item.used && !target.used) ? { workflowId: video.id, version: versions.find(item => item.used) } : null;
        if (!target.used) await useVersion(video.id, target);
        video = await pickWorkflow('create_video', seq.model || 'pi_h3');
      }
      const context = { signal: control.controller.signal };
      for (let at = 0; at < seq.steps.length; at++) {
        const step = seq.steps[at];
        if (step.done) continue;
        if (control.stop) {
          seq.status = 'stopped';
          break;
        }
        seq.current = at;
        await saveState();
        const shot = seq.shots[step.shot];
        const before = seq.steps.slice(0, at).filter(item => item.kind === 'video' && item.done).at(-1);
        const lastFrame = before ? frameOf(before, 'last') : null;
        let verb, call, edits = {};
        if (step.kind === 'clean') {
          verb = 'upscale';
          call = { source: lastFrame, workflow: (await pickWorkflow('upscale', 'seedvr2')).id, scale: 1, intention: 'Nettoyage de la dernière image avant d’enchaîner (continuité).' };
        } else if (step.kind === 'angle') {
          verb = 'create_image';
          const qwen = await pickWorkflow('create_image', 'qwen_image_edit');
          call = { prompt: composePrompt(shot.angle, { cast, world: bible.world }), workflow: qwen.id, source: lastFrame };
          const refs = cast.flatMap(item => item.refs ?? []).slice(0, 2);
          if (refs.length) call.reference = (await sourcesOf(refs, project, conversationId, context)).map(item => item.source);
        } else {
          verb = 'create_video';
          let start;
          if (step.from === 'start') {
            const found = await sourceOf(seq.start, project, conversationId, context);
            start = found.media === 'video' && !found.source.frame ? { ...found.source, frame: 'last' } : found.source;
          } else if (step.from === 'last') start = lastFrame;
          else if (step.from === 'cut') start = (await sourceOf(shot.start, project, conversationId, context)).source;
          else start = frameOf(seq.steps[at - 1]);
          call = {
            prompt: composePrompt(shot.prompt, { cast, world: bible.world, link: ['last', 'clean'].includes(step.from) ? 'continue' : '' }),
            intention: shot.message || `Plan ${step.shot + 1} de la séquence « ${seq.title} ».`,
            duration: shot.duration ?? seq.duration,
            start_image: start,
            workflow: video.id,
            stage: seq.quality,
            ...(seq.format ? { format: seq.format } : {}),
          };
          if (shot.end_image) call.end_image = (await sourceOf(shot.end_image, project, conversationId, context)).source;
          const subjects = ['ltx25', 'minimax_h3'].includes(video.family) ? cast.flatMap(item => item.refs ?? []).slice(0, video.family === 'ltx25' ? 2 : 3) : [];
          if (subjects.length) call.reference = (await sourcesOf(subjects, project, conversationId, context)).map(item => item.source);
          cameraInto(video, shot.camera, shot.camera_speed, call, edits);
        }
        const made = await create(
          verb,
          { project, conversationId, message: step.kind === 'video' ? shot.message || stepLine(step, seq.shots) : stepLine(step, seq.shots), args: call, edits, raw: true, waitMinutes: 90, look: false },
          context,
        );
        const record = made.record;
        Object.assign(step, {
          done: true,
          run: record.id,
          conversation: record.conversationId,
          take: record.outputs?.[0]?.take ?? null,
          fps: record.parameters?.fps ?? null,
          seconds: lengthOf(record),
          elapsedMs: made.elapsed ?? null,
        });
        await saveState();
      }
      if (seq.status === 'running') {
        seq.status = 'done';
        seq.current = null;
        await writeNote(
          conversationId,
          `🎞️ Séquence « ${seq.title} » tournée : ${seq.steps.filter(item => item.kind === 'video').map(item => `PRISE ${item.take}`).join(', ')}. ` +
            'Au montage, un plan qui part de la dernière image du précédent perd sa première image (la même deux fois = une saccade).',
        ).catch(() => {});
      }
    } catch (error) {
      seq.status = control.stop ? 'stopped' : 'error';
      seq.error = String(error?.message || error);
    } finally {
      if (restore) await useVersion(restore.workflowId, restore.version).catch(() => {});
      running.delete(id);
      await saveState();
    }
  }

  function sequenceText(id, seq) {
    const icon = { planned: '📝', running: '⏳', done: '✅', error: '❌', stopped: '⏸️' }[seq.status] ?? '';
    const videos = seq.steps.filter(item => item.kind === 'video');
    const lines = [
      `${icon} Séquence « ${seq.title} » (id ${id}) · ${seq.status}${seq.error ? ` : ${seq.error}` : ''}`,
      `Projet ${seq.projectName} · ${seq.model || 'pi_h3'} · ${decimal(seq.duration)} s par plan · ${seq.quality}${seq.format ? ` · ${seq.format}` : ''}${seq.cast?.length ? ` · personnages : ${seq.cast.join(', ')}` : ''}`,
      `Départ : ${seq.start}`,
      ...seq.steps.map((step, at) => `${step.done ? '✔' : seq.current === at && seq.status === 'running' ? '▶' : '·'} ${stepLine(step, seq.shots)}${step.take ? ` → PRISE ${step.take}` : ''}`),
    ];
    if (videos.length && videos.every(item => item.done))
      lines.push(
        '',
        'Plans pour moodix_montage (sans saccade : un plan enchaîné perd l’image qu’il reprend) :',
        JSON.stringify(montagePlans(seq.steps)),
      );
    return lines.join('\n');
  }

  tool(
    'moodix_sequence',
    'Enchaîner des plans (continuité)',
    'Tourne une séquence de plans qui se suivent sans saccade, à partir d’UNE image de départ et de la bible des personnages — jamais une nouvelle image par plan. Chaque plan part de la dernière image du précédent (link continue, défaut : l’action continue) ; un changement d’angle (link angle) refait le même instant sous un autre angle avec Qwen-Image-Edit puis l’anime (une vraie coupe, comme un film d’animation) ; link cut repart d’une image donnée. Après quelques plans enchaînés, la dernière image est nettoyée (SeedVR2) pour que la qualité ne dérive pas. Plans longs par défaut (moodix_defaults). ' +
      'Actions : plan (défaut : montre les étapes, ne lance rien), run (lance en arrière-plan et rend la main ; présente d’abord le plan à l’utilisateur et attends son accord), status (où elle en est, et à la fin les plans prêts pour moodix_montage), stop (s’arrête après le plan en cours, sans l’arrêter), resume (reprend une séquence arrêtée ou en erreur).',
    {
      action: { type: 'string', enum: ['plan', 'run', 'status', 'stop', 'resume'] },
      id: { type: 'string', description: 'status, stop, resume : la séquence (défaut : la dernière).' },
      title: { type: 'string', maxLength: 120, description: 'Nom de la séquence (ex. « Le Piment — plans 1 à 5 »).' },
      start: { type: 'string', description: 'L’image de départ du premier plan (une vidéo : sa dernière image). ' + SOURCE },
      shots: {
        type: 'array',
        minItems: 1,
        maxItems: 30,
        description: 'Les plans dans l’ordre.',
        items: {
          type: 'object',
          properties: {
            prompt: { type: 'string', minLength: 1, maxLength: 8000, description: 'L’action du plan en anglais, au présent, temps par temps (sans redécrire les personnages : la bible le fait).' },
            link: { type: 'string', enum: ['continue', 'angle', 'cut'], description: 'Comment ce plan suit le précédent (défaut continue ; ignoré pour le premier).' },
            angle: { type: 'string', maxLength: 2000, description: 'link angle : en anglais, le même instant vu autrement (ex. « Extreme close-up on Gaston’s face, same moment, same light »).' },
            start: { type: 'string', description: 'link cut : son image de départ. ' + SOURCE },
            duration: { type: 'number', minimum: 1, maximum: 15 },
            camera: { type: 'string', enum: CAMERA_MOVES },
            camera_speed: { type: 'string', enum: ['slow', 'normal', 'fast'] },
            end_image: { type: 'string', description: 'Image de fin exacte, seulement si elle vient de la même scène. ' + SOURCE },
            message: { type: 'string', maxLength: 2000, description: 'Ce qui est dit dans la conversation, en français (ex. « Plan 2 : Pico croque le piment »).' },
          },
          required: ['prompt'],
        },
      },
      cast: CAST,
      model: { type: 'string', description: 'pi_h3 (défaut : le plus rapide, image de début) ou ltx25 (image de début + 2 références de personnage : visages plus fixes, plus lent).' },
      version: { ...VERSION, description: 'Version du modèle pour toute la séquence (ex. « de base » pour MiniMax H3) : prise au début, celle de l’utilisateur remise à la fin.' },
      duration: { type: 'number', minimum: 1, maximum: 15, description: 'Durée de chaque plan (défaut : moodix_defaults).' },
      format: { type: 'string', description: '9:16, 16:9… (défaut : celui de l’image de départ).' },
      quality: { type: 'string', enum: ['draft', 'final'], description: 'draft pour tester toute l’histoire vite, puis final (défaut final).' },
      reanchor_every: { type: 'integer', minimum: 0, maximum: 6, description: 'Plans enchaînés avant de nettoyer la dernière image (défaut : moodix_defaults ; 0 = jamais).' },
      project: common.project,
      conversation: common.conversation,
    },
    [],
    async (args, context) => {
      const kept = await loadState();
      const action = args.action ?? 'plan';
      if (['status', 'stop', 'resume'].includes(action)) {
        const id = args.id ?? Object.keys(kept.sequences).at(-1);
        const seq = id && kept.sequences[id];
        if (!seq) throw new MoodixError(args.id ? `Séquence introuvable : ${args.id}.` : 'Aucune séquence encore.');
        if (action === 'stop') {
          const control = running.get(id);
          if (!control) return sequenceText(id, seq) + '\n(Elle ne tourne pas.)';
          control.stop = true;
          return sequenceText(id, seq) + '\nElle s’arrêtera après le plan en cours (moodix_cancel pour arrêter ce plan aussi).';
        }
        if (action === 'resume') {
          if (running.has(id)) return sequenceText(id, seq) + '\n(Elle tourne déjà.)';
          if (seq.status === 'done') return sequenceText(id, seq) + '\n(Elle est finie.)';
          runSequence(id).catch(() => {});
          return sequenceText(id, { ...seq, status: 'running' }) + '\nReprise en arrière-plan : moodix_sequence status pour suivre.';
        }
        return sequenceText(id, seq);
      }
      if (!args.start) throw new MoodixError('Il faut l’image de départ (start) : une seule image, puis les plans s’enchaînent.');
      if (!args.shots?.length) throw new MoodixError('Il faut les plans (shots).');
      try {
        parseSource(args.start);
      } catch (error) {
        throw new MoodixError(error.message);
      }
      const project = await projectOf(args.project);
      const bible = await bibleOf(project);
      try {
        castOf(bible, args.cast);
      } catch (error) {
        throw new MoodixError(error.message);
      }
      let steps;
      try {
        steps = planSequence(args.shots, { reanchorEvery: args.reanchor_every ?? kept.defaults.reanchorEvery ?? REANCHOR_EVERY });
      } catch (error) {
        throw new MoodixError(error.message);
      }
      for (const [index, shot] of args.shots.entries())
        if (shot.camera && UNRELIABLE_MOVES[shot.camera]) throw new MoodixError(`Plan ${index + 1} : caméra « ${shot.camera} » pas fiable (${UNRELIABLE_MOVES[shot.camera]}).`);
      const duration = args.duration ?? (await videoSeconds());
      const seq = {
        title: String(args.title || `Séquence du ${new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`).slice(0, 120),
        projectId: project.id,
        projectName: project.name,
        start: args.start,
        shots: args.shots,
        cast: args.cast ?? [],
        model: args.model ?? 'pi_h3',
        version: args.version ?? '',
        duration,
        format: args.format ? formatId(args.format) : '',
        quality: args.quality ?? 'final',
        steps,
        status: 'planned',
        createdAt: new Date().toISOString(),
      };
      const videos = steps.filter(item => item.kind === 'video').length,
        images = steps.length - videos;
      const seconds = args.shots.reduce((sum, shot) => sum + (shot.duration ?? duration), 0);
      // pi H3 final ≈ 3 min for 5 s on the user's card (README § 7), a draft ≈ 1 min; an image ≈ 30 s.
      const minutes = Math.round((seconds / 5) * (seq.quality === 'draft' ? 1 : 3) * (seq.model.includes('ltx') ? 1.3 : 1) + images * 0.5);
      if (action === 'plan')
        return [
          sequenceText('(pas encore lancée)', seq),
          '',
          `${videos} vidéo${videos > 1 ? 's' : ''} (${decimal(seconds)} s de film) + ${images} image${images > 1 ? 's' : ''} : environ ${minutes} min de carte graphique.`,
          'Rien n’est lancé. Montre ce plan à l’utilisateur, puis action run avec les mêmes paramètres.',
        ].join('\n');
      // run
      if ([...running.keys()].length) throw new MoodixError('Une séquence tourne déjà : attends-la (status) ou arrête-la (stop).');
      seq.conversationId = await conversationOf(project, args.conversation);
      const id = randomUUID().slice(0, 8);
      kept.sequences[id] = seq;
      // Only the last ones are kept.
      for (const old of Object.keys(kept.sequences).slice(0, -20)) delete kept.sequences[old];
      await saveState();
      await writeNote(
        seq.conversationId,
        [`🎬 Séquence « ${seq.title} » : ${videos} plans enchaînés depuis ${seq.start} (${decimal(seconds)} s, ${seq.model}, ${seq.quality}).`, ...steps.map(step => stepLine(step, seq.shots))].join('\n'),
      ).catch(() => {});
      runSequence(id).catch(() => {});
      return `${sequenceText(id, { ...seq, status: 'running' })}\n\nLancée en arrière-plan (environ ${minutes} min). Suis-la avec moodix_sequence status ; elle s’écrit dans la conversation de Moodix plan par plan.`;
    },
  );

  tool(
    'moodix_launch',
    'Lancer Moodix',
    'Lance l’application Moodix (Moodix.exe, comme un double-clic sur son icône) et attend qu’elle réponde. Jamais la version navigateur : une seule instance, celle de l’appli.',
    {},
    [],
    async (_, context) => {
      try {
        const brief = await moodix.bootstrap();
        return `Moodix ${brief.version} tourne déjà sur ${moodix.base.host}.`;
      } catch (error) {
        if (!error.offline) throw error;
      }
      // Moodix installé (0.7+) : le programme est dans %LOCALAPPDATA%\Programs\Moodix, à part des données.
      const installedApp = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Moodix', 'Moodix.exe') : '';
      if (process.platform === 'win32' && installedApp && existsSync(installedApp) && !existsSync(join(appDir || '', 'server.mjs'))) {
        spawn(installedApp, [], { cwd: dirname(installedApp), detached: true, stdio: 'ignore', windowsHide: false }).unref();
      } else if (!appDir || !existsSync(join(appDir, 'server.mjs'))) {
        throw new MoodixError('Dossier de Moodix inconnu : règle MOODIX_DIR dans la configuration du MCP.');
      } else if (process.platform === 'win32') {
        // (1.8.1) The application itself (Moodix.exe): it starts its own server, without opening a browser. Never
        // Lancer-Windows.cmd, whose `--open` opened Moodix in the browser beside the application (two instances).
        const app = join(appDir, 'Moodix.exe');
        if (!existsSync(app))
          throw new MoodixError(`L’application Moodix est introuvable (${app}) : remets Moodix.exe dans le dossier de Moodix, ou ouvre Moodix toi-même.`);
        spawn(app, [], { cwd: appDir, detached: true, stdio: 'ignore', windowsHide: false }).unref();
      } else {
        spawn('sh', ['lancer-linux.sh'], { cwd: appDir, detached: true, stdio: 'ignore' }).unref();
      }
      const until = Date.now() + 120_000;
      while (Date.now() < until) {
        await sleep(2000, context.signal);
        try {
          const brief = await moodix.bootstrap();
          return `Moodix ${brief.version} est lancé (${moodix.base.host}), dans son application.`;
        } catch {
          context.progress?.((120_000 - (until - Date.now())) / 120_000, 'Démarrage de Moodix…');
        }
      }
      throw new MoodixError('Moodix ne répond pas après 2 minutes : regarde la fenêtre de l’application Moodix.');
    },
  );

  // ------------------------------------------------------------------ la file d'attente (1.7.0)
  // Comme « Générer ensuite » du Studio, mais côté MCP : plusieurs créations données d'un coup, faites l'une après
  // l'autre par ce processus, sans que Claude attende. Une génération déjà en cours (Studio, chat, file de la page)
  // est attendue avant de lancer la suivante : on ne vole jamais la carte graphique.
  const QUEUABLE = new Set([
    'moodix_create_image', 'moodix_create_video', 'moodix_extend_video', 'moodix_create_audio',
    'moodix_upscale', 'moodix_interpolate', 'moodix_refilm', 'moodix_replace_character', 'moodix_create_object',
  ]);
  const queue = { entries: [], running: null, paused: false, controller: null, next: 1 };
  const short = value => clip(typeof value === 'string' ? value : value?.content?.map(c => c.text ?? '').join(' ') ?? JSON.stringify(value), 900);
  const busyJob = async () => {
    const job = await moodix.api('tools/job').catch(() => null);
    return job && !ENDED.has(job.state) ? job : null;
  };
  async function pump() {
    if (queue.running || queue.paused) return;
    const entry = queue.entries.find(item => item.state === 'waiting');
    if (!entry) return;
    queue.running = entry;
    entry.state = 'running';
    entry.started = Date.now();
    queue.controller = new AbortController();
    const signal = queue.controller.signal;
    try {
      // Attendre que la carte soit libre (création lancée ailleurs).
      while (await busyJob()) {
        entry.note = 'attend la fin d’une génération déjà en cours';
        await sleep(15_000, signal);
      }
      entry.note = '';
      const handler = tools.find(item => item.name === entry.tool).handler;
      let tries = 0;
      for (;;) {
        try {
          const result = await handler({ ...entry.args, wait: true, wait_minutes: 120 }, { signal, progress: () => {}, log: () => {} });
          const got = takesOf(result);
          entry.takes = got.takes;
          entry.files = got.files;
          entry.state = 'done';
          entry.result = got.takes.length ? `PRISE ${got.takes.join(', ')}${got.files.length ? ` · ${got.files.join(' · ')}` : ''}` : short(result);
          // (1.10.0) Plus rangée toute seule : l'utilisateur ne veut voir que les bonnes. Claude la regarde, la note,
          // et seulement si elle est bonne : action=valider.
          if (entry.storyboard && got.files.length) {
            entry.boardPending = true;
            entry.result += ` · PAS encore dans le storyboard (étape ${entry.storyboard.etape}) : regarde-la, puis valider si elle est bonne`;
          }
          break;
        } catch (error) {
          // Quelqu'un a lancé une génération entre-temps : on attend et on recommence (3 fois au plus).
          if (/déjà en cours/i.test(String(error?.message)) && tries++ < 3 && !signal.aborted) {
            await sleep(20_000, signal);
            continue;
          }
          throw error;
        }
      }
    } catch (error) {
      entry.state = signal.aborted ? 'cancelled' : 'failed';
      entry.result = signal.aborted ? 'retirée de la file' : clip(String(error?.message || error), 600);
    } finally {
      entry.ended = Date.now();
      queue.running = null;
      queue.controller = null;
      setTimeout(() => pump().catch(() => {}), 500);
    }
  }
  const lineOf = item =>
    `#${item.id} [${{ waiting: 'en attente', running: 'en cours', done: 'faite', failed: 'échec', cancelled: 'retirée' }[item.state]}] ${item.label}` +
    (item.state === 'running' ? ` — depuis ${seconds(Date.now() - item.started)}${item.note ? ` (${item.note})` : ''}` : '') +
    (item.ended && item.started ? ` (${seconds(item.ended - item.started)})` : '') +
    (item.result ? `\n    → ${item.result}` : '');

  const STORYBOARD_ARG = {
    type: 'object',
    description: 'L’étape du storyboard de l’utilisateur où ira le résultat, une fois regardé et validé (moodix_file action=valider) : { fichier (storyboard.json ou dossier du projet), etape (numéro ou nom), note, type (image|clip, défaut d’après le fichier) }.',
    properties: { fichier: { type: 'string' }, etape: { type: 'string' }, note: { type: 'string' }, type: { type: 'string', enum: ['image', 'clip'] } },
    required: ['fichier', 'etape'],
  };
  /** Creations put in the queue (copies made here): their entries. */
  function enqueue(list) {
    const added = [];
    for (const item of list) {
      if (!QUEUABLE.has(item.outil)) throw new MoodixError(`« ${item.outil} » ne va pas dans la file (${[...QUEUABLE].join(', ')}).`);
      if (item.storyboard) storyboardFile(item.storyboard.fichier);
      // (1.10.0) Un piège de Krea refusé tout de suite, pas une heure plus tard au moment de son tour.
      const model = String(item.args?.model ?? 'krea2');
      if (item.outil === 'moodix_create_image' && /krea/i.test(model) && !item.args?.piege_assume?.trim()) {
        const traps = kreaTraps(item.args?.prompt);
        if (traps.length) throw new MoodixError(`${item.label ? `« ${item.label} » : ` : ''}${trapsText(traps)}`);
      }
    }
    for (const item of list) {
      const { wait, wait_minutes, dry_run, ...rest } = item.args ?? {};
      const copies = Math.max(1, Math.min(8, item.copies ?? 1));
      for (let copy = 0; copy < copies; copy += 1) {
        const args = { ...rest };
        if (copy > 0) delete args.seed;
        const label = item.label || `${item.outil.replace('moodix_', '')} : ${clip(rest.prompt ?? rest.source ?? '', 60)}`;
        const entry = {
          id: queue.next++,
          tool: item.outil,
          args,
          label: copies > 1 ? `${label} (${copy + 1}/${copies})` : label,
          state: 'waiting',
          ...(item.storyboard ? { storyboard: item.storyboard } : {}),
        };
        queue.entries.push(entry);
        added.push(entry);
      }
    }
    pump().catch(() => {});
    return added;
  }
  function queueText({ all = false, only = null } = {}) {
    const waiting = queue.entries.filter(item => item.state === 'waiting').length;
    let shown;
    if (only) shown = queue.entries.filter(item => only.includes(item.id));
    else if (all) shown = queue.entries.slice(-40);
    else {
      const open = queue.entries.filter(item => item.state === 'waiting' || item.state === 'running');
      const ended = queue.entries.filter(item => item.state !== 'waiting' && item.state !== 'running').slice(-10);
      shown = [...ended, ...open];
    }
    const hidden = queue.entries.length - shown.length;
    return [
      `File : ${queue.running ? '1 en cours' : 'rien en cours'}, ${waiting} en attente${queue.paused ? ' · EN PAUSE (action reprendre)' : ''}.${hidden > 0 && !only ? ` (${hidden} plus anciennes cachées : tout=true)` : ''}`,
      ...shown.map(lineOf),
    ].join('\n');
  }
  /** The finished creations Claude found good: put in the user's storyboard now (1.10.0). */
  async function validateQueue(ids) {
    if (!ids?.length) throw new MoodixError('Donne ids : les créations de la file que tu as regardées et trouvées bonnes (10/10).');
    const lines = [];
    for (const id of ids) {
      const entry = queue.entries.find(item => item.id === id);
      if (!entry) lines.push(`#${id} : pas dans la file.`);
      else if (!entry.files?.length) lines.push(`#${id} : pas encore faite.`);
      else if (!entry.storyboard) lines.push(`#${id} : pas de storyboard donné à sa création (utilise moodix_storyboard action=ajouter).`);
      else
        try {
          const kind = entry.storyboard.type ?? (/\.(mp4|webm|mov|mkv)$/i.test(entry.files[0]) ? 'clip' : 'image');
          const placed = await addToStoryboard(
            entry.storyboard.fichier,
            entry.storyboard.etape,
            [{ prise: entry.takes?.[0], fichier: entry.files[0], note: entry.storyboard.note || entry.label }],
            kind,
          );
          entry.boardPending = false;
          entry.result = entry.result.replace(/ · PAS encore dans le storyboard.*$/, '') + ` · storyboard étape ${placed.number}`;
          lines.push(`#${id} (PRISE ${entry.takes?.[0] ?? '?'}) : en haut de l’étape ${placed.number} (${placed.name}).`);
        } catch (error) {
          lines.push(`#${id} : storyboard pas mis à jour : ${error.message}`);
        }
    }
    return lines.join('\n') + '\nL’appli Storyboard se met à jour en rechargeant la page.';
  }

  async function waitQueue(args, context) {
    const ids = args.ids?.length
      ? args.ids
      : args.id
        ? [args.id]
        : queue.entries.filter(item => item.state === 'waiting' || item.state === 'running').map(item => item.id);
    if (!ids.length) return queueText();
    const until = Date.now() + Math.max(0.5, Math.min(60, args.minutes ?? 15)) * 60_000;
    const open = () => queue.entries.filter(item => ids.includes(item.id) && (item.state === 'waiting' || item.state === 'running'));
    try {
      while (open().length && Date.now() < until) {
        const left = open().length;
        context?.progress?.((ids.length - left) / ids.length, `${ids.length - left}/${ids.length} faites`);
        await sleep(3000, context?.signal);
      }
    } catch (error) {
      if (!context?.signal?.aborted) throw error;
    }
    const pending = queue.entries.filter(item => ids.includes(item.id) && item.boardPending);
    const text =
      (open().length ? `Pas encore fini (${open().length} restantes) : redemande attendre.\n` : 'Fini.\n') +
      queueText({ only: ids }) +
      (pending.length
        ? `\n\nAVANT de montrer quoi que ce soit : note chaque image sur 10 avec la grille (même DA que ses images choisies, sujet net, yeux / visage lisibles, bonne tenue et bon décor de l’étape, pas de main / membre raté, pas d’élément de trop). ` +
          `Seulement les 10/10 : moodix_file action=valider ids=[…] (elles vont dans son storyboard). Les autres restent hors du storyboard : dis pourquoi en une ligne et refais-les (1 à 2 essais).`
        : '');
    const made = queue.entries.filter(item => ids.includes(item.id) && item.files?.length && !/\.(mp4|webm|mov|mkv)$/i.test(item.files[0]));
    if (args.planche === false || !made.length) return text;
    try {
      return {
        content: [
          { type: 'text', text },
          ...(await boardContent(made.slice(-24).map(item => ({ path: item.files[0], label: item.takes?.[0] ? `PRISE ${item.takes[0]}` : `#${item.id}` })))),
        ],
      };
    } catch (error) {
      return `${text}\n(Planche impossible : ${error.message})`;
    }
  }

  tool(
    'moodix_file',
    'File d’attente de Claude',
    'File d’attente des créations : action=ajouter avec creations = [{outil, args, label}] (outil = moodix_create_image, moodix_create_video, moodix_extend_video, moodix_create_audio, moodix_upscale, moodix_interpolate, moodix_refilm ou moodix_replace_character ; args = exactement ses paramètres) : tout est lancé l’un après l’autre par le MCP, sans attendre, et la main est rendue tout de suite. ' +
      'Chaque création peut avoir copies (plusieurs essais, nouvelles seeds) et storyboard (l’étape de son storyboard.json où elle ira : PAS rangée toute seule, l’utilisateur ne veut voir que les bonnes). ' +
      'action=attendre (attend que ces créations soient faites, rend leurs PRISES + une planche des images : à utiliser au lieu de surveiller les fichiers), valider (ids : les créations finies que tu as notées 10/10 vont dans son storyboard), planche (ids : planche des résultats), voir (état court : PRISE et fichier), retirer (id ; celle en cours est arrêtée), vider (enlève tout ce qui attend), pause, reprendre. Une génération lancée ailleurs (Studio, chat) est attendue avant la suivante. ' +
      'Une image Krea qui tombe dans un piège connu (membre en moins, plan large + yeux) est refusée dès l’ajout. ' +
      'Présente toujours la liste à l’utilisateur et attends son accord avant d’ajouter plusieurs vidéos.',
    {
      action: { type: 'string', enum: ['ajouter', 'voir', 'attendre', 'valider', 'planche', 'retirer', 'vider', 'pause', 'reprendre'] },
      creations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            outil: { type: 'string' },
            args: { type: 'object', additionalProperties: true },
            label: { type: 'string', description: 'Ce que c’est, en français court (ex. « Plan 4 : Link tranche le monstre »).' },
            copies: { type: 'integer', minimum: 1, maximum: 8, description: 'Nombre d’essais de cette création (le 1er garde la seed donnée, les autres en prennent une nouvelle).' },
            storyboard: STORYBOARD_ARG,
          },
          required: ['outil', 'args'],
        },
      },
      id: { type: 'integer' },
      ids: { type: 'array', items: { type: 'integer' }, description: 'attendre / planche : ces créations (défaut : toutes celles pas encore finies / toutes les finies). valider : celles que tu as notées 10/10.' },
      minutes: { type: 'number', minimum: 0.5, maximum: 60, description: 'attendre : au plus tant de minutes (défaut 15).' },
      planche: { type: 'boolean', description: 'attendre : joindre la planche des images faites (défaut true).' },
      tout: { type: 'boolean', description: 'voir : toute la file (sinon : ce qui attend + les 10 dernières finies).' },
    },
    ['action'],
    async (args, context) => {
      const act = args.action;
      if (act === 'ajouter') {
        const list = args.creations ?? [];
        if (!list.length) throw new MoodixError('creations est vide.');
        for (const item of list)
          if (!QUEUABLE.has(item.outil)) throw new MoodixError(`« ${item.outil} » ne va pas dans la file (${[...QUEUABLE].join(', ')}).`);
        enqueue(list);
      } else if (act === 'retirer') {
        const entry = queue.entries.find(item => item.id === args.id);
        if (!entry) throw new MoodixError(`Pas de #${args.id} dans la file.`);
        if (entry.state === 'running') {
          queue.controller?.abort();
          const job = await busyJob();
          if (job && String(job.owner || '').startsWith('moodix-mcp')) await moodix.api('tools/cancel', { body: { jobId: job.id } }).catch(() => {});
        } else if (entry.state === 'waiting') {
          entry.state = 'cancelled';
          entry.result = 'retirée de la file';
        }
      } else if (act === 'vider') {
        for (const item of queue.entries) if (item.state === 'waiting') Object.assign(item, { state: 'cancelled', result: 'retirée de la file' });
      } else if (act === 'pause') {
        queue.paused = true;
      } else if (act === 'reprendre') {
        queue.paused = false;
        pump().catch(() => {});
      }
      if (act === 'attendre') return waitQueue(args, context);
      if (act === 'valider') return validateQueue(args.ids?.length ? args.ids : args.id ? [args.id] : []);
      if (act === 'planche') {
        const chosen = queue.entries.filter(item => (args.ids?.length ? args.ids.includes(item.id) : args.id ? item.id === args.id : true) && item.files?.length);
        if (!chosen.length) throw new MoodixError('Aucune création finie à mettre sur la planche.');
        return { content: await boardContent(chosen.slice(-24).map(item => ({ path: item.files[0], label: item.takes?.[0] ? `PRISE ${item.takes[0]}` : `#${item.id}`, video: /\.(mp4|webm|mov|mkv)$/i.test(item.files[0]) }))) };
      }
      return queueText({ all: args.tout === true });
    },
  );

  // ------------------------------------------------------------------ l'atelier (1.8.0)
  // Retrouver une prise par son fichier (les numéros de PRISE ont changé à une mise à jour de Moodix : le chemin
  // du fichier, lui, ne change jamais).
  let libraryCache = null;
  async function takeByFile(path) {
    if (!path || !appDir) return null;
    const wanted = samePath(path);
    if (!wanted.startsWith(samePath(join(appDir, 'output')))) return null;
    for (const fresh of [false, true]) {
      if (fresh || !libraryCache || Date.now() - libraryCache.at > 15_000) libraryCache = { at: Date.now(), data: await moodix.api('library?images=0') };
      for (const run of libraryCache.data.runs ?? [])
        for (const [index, output] of (run.outputs ?? []).entries())
          if (samePath(moodix.outputPath(output.source)) === wanted) return { run, index, output };
    }
    return null;
  }

  /** Une prise donnée par son numéro, son run ou son fichier : { run, index, output, file }. */
  async function takeOfSource(text, project) {
    const parsed = parseSource(text);
    const conversationId = (await loadState()).conversations[project.id];
    let found = null;
    if (parsed.kind === 'take') found = await takeOf(project, parsed.number, conversationId);
    else if (parsed.kind === 'run') {
      const run = await runOf(project, parsed.id, conversationId);
      found = { run, index: parsed.index ?? 0, output: run.outputs[parsed.index ?? 0] };
    } else if (parsed.kind === 'path') {
      found = await takeByFile(resolve(parsed.path));
      if (!found) throw new MoodixError(`Ce fichier n’est pas une prise de Moodix : ${parsed.path}`);
    } else throw new MoodixError(`« ${text} » n’est pas une prise (donne « PRISE 12 » ou le chemin de son fichier).`);
    return { ...found, file: moodix.outputPath(found.output?.source) };
  }

  /** Ce que la planche montre d'une source : son fichier et son étiquette. */
  async function boardItemOf(text, project) {
    const parsed = parseSource(text);
    if (parsed.kind === 'path') {
      const path = resolve(parsed.path);
      if (!existsSync(path)) throw new MoodixError(`Fichier introuvable : ${path}`);
      const own = await takeByFile(path).catch(() => null);
      const label = own?.output?.take ? `PRISE ${own.output.take}` : basename(path).replace(/\.[^.]+$/, '').slice(-22);
      return { path, label, video: /\.(mp4|webm|mov|mkv)$/i.test(path) };
    }
    const found = await takeOfSource(text, project);
    return { path: found.file, label: found.output?.take ? `PRISE ${found.output.take}` : `run ${found.run.id.slice(0, 8)}`, video: (found.run.mediaType || 'image') === 'video' };
  }

  async function boardContent(items, { columns = 0, title = '' } = {}) {
    const sheet = await board(items, { appDir, columns });
    return [
      {
        type: 'text',
        text: `${title ? title + '\n' : ''}Planche ${sheet.grid} (de gauche à droite, puis de haut en bas) : ${sheet.shown.map(item => item.label).join(' | ')}${items.length > sheet.shown.length ? ` (+${items.length - sheet.shown.length} non montrées)` : ''}`,
      },
      { type: 'image', data: sheet.bytes.toString('base64'), mimeType: sheet.mime },
    ];
  }

  tool(
    'moodix_planche',
    'Planche de comparaison',
    'Met plusieurs prises côte à côte sur UNE image, chacune avec son numéro écrit dessus (une vidéo : son image du milieu), avec si besoin les images de référence en premier (« RÉF »). Pour comparer des essais entre eux ou avec la référence avant de les montrer à l’utilisateur, au lieu de regarder les fichiers un par un.',
    {
      sources: { type: 'array', items: { type: 'string' }, description: 'Les prises : « PRISE 12 », « run:… » ou chemins de fichiers (24 au plus).' },
      references: { type: 'array', items: { type: 'string' }, description: 'Images de référence (chemins), mises en premier avec l’étiquette RÉF.' },
      colonnes: { type: 'integer', minimum: 1, maximum: 8 },
      project: common.project,
    },
    ['sources'],
    async ({ sources, references: refs = [], colonnes = 0, project: wanted }) => {
      const project = await projectOf(wanted);
      const items = [];
      for (const [index, path] of refs.entries()) {
        const full = resolve(path);
        if (!existsSync(full)) throw new MoodixError(`Référence introuvable : ${full}`);
        items.push({ path: full, label: refs.length > 1 ? `RÉF ${index + 1}` : 'RÉF', video: /\.(mp4|webm|mov|mkv)$/i.test(full) });
      }
      for (const source of sources) items.push(await boardItemOf(source, project));
      return { content: await boardContent(items, { columns: colonnes }) };
    },
    { readOnlyHint: true },
  );

  // Les recettes : des blocs de prompt validés par l'utilisateur, rappelés par {{nom}} dans n'importe quel prompt.
  tool(
    'moodix_recette',
    'Blocs de prompt validés',
    'Garde des morceaux de prompt validés par l’utilisateur (une DA, un perso, un décor) sous un nom court, pour les réutiliser MOT POUR MOT : écrire {{nom}} dans n’importe quel prompt (images, vidéos, moodix_reprendre) le remplace par le bloc. action=enregistrer (nom + texte, ou nom + depuis = une prise dont on garde le prompt entier), voir, supprimer.',
    {
      action: { type: 'string', enum: ['enregistrer', 'voir', 'supprimer'] },
      nom: { type: 'string', description: 'Nom court (ex. « eclipse-sol », « guts-armure »).' },
      texte: { type: 'string', maxLength: 6000 },
      depuis: { type: 'string', description: 'Une prise (« PRISE 1024 » ou son fichier) dont le prompt entier devient la recette.' },
      note: { type: 'string', description: 'Pourquoi elle est validée (ex. « Rayan a adoré la 1011 »).' },
      project: common.project,
    },
    ['action'],
    async ({ action, nom, texte, depuis, note, project: wanted }) => {
      const kept = await loadState();
      kept.recettes ??= {};
      if (action === 'enregistrer') {
        if (!nom) throw new MoodixError('Donne un nom à la recette.');
        let text = texte,
          from = '';
        if (!text && depuis) {
          const found = await takeOfSource(depuis, await projectOf(wanted));
          text = found.run.prompt;
          from = found.output?.take ? `PRISE ${found.output.take}` : found.file;
        }
        if (!text) throw new MoodixError('Donne le texte de la recette, ou depuis (une prise).');
        kept.recettes[nom] = { texte: text.trim(), depuis: from, note: note ?? '', date: new Date().toISOString() };
        await saveState();
        return `Recette {{${nom}}} gardée (${text.length} caractères${from ? `, prompt de ${from}` : ''}).`;
      }
      if (action === 'supprimer') {
        if (!kept.recettes[nom]) throw new MoodixError(`Pas de recette « ${nom} ».`);
        delete kept.recettes[nom];
        await saveState();
        return `Recette {{${nom}}} supprimée.`;
      }
      const list = Object.entries(kept.recettes);
      if (!list.length) return 'Aucune recette. Enregistre un bloc validé avec action=enregistrer.';
      return list.map(([name, item]) => `{{${name}}}${item.depuis ? ` (de ${item.depuis})` : ''}${item.note ? ` — ${item.note}` : ''}\n  ${clip(item.texte, 400)}`).join('\n');
    },
  );

  tool(
    'moodix_reprendre',
    'Refaire une prise validée en changeant un détail',
    'Refait une image à partir d’une prise validée (« PRISE 1024 » ou, mieux, le chemin de son fichier) : MÊME prompt mot pour mot, même seed, mêmes LoRA, même taille, même modèle (Krea 2), et SEULEMENT ce que tu changes : ajout (une phrase ajoutée à la fin, ou juste avant le passage « avant »), remplacer [{de, par}] (passages exacts du prompt), retirer. ' +
      'copies = nombre d’essais (le 1er garde la seed d’origine, les autres en prennent une nouvelle). Passe par la file d’attente et rend la main tout de suite ; storyboard range les résultats tout seuls. C’est la façon de « refaire la 1024 en ajoutant X » sans tout réécrire. Pas pour une retouche Qwen ni un agrandissement : reprends l’image d’origine.',
    {
      depuis: { type: 'string', description: 'La prise de départ : « PRISE 1024 » ou le chemin complet de son fichier.' },
      ajout: { type: 'string', maxLength: 3000, description: 'Phrase en anglais ajoutée au prompt ({{recette}} accepté).' },
      avant: { type: 'string', description: 'Passage exact du prompt avant lequel mettre l’ajout (défaut : à la fin).' },
      remplacer: {
        type: 'array',
        items: { type: 'object', properties: { de: { type: 'string' }, par: { type: 'string' } }, required: ['de', 'par'] },
        description: 'Passages exacts du prompt à remplacer.',
      },
      retirer: { type: 'array', items: { type: 'string' }, description: 'Passages exacts à enlever.' },
      meme_seed: { type: 'boolean', description: 'Le 1er essai garde la seed d’origine (défaut true).' },
      copies: { type: 'integer', minimum: 1, maximum: 8, description: 'Nombre d’essais (défaut 1).' },
      storyboard: STORYBOARD_ARG,
      piege_assume: { type: 'string', description: 'Seulement si l’utilisateur veut quand même un plan que Krea rate (membre en moins…) : ses mots.' },
      label: { type: 'string' },
      message: common.message,
      conversation: common.conversation,
      project: common.project,
      dry_run: { type: 'boolean', description: 'Montrer le nouveau prompt et les réglages sans rien lancer.' },
    },
    ['depuis'],
    async args => {
      const project = await projectOf(args.project);
      const found = await takeOfSource(args.depuis, project);
      const run = found.run,
        parameters = run.parameters ?? {};
      const from = found.output?.take ? `PRISE ${found.output.take}` : basename(found.file);
      if ((run.mediaType || 'image') !== 'image') throw new MoodixError(`${from} n’est pas une image.`);
      if (parameters.references?.length || /upscale|esrgan|seedvr|edit/i.test(`${run.workflowName} ${run.workflow ?? ''}`))
        throw new MoodixError(`${from} est une retouche ou un agrandissement (${run.workflowName}) : reprends l’image Krea d’origine (son chemin de fichier).`);
      if (!run.prompt) throw new MoodixError(`${from} n’a pas de prompt.`);
      const recipes = (await loadState()).recettes ?? {};
      const prompt = editPrompt(run.prompt, {
        ajout: args.ajout ? expandRecipes(args.ajout, recipes) : '',
        avant: args.avant,
        remplacer: (args.remplacer ?? []).map(item => ({ de: item.de, par: expandRecipes(item.par ?? '', recipes) })),
        retirer: args.retirer,
      });
      const loras = [...(parameters.styles ?? [])].map(item => ({
        name: String(item.name ?? item.id).replace(/\.safetensors$/i, ''),
        strength: Number.isFinite(item.strength) ? item.strength : 1,
      }));
      const output = found.output ?? {};
      const width = parameters.width ?? output.width,
        height = parameters.height ?? output.height;
      const base = {
        prompt,
        model: run.workflowName,
        ...(width && height ? { width, height } : {}),
        ...(loras.length ? { loras } : {}),
        ...(args.conversation ? { conversation: args.conversation } : run.conversationId ? { conversation: run.conversationId } : {}),
        project: project.name,
        message: args.message ?? `Reprise de ${from}${args.ajout ? ` avec : ${clip(args.ajout, 200)}` : ''}.`,
        ...(args.piege_assume ? { piege_assume: args.piege_assume } : {}),
      };
      const copies = args.copies ?? 1;
      const keepSeed = args.meme_seed !== false && Number.isFinite(parameters.seed);
      const summary = [
        `Départ : ${from} (${run.workflowName}${width ? ` · ${width}×${height}` : ''}${Number.isFinite(parameters.seed) ? ` · seed ${parameters.seed}` : ''}${loras.length ? ` · LoRA ${loras.map(item => `${item.name} ${item.strength}`).join(', ')}` : ''})`,
        `${copies} essai(s) : ${keepSeed ? 'le 1er avec la même seed' : 'nouvelles seeds'}${copies > 1 ? ', les autres avec une nouvelle seed' : ''}.`,
        `Nouveau prompt : ${prompt}`,
      ];
      if (args.dry_run) return ['Aperçu (rien n’a été lancé).', ...summary].join('\n');
      const added = enqueue(
        Array.from({ length: copies }, (_, index) => ({
          outil: 'moodix_create_image',
          args: { ...base, ...(index === 0 && keepSeed ? { seed: parameters.seed } : {}) },
          label: `${args.label || `Reprise de ${from}`}${copies > 1 ? ` (${index + 1}/${copies})` : ''}`,
          storyboard: args.storyboard,
        })),
      );
      return [...summary, `Dans la file : ${added.map(item => `#${item.id}`).join(', ')}. Attends-les avec moodix_file action=attendre (planche jointe).`].join('\n');
    },
  );

  tool(
    'moodix_storyboard',
    'Storyboard de l’utilisateur',
    'Le storyboard.json de l’appli Storyboard de l’utilisateur (dossier du projet). action=ajouter : met des prises en haut d’une étape (etape = son numéro ou son nom ; type image ou clip ; elements = [{source, note}] avec source « PRISE 12 » ou le chemin du fichier) ; l’appli se met à jour en rechargeant. action=voir : les étapes et leurs prises. action=choix : ce que l’utilisateur a cliqué (storyboard_choix.json), à lire quand il dit « c’est trié ». ' +
      'action=gouts : SES GOÛTS — pour chaque étape, l’image qu’il a choisie avec son prompt entier, sa seed et ses LoRA, et les étapes à refaire avec ses mots. À lire AVANT d’écrire une nouvelle image d’un projet : elle part du prompt de l’image choisie la plus proche (moodix_reprendre depuis son fichier, ou mêmes blocs mot pour mot), jamais d’un prompt réécrit de zéro.',
    {
      action: { type: 'string', enum: ['ajouter', 'voir', 'choix', 'gouts'] },
      fichier: { type: 'string', description: 'Chemin du storyboard.json, ou du dossier du projet qui le contient.' },
      etape: { type: 'string', description: 'Numéro (1 = la première) ou nom de l’étape.' },
      type: { type: 'string', enum: ['image', 'clip'], description: 'Défaut : d’après le fichier (vidéo = clip).' },
      elements: {
        type: 'array',
        items: { type: 'object', properties: { source: { type: 'string' }, note: { type: 'string' } }, required: ['source'] },
      },
      project: common.project,
    },
    ['action', 'fichier'],
    async ({ action, fichier, etape, type, elements = [], project: wanted }) => {
      if (action === 'voir') return boardText(fichier);
      if (action === 'choix') return choicesText(fichier);
      if (action === 'gouts') {
        const steps = await chosenOf(fichier);
        const only = etape ? steps.filter(step => String(step.etape) === String(etape).trim() || normal(step.nom).includes(normal(etape))) : steps;
        const kept = [],
          redo = [];
        for (const step of only) {
          const words = [step.demande && `demande « ${step.demande} »`, step.mot && `ses mots « ${clip(step.mot, 400)} »`].filter(Boolean).join(' · ');
          if (!step.fichier) {
            redo.push(`Étape ${step.etape}, ${step.nom} : pas d’image choisie${words ? ` · ${words}` : ''}${step.contexte ? `\n  contexte : ${step.contexte}` : ''}`);
            continue;
          }
          const found = await takeByFile(step.fichier).catch(() => null);
          const run = found?.run,
            parameters = run?.parameters ?? {};
          const loras = (parameters.styles ?? []).map(item => `${String(item.name ?? item.id).replace(/\.safetensors$/i, '')} ${item.strength ?? 1}`).join(', ');
          const line = [
            `Étape ${step.etape}, ${step.nom} : image ${step.image}${found?.output?.take ? ` (PRISE ${found.output.take} aujourd’hui)` : ''}${words ? ` · ${words}` : ''}`,
            `  fichier : ${step.fichier}`,
            run
              ? `  ${run.workflowName}${parameters.width ? ` · ${parameters.width}×${parameters.height}` : ''}${Number.isFinite(parameters.seed) ? ` · seed ${parameters.seed}` : ''}${loras ? ` · LoRA ${loras}` : ''}${/upscale|seedvr/i.test(run.workflowName ?? '') ? ' (agrandie : reprends l’image Krea d’origine)' : ''}\n  prompt : ${run.prompt ?? '—'}`
              : '  (pas retrouvée dans Moodix)',
          ].join('\n');
          (step.demande ? redo : kept).push(line);
        }
        return [
          `SES GOÛTS (${kept.length} images choisies) — pars de ces prompts, ne réécris pas de zéro :`,
          ...kept,
          '',
          `À REFAIRE (${redo.length}) :`,
          ...redo,
        ].join('\n');
      }
      if (!etape) throw new MoodixError('Donne l’étape (numéro ou nom).');
      if (!elements.length) throw new MoodixError('elements est vide.');
      const project = await projectOf(wanted);
      const items = [];
      for (const element of elements) {
        const item = await boardItemOf(element.source, project);
        const number = /^PRISE (\d+)$/.exec(item.label)?.[1];
        items.push({ prise: number ? Number(number) : undefined, fichier: item.path, note: element.note, video: item.video });
      }
      const kind = type ?? (items.every(item => item.video) ? 'clip' : 'image');
      const done = await addToStoryboard(fichier, etape, items, kind);
      return `Ajouté en haut de l’étape ${done.number} (${done.name}), ${done.key === 'clips' ? 'clips' : 'images'} : ${items.map(item => (item.prise ? `PRISE ${item.prise}` : basename(item.fichier))).join(', ')}. L’appli Storyboard se met à jour en rechargeant la page.`;
    },
  );

  // {{nom}} in any prompt: the validated block of that name, word for word (moodix_recette).
  for (const item of tools)
    if (item.inputSchema.properties?.prompt) {
      const handler = item.handler;
      item.handler = async (args, context) => {
        if (typeof args?.prompt === 'string' && args.prompt.includes('{{'))
          args = { ...args, prompt: expandRecipes(args.prompt, (await loadState()).recettes ?? {}) };
        return handler(args, context);
      };
    }

  return tools;
}

/**
 * A conversation as Claude reads it: the user's words whole (their rules: the model, the size, the style), the
 * answers, and each creation by its call and its result (its PRISE, its model, its size), not their JSON.
 */
export function transcript(messages) {
  const text = content =>
    typeof content === 'string'
      ? content
      : (content ?? []).map(part => (part.type === 'text' ? part.text : '[image jointe]')).join(' ');
  const lines = [];
  for (const message of messages) {
    if (message.role === 'user' && message.internal) {
      // « Studio · Vidéo : prompt », « Bobine · … », « Claude (MCP) · … »: where a creation was asked by hand.
      const [head] = String(text(message.content)).split('\n\n');
      lines.push(`  (${clip(head, 260)})`);
    } else if (message.role === 'user') lines.push(`UTILISATEUR : ${text(message.content)}`);
    else if (message.role === 'assistant') {
      const words = text(message.content).trim();
      const call = message.tool_calls?.[0];
      let asked = '';
      if (call) {
        let args = {};
        try {
          args = JSON.parse(call.function.arguments);
        } catch {
          // Said by its name alone.
        }
        const bits = [
          args.workflow && `modèle ${args.workflow}`,
          args.duration && `${args.duration} s`,
          args.format,
          args.width && args.height && `${args.width}×${args.height}`,
          args.stage,
          args.camera && `caméra ${args.camera}`,
        ].filter(Boolean);
        asked = ` → ${call.function.name}${bits.length ? ` (${bits.join(', ')})` : ''}`;
      }
      if (words || asked) lines.push(`ASSISTANT : ${clip(words, 700)}${asked}`);
    } else if (message.role === 'tool') {
      let result = null;
      try {
        result = JSON.parse(message.content);
      } catch {
        // A result that is no JSON: its words.
      }
      if (!result) lines.push(`  = ${clip(message.content, 200)}`);
      else if (result.status === 'success' || result.status === 'generated') {
        const parameters = result.parameters ?? {};
        const length = parameters.frames > 0 && parameters.fps > 0 ? `${decimal(parameters.frames / parameters.fps)} s` : parameters.seconds ? `${parameters.seconds} s` : '';
        lines.push(
          `  = ${result.takes?.length ? result.takes.map(take => `PRISE ${take}`).join(', ') : `run ${result.run_id}`} · ${result.workflow ?? ''}` +
            `${parameters.width ? ` · ${parameters.width}×${parameters.height}` : ''}${length ? ` · ${length}` : ''}${result.stage === 'draft' ? ' · brouillon' : ''}`,
        );
      } else lines.push(`  = ${result.status}${result.message ? ` : ${clip(result.message, 200)}` : ''}`);
    }
  }
  return lines;
}

/** What the card uses of its memory, when nvidia-smi is there. */
function gpuMemory() {
  return new Promise(done =>
    execFile(
      'nvidia-smi',
      ['--query-gpu=name,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 5000, windowsHide: true },
      (error, stdout) => {
        if (error) return done('');
        const [name, used, total] = String(stdout).trim().split('\n')[0].split(',').map(part => part.trim());
        done(`${name} · ${Math.round(used / 102.4) / 10} / ${Math.round(total / 102.4) / 10} Go utilisés`);
      },
    ),
  );
}

export { FORMATS };
