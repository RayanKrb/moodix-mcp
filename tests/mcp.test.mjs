/**
 * The MCP against a pretend Moodix (its routes as server.mjs answers them, no model and no GPU): what the
 * server is asked, and what Claude is told.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from '../scripts/client.mjs';

const CONVERSATION_OF_TAKES = '7d0e0e8b-176f-4627-be2d-3b53420160de';
const VIDEO_RUN = '45854d18-70d1-4281-8bd2-a7dcb9b68a57';

function pretendMoodix() {
  const seen = [];
  let tokens = ['first-token', 'second-token'],
    token = tokens[0],
    jobPolls = 0,
    job = null,
    busy = false,
    fail = false,
    staleOnce = false,
    calls = 0;
  // The versions of MiniMax H3 (page « Modèles ») and the switches asked.
  const minimaxVersions = [
    { name: 'Omni', file: 'fasth3_omniref_8step.safetensors', path: 'C:/models/fasth3_omniref_8step.safetensors', recipe: 'fast' },
    { name: 'De base', file: 'minimax_h3_fl2va.safetensors', path: 'C:/models/minimax_h3_fl2va.safetensors', recipe: 'full' },
  ];
  let usedVersion = minimaxVersions[0].path;
  const switches = [];
  // Conversations as lib/history.mjs keeps them: their messages and a revision a save must name.
  const history = [];
  const projectList = [
    { id: 'inbox', name: 'Conversations' },
    { id: 'p-anim', name: 'ANIMATION' },
  ];
  const workflows = {
    create_image: [
      { id: 'krea', name: 'Krea 2', family: 'krea2', direct: true, styled: true, camera: 'angle', roles: { source: { count: 1 } }, settings: [{ key: 'steps', fixed: true, default: 8 }, { key: 'denoise', fixed: false, default: 0.6 }] },
      { id: 'qwen', name: 'Qwen-Image-Edit', family: 'qwen_image_edit', direct: false, camera: 'turn', roles: { source: { count: 1, required: true } }, settings: [] },
    ],
    // (1.9.0) « Objet 3D » of the Studio, as Moodix 0.6.850 lists it.
    create_object: [
      { id: 'trellis', name: 'TRELLIS', family: 'trellis', direct: false, roles: { source: { count: 4, required: true } }, settings: ['detail', 'texture', 'steps', 'cfg'].map(key => ({ key, fixed: true })) },
      { id: 'trellis2', name: 'TRELLIS.2', family: 'trellis2', direct: false, roles: { source: { count: 4, required: true } }, settings: ['quality', 'detail', 'texture', 'steps', 'cfg'].map(key => ({ key, fixed: true })) },
    ],
    // (1.10.3) « Remplacer un personnage » of Moodix 0.7.5: who to replace, who the character is.
    replace_character: [
      { id: 'scail', name: 'Wan 2.1 SCAIL-2', family: 'wan_scail2', direct: false, roles: { source: { count: 1, required: true }, reference: { count: 1 } }, settings: [{ key: 'subject', fixed: false, default: 'person' }, { key: 'reference_subject', fixed: false, default: 'person' }] },
    ],
    upscale: [{ id: 'seedvr2', name: 'SeedVR2', family: 'seedvr2', direct: false, roles: { source: { count: 1, required: true } }, settings: [] }],
    create_video: [
      { id: 'mmx', name: 'MiniMax H3 Omni', family: 'minimax_h3', direct: false, roles: { reference: { count: 3 } }, settings: [{ key: 'audio', fixed: true, default: true }] },
      { id: 'pih3', name: 'pi H3', family: 'pi_h3', direct: false, camera: true, roles: { start_image: { count: 1 } }, settings: [{ key: 'audio', fixed: true, default: true }], lengths: { seconds: [5.17], standard: 5.17 }, size: { width: 768, height: 448 }, final: { width: 1344, height: 768 } },
    ],
  };
  const takes = [
    {
      id: VIDEO_RUN,
      conversationId: CONVERSATION_OF_TAKES,
      mediaType: 'video',
      workflowName: 'pi H3',
      prompt: 'Kevin presses the red button.',
      parameters: { width: 768, height: 1344, frames: 124, fps: 24, seed: 1 },
      createdAt: '2026-11-29T00:14:00.000Z',
      outputs: [{ take: 49, source: { filename: 'clip.mp4', subfolder: 'video', type: 'output' } }],
    },
  ];
  let file = { pause: false, max: 20, elements: [] },
    update = { available: false },
    expanded = '',
    mockups = null,
    stopped = false;
  const server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const raw = Buffer.concat(parts),
      url = new URL(req.url, 'http://x'),
      path = url.pathname;
    let body = null;
    if (String(req.headers['content-type']).includes('json') && raw.length) body = JSON.parse(raw);
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    seen.push({ method: req.method, path, body, tab: req.headers['x-moodix-tab'], origin: req.headers.origin, host: req.headers.host });
    if (path === '/api/bootstrap') return send(200, { application: 'atelier-local', token, version: '0.6.999', status: { state: 'ready', remote: { name: 'ChatGPT', model: 'gpt' } } });
    if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: 'Accès refusé. Rechargez la page.' });
    if (path === '/api/projects') return send(200, { projects: projectList });
    if (path === '/api/projects/save') {
      if (body.id) {
        const found = projectList.find(item => item.id === body.id);
        found.name = body.name;
        return send(200, { project: found });
      }
      projectList.push({ id: `p-${projectList.length}`, name: body.name });
      return send(200, { project: projectList.at(-1) });
    }
    if (path === '/api/projects/move') {
      const found = history.find(item => item.id === body.id);
      found.projectId = body.projectId;
      return send(200, { conversation: found });
    }
    if (path === '/api/history' && req.method === 'GET')
      return send(200, { conversations: history.map(({ messages, ...summary }) => summary) });
    if (path.startsWith('/api/history/') && req.method === 'GET') {
      const found = history.find(item => item.id === path.slice('/api/history/'.length));
      return found ? send(200, structuredClone(found)) : send(404, { error: 'Conversation introuvable.' });
    }
    if (path === '/api/history/save') {
      const found = history.find(item => item.id === body.id);
      if (job?.running && job.conversationId === body.id) return send(409, { error: 'Attendez la fin de la génération.' });
      if (found) {
        if (staleOnce) {
          // A page of Moodix wrote it meanwhile: refused once, as lib/history.mjs refuses a stale revision.
          staleOnce = false;
          found.revision++;
          return send(409, { error: 'Cette conversation a changé dans un autre onglet.', stale: true });
        }
        if (Number.isInteger(body.revision) && body.revision !== found.revision) return send(409, { error: 'Cette conversation a changé dans un autre onglet.', stale: true });
        Object.assign(found, { messages: body.messages, revision: found.revision + 1, updatedAt: new Date().toISOString() });
        return send(200, { conversation: found });
      }
      history.push({
        id: body.id,
        projectId: body.projectId ?? 'inbox',
        title: String(body.messages[0].content).slice(0, 20),
        messages: body.messages,
        revision: 1,
        updatedAt: new Date().toISOString(),
      });
      return send(200, { conversation: history.at(-1) });
    }
    if (path === '/api/history/rename') {
      history.find(item => item.id === body.id).title = body.title;
      return send(200, {});
    }
    if (path === '/api/generation' && req.method === 'GET')
      return send(200, {
        config: {},
        models: [{ name: 'MiniMax H3', workflows: [{ id: 'mmx', family: 'minimax_h3', versions: minimaxVersions.map(item => ({ ...item, used: item.path === usedVersion })) }] }],
      });
    if (path === '/api/generation/models/version') {
      switches.push(body);
      usedVersion = body.path;
      return send(200, {});
    }
    if (path === '/api/studio') return send(200, { enabled: true, tools: workflows, styles: ['ldrToonStylized3DCartoon_v1.safetensors'], presets: {} });
    if (path.startsWith('/api/project-gallery/')) return send(200, { runs: takes, nextTake: 50 });
    if (path === '/api/resources') return send(200, { resources: [{ id: 'res-3', project: 'p-anim', reference: 3, label: '#ref3', mime: 'image/png', name: 'kevin.png' }] });
    if (path === '/api/file' && req.method === 'GET') return send(200, file);
    if (path.startsWith('/api/apercus/')) return mockups ? send(200, { versions: mockups }) : send(404, { error: 'Route introuvable.' });
    if (path === '/api/updates') return send(200, update);
    if (path === '/api/studio/release') return send(200, { released: false });
    if (path === '/api/tools/action') {
      if (busy) return send(409, { error: 'Une opération GPU est déjà en cours.' });
      const video = body.name === 'create_video';
      if (!body.estimate) {
        calls++;
        job = { conversationId: body.conversationId, callId: `action${calls}`, video, args: JSON.stringify(body.arguments) };
      }
      return send(200, {
        requestId: '11111111-1111-4111-8111-111111111111',
        approvalToken: 'approval',
        call: { id: `action${calls}`, type: 'function', function: { name: body.name, arguments: JSON.stringify(body.arguments) } },
        workflowName: video ? 'pi H3' : 'Krea 2',
        ...(video ? { mediaType: 'video' } : {}),
        notes: video ? ['Durée : 5 s → 5,17 s, la plus proche que pi H3 permet.'] : [],
        plan: { parameters: video ? { width: 768, height: 1344, frames: 124, fps: 24, stage: 'final' } : { width: body.arguments.width, height: body.arguments.height, expandPrompt: String(body.arguments.prompt ?? '').trim().length < 140 } },
      });
    }
    // A revision gives the whole proposal again, under a new token (ToolRuntime.revise).
    if (path === '/api/tools/revise') return send(200, { requestId: body.requestId, approvalToken: 'approval-2', workflowName: job.video ? 'pi H3' : 'Krea 2', ...(job.video ? { mediaType: 'video' } : {}), call: { id: job.callId, type: 'function', function: { name: job.video ? 'create_video' : 'create_image', arguments: job.args } }, plan: { parameters: {} } });
    if (path === '/api/tools/execute') {
      jobPolls = 0;
      job.id = `job-${calls}`;
      // While its take is being made, its conversation cannot be saved (runtime.writes).
      job.running = true;
      return send(202, { id: job.id, state: 'checking' });
    }
    if (path === '/api/tools/job') {
      if (!job?.id) return send(200, null);
      jobPolls++;
      const where = { conversationId: job.conversationId, callId: job.callId };
      if (jobPolls < 2) return send(200, { id: job.id, state: 'generating', progress: 'Génération · 1/4', fraction: 0.4, ...where });
      job.running = false;
      if (stopped) return send(200, { id: job.id, state: 'cancelled', part: 0.42, ...where });
      if (fail) return send(200, { id: job.id, state: 'error', error: 'Mémoire vidéo insuffisante.', ...where });
      return send(200, {
        id: job.id,
        state: 'done',
        elapsed: { ms: 51_000 },
        ...where,
        record: {
          id: 'run-new',
          callId: job.callId,
          conversationId: job.conversationId,
          mediaType: job.video ? 'video' : 'image',
          workflowName: job.video ? 'pi H3' : 'Krea 2',
          prompt: 'made',
          parameters: { width: 768, height: 1344, seed: 42, ...(expanded ? { expanded_prompt: expanded } : {}), ...(job.video ? { frames: 124, fps: 24 } : {}) },
          outputs: [{ take: 50, source: { filename: job.video ? 'new.mp4' : 'new.png', subfolder: job.video ? 'video' : 'image' } }],
        },
      });
    }
    if (path === '/api/tools/cancel') return send(200, {});
    if (path === '/api/tools/leave') return send(200, {});
    send(404, { error: 'Route introuvable.' });
  });
  return {
    seen,
    rotateToken: () => (token = tokens[1]),
    setBusy: value => (busy = value),
    setFail: value => (fail = value),
    setFile: value => (file = value),
    setMockups: value => (mockups = value),
    setStopped: value => (stopped = value),
    setUpdate: value => (update = value),
    setExpanded: value => (expanded = value),
    takes,
    staleNextSave: () => (staleOnce = true),
    history,
    projectList,
    switches,
    usedVersion: () => usedVersion,
    listen: () => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

let moodix, client, folder, port;
before(async () => {
  moodix = pretendMoodix();
  port = await moodix.listen();
  folder = await mkdtemp(join(tmpdir(), 'moodix-mcp-test-'));
  client = await connect({
    env: {
      MOODIX_URL: `http://127.0.0.1:${port}`,
      MOODIX_DIR: join(folder, 'Moodix'),
      MOODIX_MCP_STATE: join(folder, 'state.json'),
      MOODIX_PROJECT: 'ANIMATION',
    },
  });
});
after(async () => {
  await client.close();
  await moodix.close();
  await rm(folder, { recursive: true, force: true });
});

test('la poignée de main MCP et la liste des outils', async () => {
  assert.equal(client.init.serverInfo.name, 'moodix');
  assert.match(client.init.instructions, /PRISE 12@last/);
  const { tools } = (await client.request('tools/list')).result;
  assert.equal(tools.length, 30);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, 'object', tool.name);
    assert.ok(tool.description.length > 40, tool.name);
  }
  assert.ok((await client.request('ping')).result);
  assert.equal((await client.request('nope/nope', {})).error.code, -32601);
});

test('moodix_status dit la version et le modèle de chat', async () => {
  const text = client.text(await client.call('moodix_status'));
  assert.match(text, /Moodix 0\.6\.999/);
  assert.match(text, /ChatGPT/);
  // Never an Origin: Moodix refuses any page but its own.
  assert.ok(moodix.seen.every(item => !item.origin));
  assert.ok(moodix.seen.every(item => item.host === `127.0.0.1:${port}`));
});

test('une image : conversation « Claude (MCP) » créée dans le projet, taille du format, LoRA, résultat', async () => {
  const result = await client.call('moodix_create_image', {
    prompt: 'A red button.',
    format: '16:9',
    loras: [{ name: 'ldrtoon', strength: 0.8 }],
    settings: { steps: 12, denoise: 0.65 },
    look: false,
  });
  const text = client.text(result);
  assert.ok(!result.isError, text);
  assert.equal(moodix.history.length, 1);
  assert.equal(moodix.history[0].projectId, 'p-anim');
  assert.equal(moodix.history[0].title, 'Claude (MCP)');
  const action = moodix.seen.find(item => item.path === '/api/tools/action');
  assert.equal(action.body.studio, true);
  assert.equal(action.body.project, 'p-anim');
  assert.equal(action.body.conversationId, moodix.history[0].id);
  assert.equal(action.body.arguments.width, 1344);
  assert.equal(action.body.arguments.height, 768);
  assert.equal(action.body.arguments.denoise, 0.65);
  assert.deepEqual(action.body.styles, [{ name: 'ldrToonStylized3DCartoon_v1.safetensors', strength: 0.8 }]);
  const revise = moodix.seen.find(item => item.path === '/api/tools/revise');
  assert.deepEqual(revise.body.edits, { steps: 12 });
  const execute = moodix.seen.find(item => item.path === '/api/tools/execute');
  assert.equal(execute.body.permission, 'once');
  assert.ok(execute.tab.startsWith('moodix-mcp-'));
  assert.match(text, /PRISE 50/);
  assert.match(text, /Moodix[\\/]output[\\/]image[\\/]new\.png/);
  const state = JSON.parse(await readFile(join(folder, 'state.json'), 'utf8'));
  assert.equal(state.conversations['p-anim'], moodix.history[0].id);
  // Written in its conversation as the Studio writes a take: a line for the model, its call, its result.
  const [, line, call, result2] = moodix.history[0].messages;
  assert.equal(line.internal, true);
  assert.match(line.content, /^Claude \(MCP\) · Image : A red button\./);
  assert.equal(call.role, 'assistant');
  assert.equal(call.tool_calls[0].id, 'action1');
  assert.equal(call.tool_calls[0].function.name, 'create_image');
  assert.equal(result2.role, 'tool');
  assert.equal(result2.tool_call_id, 'action1');
  const content = JSON.parse(result2.content);
  assert.equal(content.status, 'success');
  assert.deepEqual(content.takes, [50]);
  assert.equal(content.studio, true);
});

test('angle d’une image : Krea 2 le prend pour la prise de vue, Qwen-Image-Edit pour remontrer une image', async () => {
  moodix.seen.length = 0;
  let result = await client.call('moodix_create_image', { prompt: 'Guts on a cliff.', angle: { view: 'front_right', height: 'low', shot: 'close' }, dry_run: true });
  assert.ok(!result.isError, client.text(result));
  let action = moodix.seen.find(item => item.path === '/api/tools/action' && !item.body.estimate);
  assert.equal(action.body.arguments.workflow, 'krea');
  assert.equal(action.body.arguments.camera, 'angle:front_right:low:close');
  // A source and an angle: the same image shown again from that angle (Qwen-Image-Edit, `turn`).
  moodix.seen.length = 0;
  // Without the user's own words, Qwen-Image-Edit is refused (his rule, 07/12/2026).
  result = await client.call('moodix_create_image', { prompt: 'Same scene.', source: 'PRISE 49', angle: { view: 'back' }, dry_run: true });
  assert.ok(result.isError);
  assert.match(client.text(result), /moodix_reprendre/);
  result = await client.call('moodix_create_image', { prompt: 'Same scene.', source: 'PRISE 49', angle: { view: 'back' }, qwen_demande: 'tourne-la avec Qwen', dry_run: true });
  assert.ok(!result.isError, client.text(result));
  action = moodix.seen.find(item => item.path === '/api/tools/action' && !item.body.estimate);
  assert.equal(action.body.arguments.workflow, 'qwen');
  assert.equal(action.body.arguments.camera, 'turn:back:level:medium');
  // Qwen-Image-Edit without its image to turn, an unknown side: refused before anything is asked of Moodix.
  result = await client.call('moodix_create_image', { prompt: 'x', model: 'qwen', angle: { view: 'back' }, qwen_demande: 'avec Qwen' });
  assert.ok(result.isError);
  assert.match(client.text(result), /source/);
  result = await client.call('moodix_create_image', { prompt: 'x', angle: { view: 'dessus' } });
  assert.ok(result.isError);
});

test('moodix_create_object : TRELLIS.2 par défaut, plusieurs vues, ses réglages', async () => {
  moodix.seen.length = 0;
  let result = await client.call('moodix_create_object', { sources: ['PRISE 49', 'PRISE 49@last'], quality: 1024, detail: 'fine', dry_run: true });
  assert.ok(!result.isError, client.text(result));
  const action = moodix.seen.find(item => item.path === '/api/tools/action' && !item.body.estimate);
  assert.equal(action.body.name, 'create_object');
  assert.equal(action.body.arguments.workflow, 'trellis2');
  assert.equal(action.body.arguments.source.length, 2);
  const revise = moodix.seen.find(item => item.path === '/api/tools/revise');
  assert.deepEqual(revise.body.edits, { quality: 1024, detail: 'fine' });
  // quality is TRELLIS.2's only.
  result = await client.call('moodix_create_object', { sources: ['PRISE 49'], model: 'trellis', quality: 1024 });
  assert.ok(result.isError);
  assert.match(client.text(result), /TRELLIS\.2/);
});

test('moodix_replace_character : qui remplacer et qui dessiner (Moodix 0.7.5)', async () => {
  moodix.seen.length = 0;
  const result = await client.call('moodix_replace_character', {
    source: 'PRISE 49',
    reference: '#ref3',
    prompt: 'The girl is replaced by the robot.',
    subject: ' girl, umbrella ',
    reference_subject: 'robot',
    dry_run: true,
  });
  assert.ok(!result.isError, client.text(result));
  const action = moodix.seen.find(item => item.path === '/api/tools/action' && !item.body.estimate);
  assert.equal(action.body.name, 'replace_character');
  assert.equal(action.body.arguments.subject, 'girl, umbrella');
  assert.equal(action.body.arguments.reference_subject, 'robot');
});

test('une vidéo qui part de la dernière image d’une prise, avec un jeton changé entre-temps', async () => {
  moodix.rotateToken();
  moodix.seen.length = 0;
  const result = await client.call('moodix_create_video', {
    prompt: 'Kevin panics.',
    model: 'pi h3',
    start_image: 'PRISE 49@last',
    duration: 5,
    format: 'portrait',
    camera: 'dolly_in',
    camera_speed: 'slow',
    width: 448,
    height: 768,
  });
  const text = client.text(result);
  assert.ok(!result.isError, text);
  const action = moodix.seen.find(item => item.path === '/api/tools/action' && item.body);
  assert.deepEqual(action.body.arguments.start_image, { output: VIDEO_RUN, conversation: CONVERSATION_OF_TAKES, frame: 'last' });
  assert.equal(action.body.arguments.workflow, 'pih3');
  assert.equal(action.body.arguments.format, '9:16');
  assert.equal(action.body.arguments.stage, 'final');
  assert.equal(action.body.arguments.camera, 'dolly_in');
  assert.equal(action.body.arguments.camera_speed, 'slow');
  assert.ok(action.body.arguments.intention);
  // A size other than the plan's is an edit of the proposal; a video runs only with the token revise gave back.
  assert.deepEqual(moodix.seen.find(item => item.path === '/api/tools/revise').body.edits, { width: 448, height: 768 });
  const execute = moodix.seen.find(item => item.path === '/api/tools/execute');
  assert.equal(execute.body.approvalToken, 'approval-2');
  assert.match(text, /Vidéo créée en 51 s/);
  assert.match(text, /5,17 s/);
  // Its own conversation is not created again.
  assert.equal(moodix.history.length, 1);
});

test('une référence du projet et un aperçu sans rien lancer', async () => {
  moodix.seen.length = 0;
  const refused = await client.call('moodix_create_image', { prompt: 'Kevin in a hat.', model: 'qwen', source: '#ref3', dry_run: true });
  assert.ok(refused.isError);
  assert.match(client.text(refused), /Qwen-Image-Edit refusé/);
  const result = await client.call('moodix_create_image', { prompt: 'Kevin in a hat.', model: 'qwen', source: '#ref3', qwen_demande: 'fais-le avec Qwen Edit', dry_run: true });
  const text = client.text(result);
  assert.ok(!result.isError, text);
  assert.match(text, /rien n’a été lancé/);
  const action = moodix.seen.find(item => item.path === '/api/tools/action' && !item.body.estimate);
  assert.deepEqual(action.body.arguments.source, { resource: 'res-3' });
  assert.equal(action.body.arguments.workflow, 'qwen');
  assert.ok(moodix.seen.some(item => item.path === '/api/tools/cancel'));
  assert.ok(!moodix.seen.some(item => item.path === '/api/tools/execute'));
});

test('Moodix occupé : une erreur lisible, rien de lancé', async () => {
  moodix.setBusy(true);
  const result = await client.call('moodix_create_image', { prompt: 'x', look: false });
  moodix.setBusy(false);
  assert.equal(result.isError, true);
  assert.match(client.text(result), /déjà en cours/);
});

test('une source inconnue et un projet inconnu sont dits clairement', async () => {
  let result = await client.call('moodix_create_video', { prompt: 'x', start_image: 'PRISE 999' });
  assert.equal(result.isError, true);
  assert.match(client.text(result), /PRISE 999 n’existe pas/);
  result = await client.call('moodix_library', { project: 'Inconnu' });
  assert.equal(result.isError, true);
  assert.match(client.text(result), /ANIMATION/);
});

test('la bibliothèque donne les prises et le chemin de leur fichier', async () => {
  const text = client.text(await client.call('moodix_library', {}));
  assert.match(text, /PRISE 49 · vidéo · pi H3 · 768×1344 · 5,17 s/);
  assert.match(text, /output[\\/]video[\\/]clip\.mp4/);
});

test('Moodix éteint : le MCP le dit et propose moodix_launch', async () => {
  const off = await connect({ env: { MOODIX_URL: 'http://127.0.0.1:9', MOODIX_DIR: folder, MOODIX_MCP_STATE: join(folder, 'other.json') } });
  try {
    const status = client.text(await off.call('moodix_status'));
    assert.match(status, /pas lancé/);
    const result = await off.call('moodix_create_image', { prompt: 'x' });
    assert.equal(result.isError, true);
    assert.match(client.text(result), /moodix_launch/);
  } finally {
    await off.close();
  }
});

test('un épisode = une conversation du projet, qui devient l’actuelle et reçoit les créations', async () => {
  const made = await client.call('moodix_conversations', {
    action: 'create',
    title: 'LE BOUTON — Épisode 2',
    brief: 'Kevin trouve un deuxième bouton.',
  });
  assert.ok(!made.isError, client.text(made));
  const episode = moodix.history.find(item => item.title === 'LE BOUTON — Épisode 2');
  assert.equal(episode.projectId, 'p-anim');
  assert.match(episode.messages[0].content, /Kevin trouve un deuxième bouton/);
  const result = await client.call('moodix_create_video', {
    prompt: 'Kevin finds a second button.',
    message: 'Plan 1 : Kevin découvre le deuxième bouton.',
    intention: 'Le premier plan de l’épisode 2.',
  });
  const text = client.text(result);
  assert.ok(!result.isError, text);
  assert.match(text, /conversation « LE BOUTON — Épisode 2 »/);
  const [, line, call, answer] = episode.messages;
  assert.match(line.content, /^Claude \(MCP\) · Vidéo : Kevin finds a second button\./);
  assert.equal(call.content, 'Plan 1 : Kevin découvre le deuxième bouton.');
  assert.equal(call.planned, true);
  assert.equal(answer.tool_call_id, call.tool_calls[0].id);
  const listed = client.text(await client.call('moodix_conversations', {}));
  assert.match(listed, /« LE BOUTON — Épisode 2 ».*← actuelle/);
});

test('un titre de conversation qui n’existe pas encore la crée', async () => {
  const result = await client.call('moodix_create_image', { prompt: 'Gilbert alone.', conversation: 'Épisode 3', look: false });
  assert.ok(!result.isError, client.text(result));
  const third = moodix.history.find(item => item.title === 'Épisode 3');
  assert.ok(third);
  assert.equal(third.messages.at(-1).role, 'tool');
  // The one named becomes the current one.
  assert.match(client.text(await client.call('moodix_status')), /conversation « Épisode 3 »/);
});

test('une création qui échoue ne laisse rien dans la conversation', async () => {
  const third = moodix.history.find(item => item.title === 'Épisode 3');
  const before = third.messages.length;
  moodix.setFail(true);
  const result = await client.call('moodix_create_image', { prompt: 'Broken.', look: false });
  moodix.setFail(false);
  assert.equal(result.isError, true);
  assert.match(client.text(result), /Mémoire vidéo insuffisante/);
  assert.equal(third.messages.length, before);
});

test('une conversation écrite entre-temps par Moodix est relue, jamais écrasée', async () => {
  const third = moodix.history.find(item => item.title === 'Épisode 3');
  third.messages.push({ role: 'user', content: 'Écrit dans Moodix pendant ce temps.' });
  moodix.staleNextSave();
  const result = await client.call('moodix_note', { text: 'Plan de l’épisode 3 : trois plans.' });
  assert.ok(!result.isError, client.text(result));
  assert.equal(third.messages.at(-2).content, 'Écrit dans Moodix pendant ce temps.');
  assert.equal(third.messages.at(-1).content, 'Plan de l’épisode 3 : trois plans.');
  assert.equal(third.messages.at(-1).role, 'assistant');
});

test('projets : créer (devient l’actuel), renommer, déplacer une conversation', async () => {
  let result = await client.call('moodix_projects', { create: 'LE BOUTON' });
  assert.match(client.text(result), /projet actuel/);
  const project = moodix.projectList.find(item => item.name === 'LE BOUTON');
  result = await client.call('moodix_conversations', { action: 'create', title: 'Épisode 1' });
  assert.equal(moodix.history.find(item => item.title === 'Épisode 1').projectId, project.id);
  result = await client.call('moodix_projects', { rename: 'LE BOUTON', name: 'LE BOUTON (série)' });
  assert.equal(project.name, 'LE BOUTON (série)');
  result = await client.call('moodix_conversations', { action: 'move', project: 'ANIMATION', conversation: 'Épisode 3', to_project: 'LE BOUTON (série)' });
  assert.ok(!result.isError, client.text(result));
  assert.equal(moodix.history.find(item => item.title === 'Épisode 3').projectId, project.id);
  const listed = client.text(await client.call('moodix_projects', {}));
  assert.match(listed, /LE BOUTON \(série\) · 2 conversations .*← projet actuel/);
});

test('les mouvements de caméra que le Studio grise sont refusés, avec quoi faire à la place', async () => {
  const before = moodix.seen.length;
  const result = await client.call('moodix_create_video', { prompt: 'x', camera: 'orbit_left' });
  assert.equal(result.isError, true);
  assert.match(client.text(result), /pas fiable.*moodix_refilm/s);
  assert.ok(!moodix.seen.slice(before).some(item => item.path === '/api/tools/action'));
});

test('lire une conversation : les mots de l’utilisateur entiers, les créations par leur PRISE', async () => {
  const episode = moodix.history.find(item => item.title === 'LE BOUTON — Épisode 2');
  episode.messages.push({ role: 'user', content: 'Toujours pi H3 en 768×1344, avec le LoRA ldr_toon.' });
  const text = client.text(await client.call('moodix_conversations', { action: 'read', project: 'ANIMATION', conversation: 'Épisode 2' }));
  assert.match(text, /UTILISATEUR : Toujours pi H3 en 768×1344, avec le LoRA ldr_toon\./);
  assert.match(text, /ASSISTANT : Plan 1 : Kevin découvre le deuxième bouton\. → create_video/);
  assert.match(text, /= PRISE 50 · pi H3 · 768×1344 · 5,17 s/);
  assert.match(text, /\(Claude \(MCP\) · Vidéo : Kevin finds a second button\./);
});

// ------------------------------------------------------------------ continuité (lib/continuity.mjs)

test('la bible : les personnages et le monde ajoutés mot pour mot, et la durée longue sans durée demandée', async () => {
  let result = await client.call('moodix_bible', { action: 'set', project: 'ANIMATION', name: 'Pico', description: 'a tiny round hedgehog with soft brown spikes, huge green eyes and a red scarf', refs: ['#ref3'] });
  assert.ok(!result.isError, client.text(result));
  await client.call('moodix_bible', { action: 'world', project: 'ANIMATION', world: 'stylized 3D animated film look, warm golden light' });
  assert.match(client.text(await client.call('moodix_bible', { project: 'ANIMATION' })), /Pico : a tiny round hedgehog.*#ref3/s);
  moodix.seen.length = 0;
  result = await client.call('moodix_create_video', { prompt: 'Pico sniffs a red chili.', project: 'ANIMATION', cast: ['pico'], start_image: 'PRISE 49@last' });
  assert.ok(!result.isError, client.text(result));
  const action = moodix.seen.find(item => item.path === '/api/tools/action' && item.body);
  const prompt = action.body.arguments.prompt;
  assert.match(prompt, /^Continuous shot: the action continues seamlessly/);
  assert.match(prompt, /Pico sniffs a red chili\. Characters, exactly as described: Pico: a tiny round hedgehog with soft brown spikes, huge green eyes and a red scarf\. Style and world: stylized 3D animated film look, warm golden light\.$/);
  assert.equal(action.body.arguments.duration, 7);
  // pi H3 takes no references: none sent.
  assert.equal(action.body.arguments.reference, undefined);
  // An unknown character is refused before anything is asked of Moodix.
  const before = moodix.seen.length;
  result = await client.call('moodix_create_video', { prompt: 'x', project: 'ANIMATION', cast: ['Bob'] });
  assert.equal(result.isError, true);
  assert.match(client.text(result), /Personnage inconnu.*Pico/s);
  assert.ok(!moodix.seen.slice(before).some(item => item.path === '/api/tools/action'));
});

test('moodix_defaults garde la durée longue de l’utilisateur', async () => {
  assert.match(client.text(await client.call('moodix_defaults', { video_seconds: 8 })), /8 s/);
  moodix.seen.length = 0;
  await client.call('moodix_create_video', { prompt: 'Pico runs.', project: 'ANIMATION' });
  assert.equal(moodix.seen.find(item => item.path === '/api/tools/action' && item.body).body.arguments.duration, 8);
  await client.call('moodix_defaults', { video_seconds: 7 });
});

const PIMENT = [
  { prompt: 'Pico sneaks toward the chili.' },
  { prompt: 'Pico grabs the chili.' },
  { prompt: 'Pico bites the chili.' },
  { prompt: 'Smoke pours out of his ears.', link: 'angle', angle: 'Extreme close-up on Pico’s face, same moment.' },
];

test('moodix_sequence plan : les étapes sans rien lancer, un nettoyage après les enchaînements, un nouvel angle', async () => {
  moodix.seen.length = 0;
  const result = await client.call('moodix_sequence', { project: 'ANIMATION', title: 'Le Piment', start: 'PRISE 49', cast: ['Pico'], reanchor_every: 1, shots: PIMENT });
  const text = client.text(result);
  assert.ok(!result.isError, text);
  assert.match(text, /Plan 1 · vidéo depuis l’image de départ/);
  assert.match(text, /Plan 3 · nettoyage de la dernière image du plan 2/);
  assert.match(text, /Plan 3 · vidéo depuis cette image nettoyée/);
  assert.match(text, /Plan 4 · nouvel angle du même instant/);
  assert.match(text, /Rien n’est lancé/);
  assert.ok(!moodix.seen.some(item => item.path === '/api/tools/execute'));
  // A change of angle without its words is refused.
  const bad = await client.call('moodix_sequence', { project: 'ANIMATION', start: 'PRISE 49', shots: [{ prompt: 'a' }, { prompt: 'b', link: 'angle' }] });
  assert.equal(bad.isError, true);
  assert.match(client.text(bad), /changement d’angle/);
});

test('moodix_sequence run : chaque plan part de la dernière image du précédent, puis les plans du montage sans saccade', async () => {
  moodix.seen.length = 0;
  const result = await client.call('moodix_sequence', { action: 'run', project: 'ANIMATION', title: 'Le Piment', start: 'PRISE 49', cast: ['Pico'], reanchor_every: 1, shots: PIMENT });
  assert.ok(!result.isError, client.text(result));
  assert.match(client.text(result), /arrière-plan/);
  let text = '';
  for (let tries = 0; tries < 80; tries++) {
    text = client.text(await client.call('moodix_sequence', { action: 'status' }));
    if (!/· running/.test(text)) break;
    await new Promise(done => setTimeout(done, 500));
  }
  assert.match(text, /✅ Séquence « Le Piment »/, text);
  const actions = moodix.seen.filter(item => item.path === '/api/tools/action' && !item.body.estimate).map(item => item.body);
  assert.deepEqual(actions.map(item => item.name), ['create_video', 'create_video', 'upscale', 'create_video', 'create_image', 'create_video']);
  // Plan 1 from the start take, a video: its last frame.
  assert.deepEqual(actions[0].arguments.start_image, { output: VIDEO_RUN, conversation: CONVERSATION_OF_TAKES, frame: 'last' });
  assert.equal(actions[0].arguments.duration, 7);
  assert.doesNotMatch(actions[0].arguments.prompt, /Continuous shot/);
  // Plan 2 from the last frame of plan 1, going on with the action.
  assert.deepEqual(actions[1].arguments.start_image, { output: 'run-new', conversation: actions[1].conversationId, frame: 'last' });
  assert.match(actions[1].arguments.prompt, /^Continuous shot/);
  // The last frame of plan 2 restored at the same size, then plan 3 from it, going on with the action.
  assert.equal(actions[2].arguments.source.frame, 'last');
  assert.equal(actions[2].arguments.source.output, 'run-new');
  assert.equal(actions[2].arguments.scale, 1);
  assert.deepEqual(actions[3].arguments.start_image, { output: 'run-new', conversation: actions[3].conversationId });
  assert.match(actions[3].arguments.prompt, /^Continuous shot/);
  // The new angle: the last frame of plan 3 edited with Pico's reference, then animated.
  assert.equal(actions[4].arguments.workflow, 'qwen');
  assert.equal(actions[4].arguments.source.frame, 'last');
  assert.deepEqual(actions[4].arguments.reference, [{ resource: 'res-3' }]);
  assert.match(actions[4].arguments.prompt, /Extreme close-up on Pico’s face.*Characters, exactly as described: Pico/);
  assert.doesNotMatch(actions[5].arguments.prompt, /Continuous shot/);
  // The plans of the edit: those that go on from a frame lose it.
  assert.match(text, /\[\{"take":"PRISE 50"\},\{"take":"PRISE 50","from":0\.042\},\{"take":"PRISE 50","from":0\.042\},\{"take":"PRISE 50"\}\]/);
});


test('une version de modèle pour une seule création : MiniMax « de base », puis Omni remise', async () => {
  moodix.switches.length = 0;
  let text = client.text(await client.call('moodix_model_version', { model: 'minimax' }));
  assert.match(text, /● Omni/);
  assert.match(text, /○ De base \(complète, 20 étapes/);
  const result = await client.call('moodix_create_video', { prompt: 'Pico bites the chili.', project: 'ANIMATION', model: 'minimax_h3', version: '20 étapes', references: ['#ref3'] });
  text = client.text(result);
  assert.ok(!result.isError, text);
  assert.deepEqual(moodix.switches.map(item => item.path), ['C:/models/minimax_h3_fl2va.safetensors', 'C:/models/fasth3_omniref_8step.safetensors']);
  assert.equal(moodix.switches[0].workflowId, 'mmx');
  assert.equal(moodix.usedVersion(), 'C:/models/fasth3_omniref_8step.safetensors');
  assert.match(text, /Version « De base » utilisée pour cette création, puis « Omni » remise/);
  // A version that is none is refused, with those there are.
  const bad = await client.call('moodix_create_video', { prompt: 'x', project: 'ANIMATION', model: 'minimax_h3', version: 'ultra' });
  assert.equal(bad.isError, true);
  assert.match(client.text(bad), /Versions : Omni \(rapide, distillée\), De base \(complète, 20 étapes\)/);
  // moodix_model_version use: for good.
  moodix.switches.length = 0;
  text = client.text(await client.call('moodix_model_version', { model: 'minimax', use: 'de base' }));
  assert.match(text, /● De base/);
  await client.call('moodix_model_version', { model: 'minimax', use: 'omni' });
  assert.equal(moodix.usedVersion(), 'C:/models/fasth3_omniref_8step.safetensors');
});


test('moodix_create_video minimax : le prompt au format officiel, les images des sujets en références', async () => {
  moodix.seen.length = 0;
  const result = await client.call('moodix_create_video', {
    project: 'ANIMATION',
    model: 'minimax_h3',
    minimax: {
      subjects: [{ image: '#ref3', is: 'Pico, the tiny round baby hedgehog' }],
      summary: 'The target video shows <Subject 1> waving.',
      shots: [{ text: '3D CG. A static medium shot of <Subject 1> waving.' }],
    },
  });
  assert.ok(!result.isError, client.text(result));
  const action = moodix.seen.find(item => item.path === '/api/tools/action' && item.body);
  assert.match(action.body.arguments.prompt, /^subject_definitions:\n<Subject 1> is Pico, the tiny round baby hedgehog in <Picture 1>\./);
  assert.deepEqual(action.body.arguments.reference, [{ resource: 'res-3' }]);
  const none = await client.call('moodix_create_video', { project: 'ANIMATION' });
  assert.equal(none.isError, true);
  assert.match(client.text(none), /Il faut prompt, ou minimax/);
});

test('moodix_file : deux créations données d’un coup, faites l’une après l’autre sans attendre', async () => {
  const before = moodix.seen.filter(item => item.path === '/api/tools/execute').length;
  const added = await client.call('moodix_file', {
    action: 'ajouter',
    creations: [
      { outil: 'moodix_create_image', args: { prompt: 'File one.', look: false }, label: 'Plan 1' },
      { outil: 'moodix_create_image', args: { prompt: 'File two.', look: false }, label: 'Plan 2' },
    ],
  });
  assert.ok(!added.isError, client.text(added));
  assert.match(client.text(added), /Plan 1/);
  let text = '';
  for (let i = 0; i < 100; i++) {
    text = client.text(await client.call('moodix_file', { action: 'voir' }));
    if ((text.match(/\[faite\]/g) ?? []).length === 2) break;
    await new Promise(done => setTimeout(done, 100));
  }
  assert.equal((text.match(/\[faite\]/g) ?? []).length, 2, text);
  assert.match(text, /PRISE/);
  assert.equal(moodix.seen.filter(item => item.path === '/api/tools/execute').length, before + 2);
  const refused = await client.call('moodix_file', { action: 'ajouter', creations: [{ outil: 'moodix_cancel', args: {} }] });
  assert.equal(refused.isError, true);
});

test('garde-fou : une création One Piece envoyée vers Attack on Titan est rangée dans One Piece', async () => {
  const at = new Date().toISOString();
  moodix.history.push(
    { id: '11111111-1111-4111-8111-111111111111', projectId: 'p-anim', title: 'One Piece — La mort d’Ace', messages: [], revision: 1, updatedAt: at },
    { id: '22222222-2222-4222-8222-222222222222', projectId: 'p-anim', title: 'ATTACK ON TITAN — Le mur tombe (réfs animé)', messages: [], revision: 1, updatedAt: at },
  );
  const result = await client.call('moodix_create_image', {
    prompt: 'Portgas D. Ace from One Piece roars, flames around him.',
    project: 'ANIMATION',
    conversation: '22222222-2222-4222-8222-222222222222',
    look: false,
  });
  const text = client.text(result);
  assert.ok(!result.isError, text);
  const action = moodix.seen.filter(item => item.path === '/api/tools/action').at(-1);
  assert.equal(action.body.conversationId, '11111111-1111-4111-8111-111111111111');
  assert.match(text, /Rangée dans « One Piece — La mort d’Ace »/);
  // Sans univers nommé, la conversation demandée est gardée.
  const plain = await client.call('moodix_create_image', {
    prompt: 'A titan wall at dawn.',
    project: 'ANIMATION',
    conversation: '22222222-2222-4222-8222-222222222222',
    look: false,
  });
  assert.ok(!plain.isError, client.text(plain));
  assert.equal(moodix.seen.filter(item => item.path === '/api/tools/action').at(-1).body.conversationId, '22222222-2222-4222-8222-222222222222');
});

test('0.7.232 : un prompt court réécrit par Moodix est dit, un long ne l’est pas', async () => {
  const say = async (prompt, more = {}) => client.text(await client.call('moodix_create_image', { prompt, project: 'ANIMATION', ...more }));
  assert.match(await say('A red mug.', { dry_run: true }), /Prompt court.*réécrire/);
  assert.doesNotMatch(await say('A red ceramic mug on a wooden table. '.repeat(5), { dry_run: true }), /Prompt court/);
  moodix.setExpanded('A detailed red ceramic mug.');
  try {
    assert.match(await say('A red mug.'), /réécrit par Moodix : A detailed red ceramic mug\./);
  } finally {
    moodix.setExpanded('');
  }
});

test('0.7.232 : une reprise part du prompt vraiment utilisé', async () => {
  const before = { width: 768, height: 1344, seed: 7 };
  const run = {
    ...moodix.takes[0], id: '99999999-9999-4999-8999-999999999999', mediaType: 'image', workflowName: 'Krea 2', prompt: 'A hill.', parameters: before,
    outputs: [{ take: 48, source: { filename: 'hill.png', subfolder: 'image', type: 'output' } }],
  };
  moodix.takes.push(run);
  const take = 48;
  const again = async () => client.text(await client.call('moodix_reprendre', { depuis: `PRISE ${take}`, ajout: 'Rain.', project: 'ANIMATION', dry_run: true }));
  try {
    run.parameters = { ...before, expanded_prompt: 'Long words of Moodix. '.repeat(10).trim() };
    const text = await again();
    assert.match(text, /Nouveau prompt : Long words of Moodix/);
    assert.doesNotMatch(text, /Attention : ce prompt/);
    run.parameters = before;
    assert.match(await again(), /Attention : ce prompt fait moins de 140/);
  } finally {
    moodix.takes.splice(moodix.takes.indexOf(run), 1);
  }
});

test('0.7.232 : la file de Moodix et une nouvelle version se voient, la file de Claude attend', async () => {
  moodix.setFile({ pause: false, max: 20, elements: [{ id: 'f1', etat: 'attend', workflowName: 'pi H3', prompt: 'A fox runs.' }] });
  moodix.setUpdate({ available: true, version: '0.7.300' });
  try {
    const status = client.text(await client.call('moodix_status', {}));
    assert.match(status, /Nouvelle version de Moodix : 0\.7\.300/);
    assert.match(status, /\[en attente\] pi H3 : A fox runs\./);
    const before = moodix.seen.length;
    await client.call('moodix_file', { action: 'ajouter', creations: [{ outil: 'moodix_create_image', args: { prompt: 'A hill.', project: 'ANIMATION' }, label: 'colline' }] });
    await new Promise(done => setTimeout(done, 400));
    const seen = client.text(await client.call('moodix_file', { action: 'voir' }));
    assert.match(seen, /colline.*attend la file de Moodix/);
    assert.match(seen, /File de Moodix \(Studio, Chat\) : 1/);
    assert.ok(!moodix.seen.slice(before).some(item => item.path === '/api/tools/action'));
    const id = Number(seen.match(/#(\d+) \[en cours\] colline/)[1]);
    await client.call('moodix_file', { action: 'retirer', id });
  } finally {
    moodix.setFile({ pause: false, max: 20, elements: [] });
    moodix.setUpdate({ available: false });
  }
});

test('0.7.288 : une création arrêtée dit où elle en était', async () => {
  moodix.setStopped(true);
  try {
    const result = await client.call('moodix_create_image', { prompt: 'A hill.', project: 'ANIMATION' });
    assert.ok(result.isError);
    assert.match(client.text(result), /Génération arrêtée à 42 %\./);
    assert.match(client.text(await client.call('moodix_job', {})), /arrêtée à 42 %/);
  } finally {
    moodix.setStopped(false);
  }
});

test('0.7.288 : lire une conversation montre ses maquettes HTML, et marche sans elles', async () => {
  const read = async () => {
    const result = await client.call('moodix_conversations', { action: 'read', project: 'ANIMATION', conversation: moodix.history.find(item => item.projectId === 'p-anim').id });
    assert.ok(!result.isError, client.text(result));
    return client.text(result);
  };
  assert.doesNotMatch(await read(), /Maquettes HTML/);
  const page = { nom: 'site.html', chemin: 'C:\\\\site.html', largeur: 1280, hauteur: 800 };
  moodix.setMockups([{ ...page, numero: 1, version: 1, actuelle: false }, { ...page, numero: 2, version: 2, actuelle: true }]);
  try {
    const text = await read();
    assert.match(text, /site\.html · version 2 · 1280×800/);
    assert.doesNotMatch(text, /version 1 /);
  } finally {
    moodix.setMockups(null);
  }
});
