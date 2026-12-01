import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, open, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));

test('новая сборка заменяет файл целиком и не меняет уже открытый читателем файл', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'happ-build-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  for (const name of ['src', 'scripts', 'data', 'package.json']) {
    await cp(join(root, name), join(directory, name), { recursive: true });
  }
  await symlink(join(root, 'node_modules'), join(directory, 'node_modules'), 'junction');
  const output = join(directory, 'index.html');
  const previous = '<!doctype html><title>Previous build</title>';
  await writeFile(output, previous);
  const reader = await open(output, 'r');

  try {
    await execute(process.execPath, ['scripts/build.mjs'], { cwd: directory, timeout: 30_000 });
    assert.equal(await reader.readFile('utf8'), previous);
    const updated = await readFile(output, 'utf8');
    assert.ok(updated.startsWith('<!doctype html>'));
    assert.ok(updated.includes('<title>Happ Decoder</title>'));
    assert.deepEqual((await readdir(directory)).sort(), ['data', 'index.html', 'node_modules', 'package.json', 'scripts', 'src']);
  } finally {
    await reader.close();
  }
});
