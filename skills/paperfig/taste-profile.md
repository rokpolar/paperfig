# PaperFig Design Systems & Starting Examples

> PaperFig ships **4 independent design systems** (`ml-block`, `systems-blueprint`, `nature-editorial`, `clean-flow`). Treat the examples below as **vocabulary references, not rigid templates**—compose single diagrams, standalone plots, or custom multi-panel layouts freely to fit each project.

## When to Pick Each System

| System | Target Venues | Signature Visual Grammar |
| --- | --- | --- |
| `ml-block` | NeurIPS, ICLR, ICML, CVPR, ICCV | Locked-width vertical stacks (`BT`), borderless pastel pills, `#F4F5F8` zones, external `N ×` multiplier, left residual rails, right conditioning bus, **zoom-out callout cones (`zoomFrom`)**, **dual-stream spanning blocks (`spanGroups`)**, **automatic crossing white-halo bridges**, `token-grid`/`op`/`trapezoid`/`tensor-cube`, Seaborn `darkgrid` plots |
| `systems-blueprint` | OSDI, SOSP, NSDI, FAST, IEEE TC/TPAMI | Sharp `0px` black-ink containment enclosures, zero-gap `strata`, slotted `table`, `cascade`/`...` replicas, **cross-node dash-dot pool slicing frames (`variant: pool` + `spanNodes`)**, **1F1B / Gantt execution `timeline` plots**, strict 90° bus wires, circled `①②③` steps, top `wireLegend`, bottom `(a)/(b)` labels, 45° hatched B&W plots with **zoomed `inset` & secondary right `y2Label` axis** |
| `nature-editorial` | *Nature*, *Nature Methods*, *Science* | Helvetica exclusively, proportional `weight:` modules, `0.7px` sharp hairlines on `#F8F9FA`, **parallel multi-track overhead data highways** + **bottom slate `recycle:` pill**, inline `drum`/`matrix`/`strip` glyphs, frameless bold `a`/`b`/`c`, gridless plots + capless whiskers + **`points:` beeswarm replicate overlays** + `***` significance brackets + **triangular/diverging `heatmap`** + **`directLabels: true` end-of-curve labels** |
| `clean-flow` | Portfolios, Engineering Blogs, Notion/PDF Resumes, READMEs | 5-second scannable minimalist architecture (`LR` stages or `TB` tiers), crisp `#FFFFFF` rounded cards on `#F8FAFC` swimlanes with numbered `01`..`04` badges, quiet semantic accents (indigo/sky/emerald/rose), smooth `r=10` connectors with floating pill labels & dark step circles, `drum`/`strata`/`table`, modern spineless rounded-top plots |

---

## Golden Example 1 — `system: ml-block` (DiT / Transformer Block Stack)

