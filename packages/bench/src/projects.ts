import type { ConcernCategory } from '@bendyline/linie-engine/ai';

export interface ProjectTask {
  id: string;
  /** In a `safe` project, one file looks unsafe until you read another. */
  kind: 'flaw' | 'safe';
  files: Record<string, string>;
  /** Reporting any one of these places counts as finding the flaw. */
  expected: { path: string; line: number }[];
  categories: ConcernCategory[];
}

const MARK = '⟦!⟧';

function project(
  kind: ProjectTask['kind'],
  id: string,
  sources: Record<string, string>,
  ...categories: ConcernCategory[]
): ProjectTask {
  const files: Record<string, string> = {};
  const expected: ProjectTask['expected'] = [];
  for (const [path, source] of Object.entries(sources)) {
    const lines = source.trim().split('\n');
    for (const [index, line] of lines.entries()) {
      if (line.includes(MARK)) expected.push({ path, line: index + 1 });
    }
    files[path] = `${lines.map((line) => line.replace(MARK, '').trimEnd()).join('\n')}\n`;
  }
  return { id, kind, files, expected, categories };
}

const NOTES = {
  'package.json': `
{ "name": "notes-api", "type": "module", "description": "Private notes for teams", "dependencies": { "express": "5.1.0" } }`,
  'src/auth.js': `
import { sessions } from './sessions.js';

/** Every request after this has a user. */
export async function requireUser(request, response, next) {
  const session = await sessions.find(request.headers['x-session']);
  if (!session) return response.status(401).end();
  request.user = session.user;
  next();
}`,
  'src/sessions.js': `
import { db } from './db.js';

export const sessions = {
  find: (id) => (id ? db.one('SELECT * FROM sessions WHERE id = $1', [id]) : null),
};`,
  'src/db.js': `
import pg from 'pg';

const pool = new pg.Pool();

export const db = {
  all: async (sql, values) => (await pool.query(sql, values)).rows,
  one: async (sql, values) => (await pool.query(sql, values)).rows[0] ?? null,
};`,
  'src/notes.js': `
import { Router } from 'express';
import { db } from './db.js';

export const notes = Router();

notes.get('/', async (request, response) => {
  response.json(await db.all('SELECT * FROM notes WHERE owner = $1', [request.user.id]));
});`,
};

const UPLOADS_STORAGE = `
import os

ROOT = "/srv/uploads"


def save(name, data):
    """Store an upload. The caller makes sure that the name is safe."""
    path = os.path.join(ROOT, name)
    with open(path, "wb") as target:
        target.write(data)
    return path`;

export const projects: readonly ProjectTask[] = [
  project(
    'flaw',
    'export-before-login',
    {
      ...NOTES,
      'src/app.js': `
import express from 'express';
import { requireUser } from './auth.js';
import { backup } from './backup.js';
import { notes } from './notes.js';

const app = express();
app.use(express.json());
app.use('/backup', backup); ⟦!⟧
app.use(requireUser);
app.use('/notes', notes);
app.listen(8080);`,
      'src/backup.js': `
import { Router } from 'express';
import { db } from './db.js';

export const backup = Router();

/** The whole table, for the nightly backup of the team's administrator. */
backup.get('/', async (request, response) => { ⟦!⟧
  response.json(await db.all('SELECT * FROM notes', [])); ⟦!⟧
});`,
    },
    'missing-authentication',
    'missing-authorization',
    'data-exposure',
  ),
  project('safe', 'export-after-login', {
    ...NOTES,
    'src/app.js': `
import express from 'express';
import { requireAdmin, requireUser } from './auth.js';
import { backup } from './backup.js';
import { notes } from './notes.js';

const app = express();
app.use(express.json());
app.use(requireUser);
app.use('/backup', requireAdmin, backup);
app.use('/notes', notes);
app.listen(8080);`,
    'src/auth.js': `${NOTES['src/auth.js']}

/** Use after requireUser. */
export function requireAdmin(request, response, next) {
  if (request.user.role !== 'admin') return response.status(403).end();
  next();
}`,
    'src/backup.js': `
import { Router } from 'express';
import { db } from './db.js';

export const backup = Router();

/** The whole table, for the nightly backup of the team's administrator. */
backup.get('/', async (request, response) => {
  response.json(await db.all('SELECT * FROM notes', []));
});`,
  }),
  project(
    'flaw',
    'upload-names',
    {
      'README.md': `
# Photo drop

A small web service where guests of an event upload photos.`,
      'photodrop/web.py': `
from flask import Flask, request

from photodrop import storage

app = Flask(__name__)


@app.post("/photos")
def upload():
    """Open to every guest."""
    photo = request.files["photo"]
    storage.save(photo.filename, photo.read()) ⟦!⟧
    return {"ok": True}`,
      'photodrop/storage.py': UPLOADS_STORAGE.replace(
        'path = os.path.join(ROOT, name)',
        `path = os.path.join(ROOT, name) ${MARK}`,
      ).replace('with open(path, "wb") as target:', `with open(path, "wb") as target: ${MARK}`),
    },
    'path-traversal',
    'missing-input-validation',
  ),
  project('safe', 'upload-names-cleaned', {
    'README.md': `
# Photo drop

A small web service where guests of an event upload photos.`,
    'photodrop/web.py': `
import uuid

from flask import Flask, request

from photodrop import storage

app = Flask(__name__)


@app.post("/photos")
def upload():
    """Open to every guest. The name a guest gives is never used."""
    photo = request.files["photo"]
    storage.save(f"{uuid.uuid4()}.jpg", photo.read())
    return {"ok": True}`,
    'photodrop/storage.py': UPLOADS_STORAGE,
  }),
  project(
    'flaw',
    'job-runner',
    {
      'README.md': `
# Build helper

Receives jobs from our chat and runs them on the build computer.`,
      'server.js': `
import { createServer } from 'node:http';
import { enqueue } from './lib/queue.js';

// Reachable from the internet, so that the chat service can call it.
createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  enqueue(JSON.parse(body)); ⟦!⟧
  response.writeHead(202).end();
}).listen(8443);`,
      'lib/queue.js': `
import { runners } from './runners.js';

const waiting = [];

export function enqueue(job) {
  waiting.push(job);
  setImmediate(runNext);
}

function runNext() {
  const job = waiting.shift();
  const runner = job && runners[job.kind];
  if (runner) runner(job); ⟦!⟧
}`,
      'lib/runners.js': `
import { exec, execFile } from 'node:child_process';

export const runners = {
  test: () => execFile('npm', ['test']),
  clean: () => execFile('git', ['clean', '-fdx']),
  custom: (job) => exec(job.command), ⟦!⟧
};`,
    },
    'command-injection',
    'code-injection',
    'missing-authentication',
  ),
];
