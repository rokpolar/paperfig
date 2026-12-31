import fs from 'node:fs';
import path from 'node:path';
import { version } from '../../package.json';
import { parseDiagramYaml } from '../core/parser';
import { auditLayoutCollisions, layoutDiagram } from '../core/layout';
import {
  CardStyle,
  CardStyleSchema,
  DesignSystemId,
  DesignSystemIdSchema,
  ThemeId,
  ThemeIdSchema,
  WidthMode,
  WidthModeSchema,
} from '../core/schema';
import { THEME_LIST } from '../core/themes';
import { DESIGN_SYSTEM_LIST } from '../systems';
import {
  exportGithubReadmeBundle,
  exportStandaloneSvg,
  generateLatexFigureSnippet,
  slugifyFilename,
} from '../export/svg';
import { exportVectorPdf } from '../export/pdf';
import { scoreDiagramYaml } from '../core/scorer';
import { auditVisualizationCorrectness } from '../core/correctness';

function printHelp() {
  console.log(`PaperFig CLI v${version} — Declarative Paper & README Architecture Diagrams

Usage:
  paperfig build <input.yaml> [options]
  paperfig check <input.yaml> [--system <id>] [--json]
  paperfig systems
  paperfig themes

Build Options:
  --out, -o <path>       Output file (.svg or .pdf) or directory (for --readme-dual)
  --pdf                  Export true vector PDF (auto-enabled when --out ends with .pdf)
  --width, -w <preset>   PDF column preset: auto | single-col | nature-single | neurips-text | double-col | nature-double
  --system <id>          Use an isolated design system (ml-block | systems-blueprint | nature-editorial | clean-flow)
  --theme, -t <id>       Override theme (12 themes — run "paperfig themes" to list)
  --style, -s <style>    Override card chrome (soft-tint | header-band | left-accent | editorial | sketch | glass)
  --readme-dual          Export both light & dark GitHub README SVGs and print <picture> Markdown
  --transparent          Omit solid background rect in exported SVG/PDF
  --latex                Print a copy-ready LaTeX \\begin{figure} snippet

Check Options (Agent Self-Verification):
  --json                 Emit machine-readable JSON validation & collision report

General:
  --help, -h             Show this help message
  --version, -v          Print the version
`);
}

const BOOLEAN_FLAGS: Record<string, string> = {
  '--help': 'help',
  '-h': 'help',
  '--version': 'version',
  '-v': 'version',
  '--readme-dual': 'readmeDual',
  '--transparent': 'transparent',
  '--latex': 'latex',
  '--pdf': 'pdf',
  '--json': 'json',
};
const VALUE_FLAGS: Record<string, string> = {
  '--out': 'out',
  '-o': 'out',
  '--theme': 'theme',
  '-t': 'theme',
  '--system': 'system',
  '--style': 'style',
  '-s': 'style',
  '--width': 'width',
  '-w': 'width',
};

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const [arg, inlineValue] = argv[i].startsWith('--') ? splitOnce(argv[i], '=') : [argv[i]];
    if (Object.hasOwn(BOOLEAN_FLAGS, arg) && inlineValue === undefined) {
      flags[BOOLEAN_FLAGS[arg]] = true;
    } else if (Object.hasOwn(VALUE_FLAGS, arg)) {
      const value = inlineValue ?? argv[++i];
      if (!value || (inlineValue === undefined && value.startsWith('-'))) {
        throw new Error(`Error: Option "${arg}" needs a value.`);
      }
      flags[VALUE_FLAGS[arg]] = value;
    } else if (argv[i].startsWith('-')) {
      throw new Error(`Error: Unknown option "${argv[i]}". Run "paperfig --help" for usage.`);
    } else {
      positional.push(argv[i]);
    }
  }

  return { positional, flags };
}

function splitOnce(text: string, sep: string): [string, string?] {
  const idx = text.indexOf(sep);
  return idx < 0 ? [text] : [text.slice(0, idx), text.slice(idx + 1)];
}

