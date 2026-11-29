/**
 * The MCP against the Moodix that runs on this computer.
 *
 *   node scripts/smoke.mjs                 read only: status, models, projects, library, a look at the last take
 *   node scripts/smoke.mjs --image         + one small Krea 2 image (a few seconds of GPU), in the project Conversations
 *   node scripts/smoke.mjs --video         + one pi H3 draft of 5 s (about a minute of GPU)
 *   node scripts/smoke.mjs --project=NAME  the project to read (and to create in)
 *
 * It never starts anything while Moodix is already generating.
 */
import { connect } from './client.mjs';

const flags = new Set(process.argv.slice(2).filter(arg => !arg.includes('=')));
const project = (process.argv.find(arg => arg.startsWith('--project=')) ?? '').slice('--project='.length) || 'inbox';
const client = await connect({
  onProgress: ({ progress, message }) => process.stdout.write(`\r  … ${Math.round(progress)} % ${message ?? ''}`.padEnd(70)),
});
const step = async (title, name, args, options) => {
  const started = Date.now();
  const result = await client.call(name, args, options);
  const images = (result.content ?? []).filter(part => part.type === 'image');
  console.log(`\n=== ${title} (${name}, ${Date.now() - started} ms)${result.isError ? ' — ERREUR' : ''}`);
  console.log(client.text(result));
  if (images.length) console.log(`[${images.length} image(s) jointe(s) : ${images.map(image => `${image.mimeType} ${Math.round((image.data.length * 3) / 4 / 1024)} Ko`).join(', ')}]`);
  return result;
};
let failed = false;
try {
  console.log(`MCP ${client.init.serverInfo.name} ${client.init.serverInfo.version} · protocole ${client.init.protocolVersion}`);
  const tools = (await client.request('tools/list')).result.tools;
  console.log(`${tools.length} outils : ${tools.map(tool => tool.name).join(', ')}`);
  const status = await step('État', 'moodix_status', {});
  failed ||= status.isError;
  failed ||= (await step('Modèles vidéo', 'moodix_models', { verb: 'create_video' })).isError;
  failed ||= (await step('Projets', 'moodix_projects', {})).isError;
  failed ||= (await step('Prises', 'moodix_library', { project, limit: 3 })).isError;
  const library = client.text(await client.call('moodix_library', { project, limit: 1 }));
  const last = /PRISE (\d+)/.exec(library)?.[1];
  if (last) failed ||= (await step(`Regarder la PRISE ${last}`, 'moodix_look', { project, source: `PRISE ${last}`, frames: 6 })).isError;
  const busy = /En cours :/.test(client.text(status));
  if ((flags.has('--image') || flags.has('--video')) && busy) console.log('\nMoodix génère déjà : aucun test de génération lancé.');
  else {
    if (flags.has('--image')) {
      failed ||= (await step('Aperçu sans lancer', 'moodix_create_image', {
        project,
        prompt: 'A small glossy red cartoon button on a yellow retro console, soft studio light, stylized 3D render.',
        format: '1:1',
        dry_run: true,
      })).isError;
      failed ||= (await step('Image Krea 2', 'moodix_create_image', {
        project,
        prompt: 'A small glossy red cartoon button on a yellow retro console, soft studio light, stylized 3D render, plain teal background.',
        width: 768,
        height: 768,
      }, { progress: true })).isError;
    }
    if (flags.has('--video')) {
      failed ||= (await step('Vidéo pi H3 (brouillon)', 'moodix_create_video', {
        project,
        model: 'pi_h3',
        quality: 'draft',
        duration: 5,
        prompt:
          'A glossy red cartoon button sits on a yellow retro console in a teal bunker room. A white-gloved cartoon hand slowly presses it, the button clicks down and glows turquoise. The camera holds a steady medium close-up. Stylized 3D cartoon render with soft warm light. A mechanical click, then a short electric hum.',
        look: true,
      }, { progress: true })).isError;
    }
  }
} finally {
  await client.close();
}
console.log(failed ? '\nÉCHEC' : '\nOK');
process.exit(failed ? 1 : 0);
