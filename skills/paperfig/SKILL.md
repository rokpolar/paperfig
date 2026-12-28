---
name: paperfig
description: Generate publication-grade academic paper figures (NeurIPS, CVPR, Nature, IEEE, Swiss Mono) and GitHub README architecture diagrams (Light + Dark pure native SVG) using PaperFig YAML DSL with deterministic zero-overlap verification. Use when asked to draw model architectures, ML pipelines, system diagrams, paper figures, or GitHub README architecture visuals.
---

# PaperFig — Academic Paper & GitHub README Diagram Skill

Generate crisp, zero-overlap, 100% pure native SVG architecture diagrams (with real vector LaTeX math and zero `<foreignObject>`) via the `paperfig` CLI.

## Required Reading Before Drafting

1. Read [`taste-profile.md`](./taste-profile.md) in this skill directory for default aesthetic rules and golden YAML reference examples.
2. Refer to [`references/dsl-reference.md`](./references/dsl-reference.md) for the exact YAML schema, 12 themes, 6 card chrome styles, 18 built-in SVG icons, and inline `$LaTeX$` quoting rules.

## Workflow (Follow Strictly)

### Step 1 — Pick Target Mode & Style
- **Academic Paper Mode** (LaTeX / arXiv / conference):
  - Themes: `neurips` (default), `cvpr-vivid` (header-band), `nature` (warm editorial), `ieee` (B&W print serif), `minimal-mono` (Swiss mono), `handdrawn-paper` (sketch).
  - Include concise tensor dimensions (`[B, T, D]`) and inline LaTeX math (`'$\mathcal{L}_{\text{CE}}$'`).
- **GitHub README Mode** (repository / docs):
  - Themes: `github-light` / `github-dark` (dual `<picture>`), `stripe-clean` (left-accent), `vercel-dark` (obsidian glass), `blueprint` (engineering grid), `chalkboard` (dark sketch).
  - For GitHub READMEs, prefer `--readme-dual` so Light and Dark themes switch automatically via `<picture>`.

### Step 2 — Author Compact 2D PaperFig YAML
Write a `.yaml` source file (e.g., `docs/diagrams/architecture.yaml` or `figures/method.yaml`):
- **Avoid skinny 6–7 column horizontal noodles!** Target ~**1.6:1 – 2.5:1** aspect ratio (~1050–1350px wide) by organizing outer macro-stages horizontally (`direction: LR`, 3–4 groups) and stacking internal steps vertically inside each group (`group.direction: TB`).
- **Pack real technical detail inside cards**: Use `details: [...]` (2–3 concise bullet specs/protocols/formulas), `tags: [...]` (2–3 monospace chips like `[REST, SSE, WS]`), and optional `icon:` (`cpu`, `brain`, `database`, `shield`, `wifi`, `usb`, `server`, etc.).
- Wrap strings containing LaTeX backslashes in **single quotes** (e.g., `'$\mathrm{Softmax}(QK^\top/\sqrt{d_k})V$'`) so YAML preserves backslashes verbatim.
- Use semantic `role` values (`input`, `encoder`, `attention`, `decoder`, `output`, `loss`, `memory`, `freeze`, `accent`, `neutral`) rather than raw hex colors.
- For residual skip connections, gradient flows, or retry loops, use:
  ```yaml
  - from: src
    to: dst
    label: Residual
    style: dashed
    curve: curved
    fromSide: bottom   # use top + negative arc if both nodes sit on the top row
    toSide: bottom
    arc: 52
  ```

### Step 3 — Mandatory Self-Verification Loop (`paperfig check`)
Always run the deterministic verifier before finalizing:

```bash
paperfig check <diagram.yaml> --json
```

Verify:
- `"ok": true`
- `"warnings": []`
- `"collisions.totalIssues": 0` (zero node/group/edge/label overlaps or detached edges)
- Aim for `"score" >= 85`.

If `"ok"` is `false`, inspect the exact collision entries, adjust `fromSide`/`toSide`/`arc`, grouping, or spacing, and re-run `paperfig check` until `"ok": true`.

### Step 4 — Build Final Assets
- **GitHub README (Light + Dark Dual SVG + `<picture>` Markdown)**:
  ```bash
  paperfig build <diagram.yaml> --readme-dual --out docs/assets
  ```
- **Academic Paper (Pure SVG + LaTeX `\begin{figure}` snippet)**:
  ```bash
  paperfig build <diagram.yaml> --theme neurips --out figures/architecture.svg --latex
  ```
- **Custom Theme / Card Chrome Override**:
  ```bash
  paperfig build <diagram.yaml> --theme stripe-clean --style left-accent --out docs/assets/arch.svg
  ```
