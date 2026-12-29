import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

async function lint(code: string, filePath: string) {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((m) => m.severity === 2);
}

describe('crawler lint guards', () => {
  it('rejects a direct fetch( in src/lib/crawler', async () => {
    const errors = await lint('export const f = () => fetch("https://example.com");\n', 'src/lib/crawler/x.ts');
    expect(errors.some((m) => m.ruleId === 'no-restricted-globals')).toBe(true);
  });

  it('rejects the service client import outside the allowlist', async () => {
    const code = "import { getServiceClient } from '../supabase/service-client';\nexport const a = getServiceClient;\n";
    const errors = await lint(code, 'src/lib/crawler/other.ts');
    expect(errors.some((m) => m.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it('allows the service client import in src/lib/crawler/runtime.ts', async () => {
    const code = "import { getServiceClient } from '../supabase/service-client';\nexport const a = getServiceClient;\n";
    const errors = await lint(code, 'src/lib/crawler/runtime.ts');
    expect(errors.some((m) => m.ruleId === 'no-restricted-imports')).toBe(false);
  });
});
