---
name: paperfig
description: Generate publication-grade academic paper figures across 3 completely independent, provider-invariant design systems (ml-block, systems-blueprint, nature-editorial) plus GitHub README visuals as 100% pure native SVG and true vector PDF with deterministic zero-overlap verification. Use when asked to draw ML architectures, systems/hardware schematics, Nature/Science editorial pipelines, scientific plots, multi-panel composites, or GitHub README diagrams.
---

# PaperFig — Academic Paper & GitHub README Figure Skill

Generate crisp, zero-overlap, **100% pure native SVG** and **true vector PDF** figures (with real vector LaTeX math, native scientific plots, multi-panel composition, and zero `<foreignObject>`) via the `paperfig` CLI.

## Required Reading Before Drafting

1. Read [`taste-profile.md`](./taste-profile.md) in this skill directory for the 3 independent design systems and golden YAML examples.
2. Refer to [`references/dsl-reference.md`](./references/dsl-reference.md) for the full YAML schema across `nodes`, `plot`, `panels`, PDF width presets, and `$LaTeX$` quoting rules.

## Workflow (Follow Strictly)

### Step 1 — Choose ONE of the 3 Isolated Academic Design Systems (`system:`)
Each academic design system has its **own dedicated layout engine, visual primitives, plot renderer, and deterministic style enforcer** (zero cross-interference between systems, and identical visual style regardless of which AI model/provider writes the YAML):

1. **`system: ml-block`** — **Deep Learning Architecture Block Diagram** *(NeurIPS / ICLR / CVPR: DiT, Transformer, VGGT, DeepSeek-V3, SD3)*
   - **Layout**: Locked-width vertical layer stacks (`direction: BT` or `TB`), multi-column variant comparisons (`dimmed: true`), external `repeat: "N ×"` side multiplier, tight left orthogonal residual bypasses (`rail: residual`), right conditioning bus (`rail: cond`).
   - **Native Primitives**: Borderless flat pastel rounded pills, `kind: op` (`+`, `×`, `⊕`, `⊗`), `kind: token-grid` (`tokens: ["#F4B083", ...]`), `kind: trapezoid` / `trapezoid-up`, Seaborn `darkgrid` empirical plots.
   - **PDF Preset**: `widthMode: neurips-text` (5.5 in) or `double-col`.

2. **`system: systems-blueprint`** — **Systems & Hardware Schematic Blueprint** *(OSDI / SOSP / NSDI / IEEE: vLLM, MetaDB, Mooncake, FlashInfer, IEEE TC/TPAMI)*
   - **Layout**: Containment-first nested hardware/runtime enclosures (`variant: enclosure`), horizontal tier breaks (`tierBreak: true`), strict 90° orthogonal bus wiring, top `wireLegend:` semantics strip, bottom-centered `(a)/(b)` subfigures.
   - **Native Primitives**: Sharp `0px` black-ink boxes, `kind: strata` (`strata: [{ label, shade }]` flush zero-gap storage tiers), `kind: table` (`table: { headers, rows }` slotted KV/block tables), `kind: ellipsis` (`...`), `cascade: true` replica stacks, circled `step: 1..N` edge badges, 4-spine dashed-grid & 45° white-hatched print-safe bar plots.
   - **PDF Preset**: `widthMode: double-col` (6.75 in) or `single-col` (3.25 in).

3. **`system: nature-editorial`** — **Editorial Scientific Infographic** *(Nature Portfolio / Science: AlphaFold 2 & 3, MatterGen, GNoME, scGPT)*
   - **Layout**: Proportional-weight horizontal pipelines (`weight: 48` scales compute-heavy modules larger than `weight: 3`), multi-track parallel colored data highways (`tracks:` + `edge.track`), bottom dashed recycling loops (`recycle: true`), frameless bold lowercase **`a`, `b`, `c`** (no parens!) in Helvetica on generous `#FFFFFF` whitespace.
   - **Native Primitives**: `0.7px` sharp `rx=0` hairlines on ultra-pale `#F8F9FA` fills, `kind: drum` (database cylinder), `glyph: matrix` (4×4 pair matrix), `glyph: strip` (1D masked token strip), gridless open L-axis plots with borderless opaque Okabe-Ito/NPG bars, capless vertical error whiskers, frameless legends, and statistical significance brackets (`significance: [{ from, to, label: "***" }]`).
   - **PDF Preset**: `widthMode: nature-double` (183 mm) or `nature-single` (89 mm).

