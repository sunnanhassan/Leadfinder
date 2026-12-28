// Settings for the LOCAL Supabase stack.
//   npm run db:env                 prints PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY and DB_LOCAL_URL
//   npm run db:env -- --write      writes .env.local (those three) and .dev.vars (the service key for the dev server)
//   npm run db:env -- --ci         prints everything the E2E job needs, for `>> $GITHUB_ENV`
// Only local development keys are involved. Never run this against a hosted project.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const raw = execFileSync('npx', ['supabase', 'status', '-o', 'env'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
const status = Object.fromEntries(
  raw
    .split(/\r?\n/)
    .map((line) => line.match(/^([A-Z0-9_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]])
);
for (const key of ['API_URL', 'ANON_KEY', 'DB_URL', 'SERVICE_ROLE_KEY']) {
  if (!status[key]) {
    console.error(`local-env: ${key} missing from "supabase status". Is the local stack running? Try: npx supabase start`);
    process.exit(1);
  }
}
const publicLines = [`PUBLIC_SUPABASE_URL=${status.API_URL}`, `PUBLIC_SUPABASE_ANON_KEY=${status.ANON_KEY}`, `DB_LOCAL_URL=${status.DB_URL}`];

if (process.argv.includes('--write')) {
  writeFileSync('.env.local', publicLines.join('\n') + '\n');
  // The dev server (workerd) reads secrets from .dev.vars, not .env.local.
  writeFileSync('.dev.vars', `SUPABASE_SERVICE_ROLE_KEY=${status.SERVICE_ROLE_KEY}\nPROVIDER=fake\n`);
  console.log('Wrote .env.local and .dev.vars with local Supabase settings.');
} else if (process.argv.includes('--ci')) {
  // The dev server only sees these when CLOUDFLARE_INCLUDE_PROCESS_ENV is set.
  console.log([...publicLines, `SUPABASE_SERVICE_ROLE_KEY=${status.SERVICE_ROLE_KEY}`, 'CLOUDFLARE_INCLUDE_PROCESS_ENV=true', 'PROVIDER=fake'].join('\n'));
} else {
  console.log(publicLines.join('\n'));
}
