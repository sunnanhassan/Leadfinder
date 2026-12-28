// Prints (or with --write, saves to .env.local) the settings for the local Supabase stack.
//   npm run db:env           prints PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY and DB_LOCAL_URL
//   npm run db:env -- --write   writes them to .env.local (gitignored)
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
for (const key of ['API_URL', 'ANON_KEY', 'DB_URL']) {
  if (!status[key]) {
    console.error(`local-env: ${key} missing from "supabase status". Is the local stack running? Try: npx supabase start`);
    process.exit(1);
  }
}
const lines = [
  `PUBLIC_SUPABASE_URL=${status.API_URL}`,
  `PUBLIC_SUPABASE_ANON_KEY=${status.ANON_KEY}`,
  `DB_LOCAL_URL=${status.DB_URL}`,
];
if (process.argv.includes('--write')) {
  writeFileSync('.env.local', lines.join('\n') + '\n');
  console.log('Wrote .env.local with local Supabase settings.');
} else {
  console.log(lines.join('\n'));
}