> **GitHub README Mode** (non-paper repository visuals): Omit `system:` and use `theme: github-light` / `github-dark` with `--readme-dual` so Light/Dark SVGs switch automatically via `<picture>`.

### Step 2 — Plan the Figure Story Before Writing YAML
- **One-Sentence Claim & Panel Arc** (especially for multi-panel `panels:` figures):
  - Define the **one sentence** the figure must prove to a reader who reads nothing else.
  - Structure multi-panel composites purposefully: Panel `a` = **hook / overview** (assumes zero prior context), Panel `b` = **primary quantitative claim**, remaining panels = **supporting evidence / ablations / bounds**.
- **Novelty Spotlight Principle** *(architecture diagrams)*:
  - Do NOT give every standard/baseline block equal visual weight. De-emphasize unmodified baseline pipelines (`dimmed: true` or `role: neutral`) and visually spotlight the **novel contribution** via `highlight`, `zoomFrom:` callout cones, or proportional `weight:`.
- **Global Color Threading Across Panels**:
  - Reuse the **exact same series/method name** across panels (PaperFig automatically locks shared entities to the same palette color across plots!) or declare root `entityColors: { "Ours": "#0072B2" }` so a reader never has to re-learn a legend.
- **Scientific Correctness & Provider-Invariant Anti-Slop Rules** (deterministically checked by `paperfig check`!):
  - **NEVER** add `cardStyle: left-accent`, `glass`, `icon:`, `tags:`, corner `badge:` pills, or marketing `subtitle` banners to academic figures.
  - **NEVER** use `yScale: log` on filled `bar` / `grouped-bar` charts (distorts zero-based bar ratios — use `line`/`scatter` or linear scale).
  - Always center `palette: diverging` heatmaps symmetrically around semantic `0` (e.g. `valueDomain: [-1, 1]`).
  - Set `better: higher` or `better: lower` on plots where metric polarity (e.g., FID, RMSE, Latency vs. Accuracy) is not immediately obvious.
  - Name concrete comparators (`"vLLM"`, `"AutoDock Vina"`, `"Cross-Attention"`) instead of bare generic words (`"Baseline 1"`, `"Previous"`).
  - Avoid promotional AI buzzwords (`Revolutionary`, `Next-gen`, `Blazing fast`, `Seamless`, `Groundbreaking`) in titles/labels, and verify any claim in a panel title holds for every plotted row.
  - Keep labels concise (`2–4` words + optional short `sublabel` or `$LaTeX$` formula); keep narrative annotations `<= 6` per panel and move secondary context to `\caption{...}`.
  - Omit figure-level `title:` on standalone paper figures (LaTeX `\caption{...}` carries the title).
  - Wrap strings with LaTeX backslashes in **single quotes** (e.g., `'$\gamma_1, \beta_1$'`).
  - Use semantic `role` (`input`, `encoder`, `attention`, `decoder`, `output`, `loss`, `memory`, `freeze`, `accent`, `neutral`) rather than raw hex colors; avoid saturated red/green custom pairs (CVD unsafe).

### Step 3 — Mandatory Self-Verification & Perceptual QA Loop
Always run the deterministic collision + style + scientific-correctness verifier before building:

```bash
paperfig check <figure.yaml> --json
```

Verify:
- `"ok": true`
- `"warnings": []`
- `"styleAudit.violations": []`
- `"correctnessAudit.violations": []` (also review any `correctnessAudit.suggestions`)
- `"collisions.totalIssues": 0`
- Aim for `"score" >= 85`.

If `"ok"` is `false`, inspect the exact collision, `styleAudit.violations`, or `correctnessAudit.violations` entries, fix the YAML, and re-run `paperfig check` until `"ok": true`.
When visual inspection is available, render the output once and inspect per-panel legibility (contrast, leader lines, zero-value clarity). **Do not re-decorate a clean passing panel** — adding marks or labels to an already legible panel is a regression.

### Step 4 — Build Final Assets
```bash
# Academic paper vector PDF + LaTeX snippet
paperfig build <figure.yaml> --out figures/fig1.pdf --latex

# Pure native SVG (zero foreignObject)
paperfig build <figure.yaml> --out figures/fig1.svg

# Override design system from CLI
paperfig build <figure.yaml> --system ml-block --out figures/fig1.svg

# List available isolated design systems
paperfig systems

# GitHub README dual light/dark SVGs + <picture> Markdown
paperfig build <figure.yaml> --readme-dual --out docs/assets
```
