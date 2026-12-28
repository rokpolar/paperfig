import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pkg from '../package.json';
import { assertWellFormedXml } from './helpers';

// Bundled inside the repo so that external dependencies resolve from node_modules
const bundleDir = fs.mkdtempSync(path.resolve('node_modules/.paperfig-cli-test-'));
const bundle = path.join(bundleDir, 'index.mjs');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'paperfig-cli-'));

const GOOD = `title: My Diagram
nodes: [{ id: a, label: A }, { id: b, label: 'B $x^2$' }]
edges: [{ from: a, to: b }]
`;

function cli(...args: string[]) {
  const r = spawnSync(process.execPath, [bundle, ...args], { cwd: work, encoding: 'utf-8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const read = (file: string) => fs.readFileSync(path.join(work, file), 'utf-8');

beforeAll(() => {
  buildSync({
    entryPoints: ['src/cli/index.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    outfile: bundle,
  });
  fs.writeFileSync(path.join(work, 'good.yaml'), GOOD);
  fs.writeFileSync(path.join(work, 'warn.yaml'), `${GOOD}groups: [{ id: g, label: G, parent: nope }]\n`);
  fs.writeFileSync(path.join(work, 'bad.yaml'), 'nodes: []\n');
});

afterAll(() => {
  fs.rmSync(bundleDir, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
});

describe('paperfig CLI', () => {
  it('prints help, version, and themes', () => {
    expect(cli()).toMatchObject({ code: 0, out: expect.stringContaining('Usage:') });
    expect(cli('--version')).toMatchObject({ code: 0, out: `${pkg.version}\n` });
    expect(cli('themes').out).toContain('github-dark');
  });

  it('builds next to the input by default, or to --out with a theme and LaTeX snippet', () => {
    expect(cli('build', 'good.yaml').code).toBe(0);
    assertWellFormedXml(read('good.svg'));

    const r = cli('build', 'good.yaml', '-o', 'out/fig.svg', '--theme=github-dark', '--latex');
    expect(r.code).toBe(0);
    expect(r.out).toContain('\\includegraphics');
    expect(read('out/fig.svg')).toContain('#0D1117');
  });

  it('writes the light and dark README pair', () => {
    const r = cli('build', 'good.yaml', '--readme-dual', '--out', 'assets');
    expect(r.code).toBe(0);
    expect(r.out).toContain('srcset="./assets/good-dark.svg"');
    expect(read('assets/good-light.svg')).toContain('#FFFFFF');
    expect(read('assets/good-dark.svg')).toContain('#0D1117');
  });

  it('check reports machine-readable results and exit codes', () => {
    const good = cli('check', 'good.yaml', '--json');
    expect(good.code).toBe(0);
    expect(JSON.parse(good.out)).toMatchObject({ ok: true, collisions: { totalIssues: 0 } });

    const warn = cli('check', 'warn.yaml', '--json');
    expect(warn.code).toBe(1);
    expect(JSON.parse(warn.out).warnings).toHaveLength(1);

    const bad = cli('check', 'bad.yaml', '--json');
    expect(bad.code).toBe(1);
    expect(JSON.parse(bad.out)).toMatchObject({ ok: false });
  });

  it.each([
    [['frobnicate'], /Unknown command/],
    [['build'], /Missing input/],
    [['build', 'missing.yaml'], /File not found/],
    [['build', 'bad.yaml'], /YAML Error/],
    [['build', 'good.yaml', '--theme', 'nope'], /Invalid theme/],
    [['build', 'good.yaml', '--style', 'nope'], /Invalid style/],
    [['build', 'good.yaml', '--out'], /needs a value/],
    [['build', 'good.yaml', '--them', 'ieee'], /Unknown option/],
  ])('fails cleanly for %j', (args, message) => {
    const r = cli(...(args as string[]));
    expect(r.code).toBe(1);
    expect(r.err).toMatch(message as RegExp);
  });
});
