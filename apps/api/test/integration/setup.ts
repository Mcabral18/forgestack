import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Locally, load the repository's .env (CI provides variables directly).
const envFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

for (const name of ['DATABASE_URL', 'MIGRATOR_DATABASE_URL', 'REDIS_URL', 'APP_ORIGIN']) {
  if (!process.env[name]) {
    throw new Error(
      `${name} is not set. Start the stack (docker compose up -d), run migrations (pnpm db:migrate) and create .env from .env.example.`,
    );
  }
}
