# PaperFig

**Agent Skill & CLI for publication-grade academic paper figures, scientific plots, multi-panel `(a)/(b)/(c)` composites, and GitHub README diagrams.**

Write clean, Git-diffable YAML — verify zero overlaps and style-contract compliance deterministically with `paperfig check` — and compile to **100% pure native SVG** (real vector LaTeX `<path>` math, zero `<foreignObject>`) or **true vector PDF** across **3 completely independent academic design systems** (`ml-block`, `systems-blueprint`, `nature-editorial`) plus **12 themes** for GitHub READMEs.

### 3 Completely Independent Academic Design Systems

Grounded in **141 real published figures** across NeurIPS, ICLR, CVPR, OSDI, SOSP, NSDI, IEEE, *Nature*, and *Science*. Each system owns its **own isolated layout engine, primitive renderer, plot engine, and deterministic style enforcer** — guaranteeing unmistakable publication identity regardless of which AI model/provider writes the YAML:

1. **`ml-block`** *(DiT / Transformer / VGGT / DeepSeek-V3)* — locked-width vertical stacks, borderless pastel pills, external `N ×` multiplier, residual & conditioning side rails, `token-grid`, Seaborn `darkgrid` plots ([`examples/system-ml-block.yaml`](./examples/system-ml-block.yaml)):
<p align="center"><img alt="ML Block Design System" src="./docs/assets/system-ml-block.svg" width="100%" /></p>

2. **`systems-blueprint`** *(vLLM / MetaDB / Mooncake / FlashInfer / IEEE)* — sharp `0px` black-ink nested enclosures, zero-gap `strata`, slotted KV `table`, `cascade`/`...` replicas, strict 90° bus wires, circled `①②③` steps, top wire legend, bottom `(a)/(b)` labels, 45° hatched B&W plots ([`examples/system-systems-blueprint.yaml`](./examples/system-systems-blueprint.yaml)):
<p align="center"><img alt="Systems Blueprint Design System" src="./docs/assets/system-systems-blueprint.svg" width="100%" /></p>

3. **`nature-editorial`** *(Nature Portfolio / AlphaFold 2 & 3 / MatterGen)* — Helvetica exclusively, proportional `weight:` modules, `0.7px` sharp hairlines, multi-track colored data highways, bottom dashed `Recycling` rail, inline `drum`/`matrix`/`strip` glyphs, frameless bold `a`/`b`/`c`, gridless plots + capless whiskers + `***` significance brackets ([`examples/system-nature-editorial.yaml`](./examples/system-nature-editorial.yaml)):
<p align="center"><img alt="Nature Editorial Design System" src="./docs/assets/system-nature-editorial.svg" width="100%" /></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/readme-system-composite-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/readme-system-composite-light.svg" />
    <img alt="Distributed Speculative Serving Engine" src="./docs/assets/readme-system-composite-light.svg" width="100%" />
  </picture>
</p>

*(Auto-switching GitHub README Light + Dark composite generated via `--readme-dual` from [`examples/readme-system-composite.yaml`](./examples/readme-system-composite.yaml).)*

---

## Why PaperFig?

- **Built for Coding Agents (`skills/paperfig/`)**: Drop into Claude Code, Codex CLI, Cursor, or Antigravity so your agent drafts YAML, self-verifies collisions with `paperfig check --json`, and exports publication-ready SVGs and PDFs automatically.
- **Multi-Panel Academic Figure Composer (`panels:`)**: Compose `(a)`, `(b)`, `(c)` sub-figures in aligned grids with `colSpan`, automatic plot column-fitting, scoped `<defs>` IDs, and per-panel collision auditing — mixing architecture diagrams and empirical plots in one file.
- **Native Pure-SVG Scientific Plots (`plot:`)**: Declarative `bar`, `grouped-bar`, `line` (with shaded confidence bands & log scales), and `scatter` (Pareto frontiers with collision-avoiding point labels), error bars, reference baselines, and inline `$LaTeX$` math sharing all 12 themes.
- **True Vector PDF Export (`--pdf` / `.pdf`)**: Pure-Node vector PDF export (no browser/Playwright needed) with Standard 14 embedded fonts (zero Type 3 font issues), MathJax `<path>` equations, inline vector arrowheads, and exact venue width presets:
  - `single-col` (3.25 in · IEEE/ACL/CVPR) · `nature-single` (89 mm) · `neurips-text` (5.5 in · NeurIPS/ICLR) · `double-col` (6.75 in) · `nature-double` (183 mm)