```yaml
system: ml-block
widthMode: neurips-text
direction: BT
groups:
  - id: main_blk
    label: DiT Block with adaLN-Zero
    repeat: "N ×"
    variant: column
  - id: alt_blk
    label: Cross-Attention Baseline
    variant: column
    dimmed: true
nodes:
  - id: patch_in
    label: Input Tokens
    kind: token-grid
    tokens: ["#F4B083", "#A9D18E", "#9DC3E6", "#C6DBFE", "#C55A11"]
    role: input
    group: main_blk
  - id: ln1
    label: Layer Norm
    role: encoder
    group: main_blk
  - id: scale1
    label: Scale, Shift
    role: encoder
    group: main_blk
  - id: mhsa
    label: Multi-Head Self-Attention
    role: attention
    group: main_blk
  - id: add1
    label: "+"
    kind: op
    role: neutral
    group: main_blk
  - id: ln2
    label: Layer Norm
    role: encoder
    group: main_blk
  - id: mlp
    label: Pointwise Feedforward
    role: decoder
    group: main_blk
  - id: add2
    label: "+"
    kind: op
    role: neutral
    group: main_blk
  - id: cond
    label: Conditioning
    sublabel: '$t, y$'
    role: memory
    group: main_blk
  - id: cond_mlp
    label: MLP
    role: encoder
    group: main_blk
  - id: b_in
    label: Input Tokens
    role: input
    group: alt_blk
  - id: b_ln
    label: Layer Norm
    role: encoder
    group: alt_blk
  - id: b_sa
    label: Self-Attention
    role: attention
    group: alt_blk
  - id: b_ffn
    label: Feedforward
    role: decoder
    group: alt_blk
edges:
  - { from: patch_in, to: ln1 }
  - { from: ln1, to: scale1 }
  - { from: scale1, to: mhsa }
  - { from: mhsa, to: add1 }
  - { from: patch_in, to: add1, rail: residual }
  - { from: add1, to: ln2 }
  - { from: ln2, to: mlp }
  - { from: mlp, to: add2 }
  - { from: add1, to: add2, rail: residual }
  - { from: cond, to: cond_mlp }
  - { from: cond_mlp, to: scale1, rail: cond, label: '$\gamma_1, \beta_1$' }
  - { from: cond_mlp, to: mlp, rail: cond, label: '$\alpha_2$' }
  - { from: b_in, to: b_ln1 }
  - { from: b_ln1, to: b_sa }
  - { from: b_sa, to: b_ffn }
```

---

## Golden Example 2 — `system: systems-blueprint` (vLLM / MetaDB Distributed Serving)

```yaml
system: systems-blueprint
widthMode: double-col
direction: LR
wireLegend:
  - { label: Control RPC, style: dashed, color: "#4A7EC7" }
  - { label: KV Block Transfer, style: solid, color: "#000000" }
groups:
  - id: ctrl
    label: Control Plane
    role: decoder
    style: solid
    variant: enclosure
  - id: w0
    label: Worker Node 0
    role: encoder
    style: solid
    variant: enclosure
  - id: wN
    label: Worker Node N - 1
    role: encoder
    style: solid
    variant: enclosure
    cascade: true
nodes:
  - id: sched
    label: Global Scheduler
    role: decoder
    group: ctrl
  - id: kv_mgr
    label: KV Cache Manager
    kind: table
    table:
      headers: ["Logical", "Physical", "State"]
      rows:
        - ["Blk 0", "GPU #4", "Pinned"]
        - ["Blk 1", "GPU #7", "Active"]
    role: neutral
    group: ctrl
  - id: cache0
    label: Cache Engine
    group: w0
  - id: shard0
    label: Model Shard 0
    group: w0
  - id: store0
    label: Local Storage Stack
    kind: strata
    strata:
      - { label: In-memory MVCC, shade: light }
      - { label: KV storage engine, shade: mid }
    group: w0
  - id: dots
    label: "..."
    kind: ellipsis
  - id: cacheN
    label: Cache Engine
    group: wN
  - id: shardN
    label: Model Shard N - 1
    group: wN
edges:
  - { from: sched, to: kv_mgr, step: 1 }
  - { from: sched, to: w0, step: 2, style: dashed, role: encoder }
  - { from: kv_mgr, to: w0, step: 3 }
  - { from: kv_mgr, to: wN, step: 4 }
```

---

## Golden Example 3 — `system: nature-editorial` (AlphaFold-3 Multi-Track Pipeline + Significance Plot)

