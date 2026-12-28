// Fails when the build output leaks secrets: private keys, service-role JWTs, or secret env names in client files.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const DIST = path.resolve('dist');
const CLIENT = path.join(DIST, 'client');
const SECRET_NAMES = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'DATAFORSEO_PASSWORD',
  'CREEM_API_KEY',
  'CREEM_WEBHOOK_SECRET',
  'AI_API_KEY',
];
const TEXT_EXT = /\.(js|mjs|cjs|css|html|json|map|txt|xml|svg)$/i;

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

function jwtRole(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(payload, 'base64').toString('utf8')).role;
  } catch {
    return undefined;
  }
}

const problems = [];
let scanned = 0;
try {
  for await (const file of walk(DIST)) {
    if (!TEXT_EXT.test(file)) continue;
    scanned += 1;
    const text = await readFile(file, 'utf8');
    const rel = path.relative(process.cwd(), file);
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) problems.push(`${rel}: private key block`);
    for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g)) {
      if (jwtRole(m[0]) === 'service_role') problems.push(`${rel}: service_role JWT`);
    }
    if (file.startsWith(CLIENT)) {
      for (const name of SECRET_NAMES) {
        if (text.includes(name)) problems.push(`${rel}: client bundle mentions ${name}`);
      }
    }
  }
} catch (err) {
  if (err && err.code === 'ENOENT') {
    console.error('check-bundle: dist/ not found. Run `npm run build` first.');
    process.exit(2);
  }
  throw err;
}

if (problems.length) {
  console.error('check-bundle failed:\n' + problems.map((p) => ` - ${p}`).join('\n'));
  process.exit(1);
}
console.log(`check-bundle ok (${scanned} files scanned)`);