- **100% Pure Native SVG (Zero `<foreignObject>`)**: Inline LaTeX math (`'$\mathcal{L}_{\text{CE}}$'`) compiles via MathJax to pure SVG `<path>` vectors — guaranteed to render identically in **GitHub README `<img>`**, **LaTeX / Typst**, **Illustrator**, and **Inkscape**.
- **12 Themes × 6 Card Styles**:
  - **Paper (6)**: `neurips`, `cvpr-vivid` (`header-band`), `nature` (`editorial`), `ieee`, `minimal-mono` (`left-accent`), `handdrawn-paper` (`sketch`)
  - **README (6)**: `github-light`, `github-dark`, `stripe-clean` (`left-accent`), `vercel-dark` (`glass`), `blueprint`, `chalkboard` (`sketch`)

---

## Install (CLI + Agent Skill)

```bash
npm install
npm run build

# Link CLI globally (or npm link)
ln -sfn "$(pwd)/dist-cli/index.js" ~/.local/bin/paperfig

# Install Agent Skill (pick the agent(s) you use)
ln -sfn "$(pwd)/skills/paperfig" ~/.claude/skills/paperfig   # Claude Code
ln -sfn "$(pwd)/skills/paperfig" ~/.codex/skills/paperfig    # Codex CLI
ln -sfn "$(pwd)/skills/paperfig" ~/.agents/skills/paperfig   # Universal Agent Skills
```

## CLI Usage

```bash
# 1. Deterministic self-verification (collisions + provider-invariant style contract)
paperfig check examples/system-ml-block.yaml --json

# 2. Export true vector PDF at exact conference/journal column width + LaTeX snippet
paperfig build examples/system-nature-editorial.yaml --out figures/fig1.pdf --latex

# 3. Override isolated design system from CLI (`ml-block` | `systems-blueprint` | `nature-editorial`)
paperfig build examples/neurips-composite.yaml --system systems-blueprint --out figures/fig1.svg

# 4. Build GitHub README Light + Dark SVGs + <picture> Markdown snippet
paperfig build examples/readme-system-composite.yaml --readme-dual --out docs/assets

# 5. List the 3 isolated design systems or 12 legacy/README themes
paperfig systems
paperfig themes
```

## Repository Structure

```text
paperfig/
├── skills/paperfig/        # Standalone Agent Skill (SKILL.md + taste-profile.md + DSL ref)
├── src/
│   ├── systems/            # 3 strictly isolated design systems: ml-block/, systems-blueprint/, nature-editorial/ (zero cross-imports)
│   ├── core/               # Schema, YAML AST parser, ELK 2D layout, plot engine, panel composer, SVG renderer, 12 themes, MathJax, icons, scorer
│   ├── export/             # Standalone SVG, GitHub Light/Dark <picture>, LaTeX snippet, true vector PDF
│   └── cli/index.ts        # `paperfig check | build | systems | themes`
├── examples/               # Sample diagrams, scientific plots, and multi-panel composites
├── docs/                   # DSL reference & generated SVG showcase assets
├── scripts/build-assets.ts # Regenerates docs/assets/*.svg
└── tests/                  # Vitest suite (core, schema, render, plot, panels, pdf, cli)
```

See [`docs/dsl-reference.md`](./docs/dsl-reference.md) for the complete YAML DSL specification.

## License

MIT