```yaml
system: nature-editorial
widthMode: nature-double
panelLayout:
  columns: 1
  gap: 28
panels:
  - id: pipeline
    title: End-to-end biomolecular structure prediction architecture
    direction: LR
    tracks:
      - { id: inputs, label: Inputs, color: "#123693", glyph: strip }
      - { id: pair, label: Pair, color: "#0072B2", glyph: matrix }
      - { id: single, label: Single, color: "#E69F00", glyph: strip }
    nodes:
      - { id: search, label: Genetic search, kind: drum, role: input }
      - { id: embed, label: Input embedder, sublabel: "3 blocks", weight: 3 }
      - { id: msa, label: MSA module, sublabel: "4 blocks", weight: 4, glyph: matrix, role: encoder }
      - { id: pairformer, label: Pairformer, sublabel: "48 blocks", weight: 48, role: attention }
      - { id: diff, label: Diffusion module, sublabel: "3 + 24 + 3 blocks", weight: 30, role: decoder }
      - { id: conf, label: Confidence module, sublabel: "4 blocks", weight: 4, role: output }
    edges:
      - { from: search, to: embed, track: inputs }
      - { from: embed, to: msa, track: pair }
      - { from: msa, to: pairformer, track: pair }
      - { from: pairformer, to: diff, track: single }
      - { from: diff, to: conf, track: inputs }
      - { from: pairformer, to: msa, recycle: true, label: Recycling }
  - id: benchmark
    title: Complex structure prediction accuracy across benchmarks
    plot:
      kind: bar
      width: 520
      height: 240
      yLabel: Success (%)
      yDomain: [0, 100]
      showValues: false
      bars:
        - { label: "AF3\n2019 cut-off", value: 76.4, error: 4.1, role: accent, highlight: true }
        - { label: "AutoDock\nVina", value: 52.3, error: 4.8, role: neutral }
        - { label: "RoseTTAFold\nAll-Atom", value: 42.0, error: 4.5, role: neutral }
      significance:
        - { from: "AF3\n2019 cut-off", to: "AutoDock\nVina", label: "***" }
        - { from: "AutoDock\nVina", to: "RoseTTAFold\nAll-Atom", label: "**" }
```

---

## Optional Primitives (Use Only When Helpful)

- **`ml-block` (`examples/system-ml-block-advanced.yaml`)**:
  - Zoom-out callout cone: set `zoomFrom: <nodeId>` on a detail group (`DeepSeek-V3` / `Grounding DINO`).
  - Dual-stream spanning block: set `spanGroups: [stream_c, stream_x]` on a shared node (`SD3 MM-DiT`).
  - 3D feature volume: set `kind: tensor-cube`. Crossing wires automatically receive crisp white-halo jump bridges.
- **`systems-blueprint` (`examples/system-systems-blueprint-advanced.yaml`)**:
  - Cross-node dash-dot pool slicing: add a group with `variant: pool` and `spanNodes: [dram0, dram1, dram2]` (`Mooncake`).
  - Pipeline/Gantt execution timeline: `plot: { kind: timeline, lanes: [...], blocks: [...], markers: [...], dependencies: [...] }` (`MegaScale` 1F1B / `Sarathi-Serve`).
  - In-plot zoom inset & dual Y-axis: add `inset: { xDomain, yDomain, position, label }` and `y2Label` / `y2Domain` + `yAxis: right` on line/scatter series.
- **`clean-flow` (`examples/system-clean-flow.yaml`)**:
  - Numbered stage swimlanes (`LR` columns or `TB` tiers): set `badge: "01"` on top-level `groups`.
  - Use `role: attention` (indigo hero), `memory` (sky), `output` (emerald), `loss` (rose guardrail), `dimmed: true` (future/disabled), plus `drum`, `strata`, `table`, and `recycle: true` feedback arcs.
- **`nature-editorial` (`examples/system-nature-editorial-advanced.yaml`)**:
  - Full parallel overhead highways: declare 2+ `tracks:` and tag edges with `track: <id>`; add `recycle: true` for the bottom slate return pill (`AlphaFold 3`).
  - Bar + beeswarm replicate overlay: add `points: [72.1, 74.8, ...]` to `bars` (or `points: [[...], ...]` to `grouped-bar` series).
  - Correlation / diverging heatmap: `plot: { kind: heatmap, triangle: lower | upper | full, palette: diverging | sequential | viridis, rows, cols, values, cellLabels, colorbarLabel }`.
  - Direct end-of-curve labels: set `directLabels: true` on `line` plots.
