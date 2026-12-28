import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Permanent Copy & Domain Guard Test.
 *
 * Enforces two non-negotiable org rules across every user-facing TSX file in
 * `src/app/` and `src/components/`:
 *  1. Zero `*.workers.dev` URLs in user-facing UI code (NO-WORKERS-DEV1).
 *  2. Zero standalone "AI" words in visible JSX copy/text (plain 8th-grade
 *     English rule).
 */

const REPO_ROOT = path.resolve(__dirname, '../../..');
const SCAN_ROOTS = [
  path.join(REPO_ROOT, 'src/app'),
  path.join(REPO_ROOT, 'src/components'),
];

const WORKERS_DEV_RE = /\b[a-z0-9-]+\.workers\.dev\b/gi;
const STANDALONE_AI_RE = /\bAI\b/g;

function collectTsxFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results.sort();
}

/**
 * Strip JS/TS line comments (`// ...`) and block comments (`/* ... * /`,
 * including JSX `{/* ... * /}`) while preserving string literals so URLs like
 * `https://example.workers.dev` inside quotes are never hidden.
 */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // String literals: single, double, or template
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < len) {
        const c = source[i];
        out += c;
        if (c === '\\' && i + 1 < len) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (c === quote) break;
      }
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i += 1;
      continue;
    }

    // Block comment (also strips JSX `{/* ... */}` inner text)
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function findViolations(source: string, pattern: RegExp): Array<{ line: number; text: string }> {
  const cleaned = stripComments(source);
  const lines = cleaned.split('\n');
  const hits: Array<{ line: number; text: string }> = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    pattern.lastIndex = 0;
    if (pattern.test(line)) {
      hits.push({ line: idx + 1, text: line.trim() });
    }
  }
  return hits;
}

describe('Copy & Domain Guard — detector self-checks', () => {
  it('catches *.workers.dev URLs inside strings while ignoring comments', () => {
    const bad = `const url = "https://xpelevator.workers.dev/api";`;
    expect(findViolations(bad, WORKERS_DEV_RE)).toHaveLength(1);

    const commented = `// legacy note: xpelevator.workers.dev\nconst url = "https://xpelevator.com";`;
    expect(findViolations(commented, WORKERS_DEV_RE)).toHaveLength(0);
  });

  it('catches standalone "AI" in JSX text while ignoring comments and substrings', () => {
    const bad = `<p>Practice with our AI coach today</p>`;
    expect(findViolations(bad, STANDALONE_AI_RE)).toHaveLength(1);

    const safe = `{/* Copy rule: never say "AI" */}\n<p>Practice with a virtual customer (daily email)</p>`;
    expect(findViolations(safe, STANDALONE_AI_RE)).toHaveLength(0);
  });
});

describe('Copy & Domain Guard — repository UI scan', () => {
  const files = SCAN_ROOTS.flatMap(collectTsxFiles);

  it('scans a non-empty set of TSX files', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('contains zero *.workers.dev URLs in src/app/**/*.tsx and src/components/**/*.tsx', () => {
    const violations: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(REPO_ROOT, file);
      for (const hit of findViolations(content, WORKERS_DEV_RE)) {
        violations.push(`${rel}:${hit.line}: ${hit.text}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('contains zero standalone "AI" words in visible copy across src/app/**/*.tsx and src/components/**/*.tsx', () => {
    const violations: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(REPO_ROOT, file);
      for (const hit of findViolations(content, STANDALONE_AI_RE)) {
        violations.push(`${rel}:${hit.line}: ${hit.text}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
