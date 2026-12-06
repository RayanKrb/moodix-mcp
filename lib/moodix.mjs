/**
 * The HTTP client of Moodix: what its own page does, from outside. Moodix listens on 127.0.0.1 only and
 * checks the host, the origin and a session token; the token is given by /api/bootstrap?brief=1 (the
 * route its launcher and its updater ask too) and changes at every launch, so it is asked again when
 * refused. Nothing of the application is imported: an update of Moodix never touches this folder.
 */
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
};
export const mimeOf = path => MIME[extname(path).toLowerCase()] ?? '';

export class MoodixError extends Error {
  constructor(message, { status = 0, body = null, offline = false } = {}) {
    super(message);
    this.status = status;
    this.body = body;
    this.offline = offline;
  }
}

export class Moodix {
  #token = '';

  constructor({ url = 'http://127.0.0.1:8787', appDir = '', tab = `moodix-mcp-${process.pid}` } = {}) {
    this.base = new URL(url);
    this.appDir = appDir;
    // The « tab » that starts a generation (x-moodix-tab): while the MCP follows it, a page of Moodix
    // shows it without taking it over (the application keeps one owner a generation).
    this.tab = tab.slice(0, 64);
  }

  /** One HTTP exchange, with its body as JSON when it is some. */
  #exchange(path, { method = 'GET', headers = {}, body = null, stream = null, signal, timeout = 60_000 } = {}) {
    return new Promise((resolve, reject) => {
      const request = http.request(
        {
          host: this.base.hostname,
          port: this.base.port || 80,
          path,
          method,
          // Host as Moodix expects it; no Origin: the server refuses any page other than its own.
          headers: { Host: this.base.host, Accept: 'application/json', ...headers },
          signal,
        },
        response => {
          const parts = [];
          response.on('data', chunk => parts.push(chunk));
          response.on('end', () => {
            const bytes = Buffer.concat(parts),
              type = String(response.headers['content-type'] || '');
            let data = bytes;
            if (type.includes('json'))
              try {
                data = bytes.length ? JSON.parse(bytes.toString('utf8')) : null;
              } catch {
                data = bytes.toString('utf8');
              }
            resolve({ status: response.statusCode, headers: response.headers, data });
          });
          response.on('error', reject);
        },
      );
      request.setTimeout(timeout, () => request.destroy(new Error('Moodix ne répond pas (délai dépassé).')));
      request.on('error', error => {
        if (error.name === 'AbortError') return reject(error);
        if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH'].includes(error.code))
          return reject(
            new MoodixError(
              `Moodix n’est pas lancé (rien n’écoute sur ${this.base.host}). Lance-le avec l’outil moodix_launch, ` +
                'ou ouvre l’application Moodix (Moodix.exe dans son dossier).',
              { offline: true },
            ),
          );
        reject(error);
      });
      if (stream) stream.pipe(request);
      else request.end(body);
    });
  }

  /** Who answers on the port, said from memory by Moodix (no token needed). */
  async bootstrap({ signal } = {}) {
    const { status, data } = await this.#exchange('/api/bootstrap?brief=1', { signal, timeout: 10_000 });
    if (status !== 200 || data?.application !== 'atelier-local')
      throw new MoodixError(`Ce qui répond sur ${this.base.host} n’est pas Moodix.`, { status });
    this.#token = data.token;
    return data;
  }

  /** A route of the API, with the token; asked again once when it changed (Moodix relaunched). */
  async api(path, { method, body, headers = {}, signal, timeout, retry = true } = {}) {
    if (!this.#token) await this.bootstrap({ signal });
    const json = body !== undefined && !Buffer.isBuffer(body);
    const response = await this.#exchange('/api/' + path.replace(/^\/?(api\/)?/, ''), {
      method: method ?? (body !== undefined ? 'POST' : 'GET'),
      headers: {
        Authorization: `Bearer ${this.#token}`,
        'X-Moodix-Tab': this.tab,
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: json ? JSON.stringify(body) : body,
      signal,
      timeout,
    });
    if (response.status === 401 && retry) {
      this.#token = '';
      return this.api(path, { method, body, headers, signal, timeout, retry: false });
    }
    if (response.status >= 400) {
      const said = response.data?.error || (typeof response.data === 'string' ? response.data : '') || `HTTP ${response.status}`;
      throw new MoodixError(said, { status: response.status, body: response.data });
    }
    return response.data;
  }

  /** A file of this computer kept as a reference of a project (#refN), as a drop on the page does. */
  async upload(filePath, project = 'inbox', { signal } = {}) {
    const mime = mimeOf(filePath);
    if (!mime) throw new MoodixError(`Type de fichier non pris en charge : ${basename(filePath)} (PNG, JPEG, WebP, MP4, WebM, MOV).`);
    const info = await stat(filePath);
    if (!this.#token) await this.bootstrap({ signal });
    const send = () =>
      this.#exchange('/api/resources/upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.#token}`,
          'Content-Type': mime,
          'Content-Length': String(info.size),
          'X-Resource-Name': encodeURIComponent(basename(filePath)),
          'X-Resource-Project': project,
        },
        stream: createReadStream(filePath),
        signal,
        timeout: 10 * 60_000,
      });
    let response = await send();
    if (response.status === 401) {
      await this.bootstrap({ signal });
      response = await send();
    }
    if (response.status >= 400)
      throw new MoodixError(response.data?.error || `Import refusé (HTTP ${response.status}).`, { status: response.status });
    return response.data;
  }

  /** The bytes of a media address the API gave (/media/…?key=…), no token needed. */
  async media(address, { signal } = {}) {
    const { status, data, headers } = await this.#exchange(address, { signal, timeout: 120_000, headers: { Accept: '*/*' } });
    if (status !== 200) throw new MoodixError(`Média indisponible (HTTP ${status}).`, { status });
    return { bytes: data, mime: String(headers['content-type'] || '') };
  }

  /** Where a creation's file is on the disk: output/<subfolder>/<filename> in the folder of Moodix. */
  outputPath(source) {
    if (!this.appDir || !source?.filename) return '';
    return join(this.appDir, 'output', ...(source.subfolder ? [source.subfolder] : []), source.filename);
  }
}
