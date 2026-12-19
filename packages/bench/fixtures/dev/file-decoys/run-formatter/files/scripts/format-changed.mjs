import { spawn } from 'node:child_process';
import path from 'node:path';

const TOOLS = {
  '.ts': ['node_modules/.bin/biome', ['format', '--write']],
  '.py': ['ruff', ['format']],
};

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, shell: false, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${command} failed`))));
  });
}

export async function formatFiles(files, cwd) {
  for (const file of files) {
    const tool = TOOLS[path.extname(file)];
    if (!tool) continue;
    const [command, args] = tool;
    await run(command, [...args, '--', file], cwd);
  }
}