async function handleCheck(inputPath: string, asJson: boolean, systemOverride?: DesignSystemId) {
  const absInput = path.resolve(process.cwd(), inputPath);
  if (!fs.existsSync(absInput)) {
    const msg = `File not found: ${absInput}`;
    if (asJson) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`Error: ${msg}`);
    process.exit(1);
  }

  const yamlText = fs.readFileSync(absInput, 'utf-8');
  const parsed = parseDiagramYaml(yamlText);
  if (!parsed.ok) {
    const payload = { ok: false, error: parsed.error, line: parsed.line };
    if (asJson) console.log(JSON.stringify(payload, null, 2));
    else console.error(`YAML Error${parsed.line ? ` (line ${parsed.line})` : ''}: ${parsed.error}`);
    process.exit(1);
  }

  const effectiveSpec = systemOverride ? { ...parsed.spec, system: systemOverride } : parsed.spec;
  const [layout, score] = await Promise.all([
    layoutDiagram(effectiveSpec),
    scoreDiagramYaml(yamlText, systemOverride),
  ]);
  const collisions = auditLayoutCollisions(layout);
  const styleViolations = layout.styleAudit?.violations ?? [];
  const correctnessAudit = auditVisualizationCorrectness(effectiveSpec);
  const ok =
    parsed.warnings.length === 0 &&
    collisions.totalIssues === 0 &&
    styleViolations.length === 0 &&
    correctnessAudit.violations.length === 0;

  const report = {
    ok,
    ...(layout.system ? { system: layout.system } : {}),
    score: score.total,
    dimensions: {
      width: layout.width,
      height: layout.height,
      aspectRatio: score.aspectRatio,
    },
    counts: {
      nodes: score.nodeCount,
      groups: score.groupCount,
      edges: score.edgeCount,
      ...(layout.panels ? { panels: layout.panels.panels.length } : {}),
    },
    warnings: parsed.warnings,
    ...(layout.styleAudit ? { styleAudit: layout.styleAudit } : {}),
    correctnessAudit,
    collisions,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const panelSuffix = layout.panels ? ` · ${layout.panels.panels.length}P` : '';
    const sysTag = layout.system ? ` · [${layout.system}]` : '';
    console.log(
      `${ok ? '✓ PASS' : '✗ FAIL'}  ${path.basename(absInput)}${sysTag}  (Score: ${score.total}/100 · ${
        layout.width
      }×${layout.height}px · ${score.nodeCount}N/${score.groupCount}G/${score.edgeCount}E${panelSuffix})`
    );
    for (const w of parsed.warnings) console.log(`  [warn] ${w}`);
    for (const v of styleViolations) console.log(`  [style-violation] ${v}`);
    for (const v of correctnessAudit.violations) console.log(`  [correctness-violation] ${v}`);
    for (const s of correctnessAudit.suggestions) console.log(`  [correctness-tip] ${s}`);
    for (const n of layout.styleAudit?.normalizations ?? []) console.log(`  [normalized] ${n}`);
    for (const x of collisions.groupOverlaps) console.log(`  [group-overlap] ${x}`);
    for (const x of collisions.nodeOverlaps) console.log(`  [node-overlap] ${x}`);
    for (const x of collisions.edgeNodeIntersections) console.log(`  [edge-hits-node] ${x}`);
    for (const x of collisions.detachedEdges) console.log(`  [detached-edge] ${x}`);
    for (const x of collisions.labelNodeOverlaps) console.log(`  [label-hits-node] ${x}`);
    for (const x of collisions.labelLabelOverlaps) console.log(`  [label-hits-label] ${x}`);
    for (const x of collisions.clippedLabels) console.log(`  [label-clipped] ${x}`);
  }

  process.exitCode = ok ? 0 : 1; // not exit(): large JSON may still be flushing to a pipe
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (flags.version) {
    console.log(version);
    return;
  }

  if (!cmd || flags.help) {
    printHelp();
    process.exit(0);
  }

  if (cmd === 'systems') {
    console.log('Available isolated PaperFig design systems:\n');
    for (const s of DESIGN_SYSTEM_LIST) {
      console.log(`  ${s.id.padEnd(20)} ${s.name}`);
      console.log(`  ${''.padEnd(20)} ${s.description}`);
      console.log(`  ${''.padEnd(20)} Refs: ${s.references.join(' · ')}\n`);
    }
    process.exit(0);
  }

  if (cmd === 'themes') {
    console.log('Available PaperFig themes:\n');
    for (const t of THEME_LIST) {
      console.log(`  ${t.id.padEnd(14)} [${t.category.padEnd(6)}]  ${t.description}`);
    }
    process.exit(0);
  }

  let systemOverride: DesignSystemId | undefined;
  if (typeof flags.system === 'string') {
    const parsedSys = DesignSystemIdSchema.safeParse(flags.system);
    if (!parsedSys.success) {
      console.error(
        `Error: Invalid design system "${flags.system}". Valid systems: ${DESIGN_SYSTEM_LIST.map((s) => s.id).join(', ')}`
      );
      process.exit(1);
    }
    systemOverride = parsedSys.data;
  }

  if (cmd === 'check') {
    const inputPath = positional[1];
    if (!inputPath) {
      console.error('Error: Missing input YAML path. Example: paperfig check diagram.yaml --json');
      process.exit(1);
    }
    await handleCheck(inputPath, Boolean(flags.json), systemOverride);
    return;
  }

  if (cmd !== 'build') {
    console.error(`Unknown command: "${cmd}". Run "paperfig --help" for usage.`);
    process.exit(1);
  }

  const inputPath = positional[1];
  if (!inputPath) {
    console.error('Error: Missing input YAML file path. Example: paperfig build diagram.yaml');
    process.exit(1);
  }

  const absInput = path.resolve(process.cwd(), inputPath);
  if (!fs.existsSync(absInput)) {
    console.error(`Error: File not found: ${absInput}`);
    process.exit(1);
  }

  let themeOverride: ThemeId | undefined;
  if (typeof flags.theme === 'string') {
    const parsedTheme = ThemeIdSchema.safeParse(flags.theme);
    if (!parsedTheme.success) {
      console.error(
        `Error: Invalid theme "${flags.theme}". Valid themes: ${THEME_LIST.map((t) => t.id).join(', ')}`
      );
      process.exit(1);
    }
    themeOverride = parsedTheme.data;
  }

  let cardStyleOverride: CardStyle | undefined;
  if (typeof flags.style === 'string') {
    const parsedStyle = CardStyleSchema.safeParse(flags.style);
    if (!parsedStyle.success) {
      console.error(
        `Error: Invalid style "${flags.style}". Valid styles: soft-tint, header-band, left-accent, editorial, sketch, glass`
      );
      process.exit(1);
    }
    cardStyleOverride = parsedStyle.data;
  }

  let widthModeOverride: WidthMode | undefined;
  if (typeof flags.width === 'string') {
    const parsedWidth = WidthModeSchema.safeParse(flags.width);
    if (!parsedWidth.success) {
      console.error(
        `Error: Invalid width preset "${flags.width}". Valid presets: auto, single-col, nature-single, neurips-text, double-col, nature-double`
      );
      process.exit(1);
    }
    widthModeOverride = parsedWidth.data;
  }

  const yamlText = fs.readFileSync(absInput, 'utf-8');
  const parsed = parseDiagramYaml(yamlText);
  if (!parsed.ok) {
    console.error(
      `YAML Error${parsed.line ? ` (line ${parsed.line})` : ''}: ${parsed.error}`
    );
    process.exit(1);
  }

  for (const w of parsed.warnings) {
    console.warn(`Warning: ${w}`);
  }

  const effectiveSpec = {
    ...parsed.spec,
    ...(themeOverride ? { theme: themeOverride } : {}),
    ...(systemOverride ? { system: systemOverride } : {}),
  };
  const layout = await layoutDiagram(effectiveSpec);
  const inputStem = path.basename(absInput, path.extname(absInput));
  const baseName = slugifyFilename(inputStem);
  const transparent = Boolean(flags.transparent);

  if (flags.readmeDual) {
    if (themeOverride) {
      console.warn('Warning: --theme is ignored with --readme-dual (uses github-light + github-dark).');
    }
    const outDir = path.resolve(
      process.cwd(),
      typeof flags.out === 'string' ? flags.out : path.dirname(absInput)
    );
    fs.mkdirSync(outDir, { recursive: true });
    const relBasePath = path.relative(process.cwd(), outDir).replace(/\\/g, '/') || '.';

    const bundle = exportGithubReadmeBundle(layout, {
      name: baseName,
      basePath: relBasePath,
      cardStyleOverride,
      transparent,
    });

    const lightOut = path.join(outDir, bundle.lightFilename);
    const darkOut = path.join(outDir, bundle.darkFilename);
    fs.writeFileSync(lightOut, bundle.lightSvg, 'utf-8');
    fs.writeFileSync(darkOut, bundle.darkSvg, 'utf-8');

    console.log(`✓ Wrote ${lightOut}`);
    console.log(`✓ Wrote ${darkOut}\n`);
    console.log('GitHub README Markdown:\n');
    console.log(bundle.markdownSnippet);
    return;
  }

  const requestedOut = typeof flags.out === 'string' ? path.resolve(process.cwd(), flags.out) : undefined;
  const outIsPdf = Boolean(requestedOut && requestedOut.toLowerCase().endsWith('.pdf'));
  const wantPdf = Boolean(flags.pdf) || outIsPdf;

  if (wantPdf) {
    const pdfOut = outIsPdf
      ? requestedOut!
      : requestedOut
        ? requestedOut.replace(/\.svg$/i, '') + '.pdf'
        : path.join(path.dirname(absInput), `${baseName}.pdf`);
    fs.mkdirSync(path.dirname(pdfOut), { recursive: true });
    const { buffer, page } = await exportVectorPdf(layout, {
      themeOverride,
      cardStyleOverride,
      transparent,
      widthModeOverride,
    });
    fs.writeFileSync(pdfOut, buffer);
    console.log(
      `✓ Wrote ${pdfOut} (${page.widthInches}×${page.heightInches}in · ${page.widthPt}×${page.heightPt}pt · ${page.mode})`
    );

    if (requestedOut && !outIsPdf) {
      fs.mkdirSync(path.dirname(requestedOut), { recursive: true });
      const svg = exportStandaloneSvg(layout, { themeOverride, cardStyleOverride, transparent });
      fs.writeFileSync(requestedOut, svg, 'utf-8');
      console.log(`✓ Wrote ${requestedOut} (${layout.width}×${layout.height}px)`);
    }

    if (flags.latex) {
      console.log('\nLaTeX Snippet:\n');
      console.log(
        generateLatexFigureSnippet(layout, `figures/${path.basename(pdfOut)}`, widthModeOverride)
      );
    }
    return;
  }

  const outFile = requestedOut ?? path.join(path.dirname(absInput), `${baseName}.svg`);

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const svg = exportStandaloneSvg(layout, { themeOverride, cardStyleOverride, transparent });
  fs.writeFileSync(outFile, svg, 'utf-8');
  console.log(`✓ Wrote ${outFile} (${layout.width}×${layout.height}px)`);

  if (flags.latex) {
    console.log('\nLaTeX Snippet:\n');
    console.log(generateLatexFigureSnippet(layout, `figures/${baseName}.pdf`, widthModeOverride));
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
