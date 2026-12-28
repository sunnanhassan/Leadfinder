import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.resolve(__dirname, '../../src/styles/global.css'), 'utf8');

function block(selector: RegExp): Record<string, string> {
  const match = css.match(selector);
  if (!match) throw new Error(`block not found: ${selector}`);
  const vars: Record<string, string> = {};
  for (const m of match[1].matchAll(/--lf-([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) vars[m[1]] = m[2];
  return vars;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const themes = {
  dark: block(/:root\s*\{([^}]*)\}/),
  light: block(/\[data-theme='light'\]\s*\{([^}]*)\}/),
};

describe.each(Object.entries(themes))('%s theme contrast (WCAG AA 4.5:1)', (_name, t) => {
  it('text on canvas', () => expect(ratio(t.text, t.canvas)).toBeGreaterThanOrEqual(4.5));
  it('muted text on canvas', () => expect(ratio(t.muted, t.canvas)).toBeGreaterThanOrEqual(4.5));
  it('primary button label on primary', () =>
    expect(ratio(t['on-primary'], t.primary)).toBeGreaterThanOrEqual(4.5));
});