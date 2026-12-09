import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const apiRoot = fileURLToPath(new URL('../..', import.meta.url));

/** Starts src/server.ts in a child process (TypeScript via tsx, shared package from source). */
function startServer(env: Record<string, string>) {
  const child = spawn(
    process.execPath,
    ['--conditions=@forgestack/source', '--import', 'tsx', 'src/server.ts'],
    {
      cwd: apiRoot,
      // Isolated environment: nothing inherited except what Node needs to run.
      env: { PATH: process.env['PATH'] ?? '', SystemRoot: process.env['SystemRoot'] ?? '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
  return { child, exited, output: () => output };
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const unreachableInfra = {
  NODE_ENV: 'production',
  LOG_LEVEL: 'info',
  PORT: '0',
  APP_ORIGIN: 'http://localhost:5173',
  DATABASE_URL: 'postgres://app:pw@127.0.0.1:1/forgestack',
  REDIS_URL: 'redis://app:pw@127.0.0.1:1/0',
};

describe('server process', () => {
  it('exits with code 1 and a readable message when the environment is invalid', async () => {
    const server = startServer({
      ...unreachableInfra,
      DATABASE_URL: 'mysql://user:leaked-secret@host/db',
    });
    const code = await server.exited;
    expect(code).toBe(1);
    expect(server.output()).toContain('DATABASE_URL: is invalid');
    expect(server.output()).not.toContain('leaked-secret');
    expect(server.output()).not.toMatch(/\n\s+at /); // no stack trace
  });

  // Windows cannot deliver SIGTERM to a child process; CI (Linux) runs this test.
  it.skipIf(process.platform === 'win32')(
    'shuts down gracefully with exit code 0 on SIGTERM',
    async () => {
      const server = startServer(unreachableInfra);
      await waitFor(() => server.output().includes('Server listening'), 15_000);
      server.child.kill('SIGTERM');
      const code = await server.exited;
      expect(code).toBe(0);
      expect(server.output()).toContain('Shutdown complete');
    },
  );
});
