# PaperFig YAML DSL Reference

## Top-Level Keys

```yaml
title: Short Diagram Title
subtitle: Optional one-line subtitle
caption: "Optional LaTeX paper caption."
theme: neurips       # Paper: neurips | cvpr-vivid | nature | ieee | minimal-mono | handdrawn-paper
                     # README: github-light | github-dark | stripe-clean | vercel-dark | blueprint | chalkboard
cardStyle: header-band # Optional override: soft-tint | header-band | left-accent | editorial | sketch | glass
direction: LR        # LR | TB | RL | BT
widthMode: double-col # auto | single-col | double-col
spacing:
  node: 22
  layer: 42
  group: 18
```

## Built-In Pure SVG Icons (`node.icon`)
`cpu` · `brain` · `database` · `shield` · `terminal` · `wifi` · `usb` · `search` · `bell` · `cloud` · `code` · `layers` · `lock` · `chart` · `spark` · `globe` · `server` · `tablet`

## Rich Detail Cards (`node.details` & `node.tags`)
Use `details` and `tags` to pack real technical specs, protocols, or equations inside a compact 2D card:
```yaml
nodes:
  - id: runtime
    label: LangGraph Agent Runtime
    shape: stack
    role: attention
    group: g_core
    details:
      - OpenAI Chat Completions with fallback
      - Max 8 read-only tool calls per turn
      - '$\mathcal{L}_{\text{FM}} = \mathbb{E}\|v_\theta - u_t\|_2^2$'
    tags: [5 Read Tools, No Orders]
```

## Shapes (`node.shape`)
- `rounded` (default module), `box` (sharp IEEE block), `pill` (input/output/endpoint)
- `stack` (repeated layers `×N`, ensemble, worker pool)
- `tensor` (3D feature map / latent cuboid / KV block)
- `cylinder` (database / vector store / SQLite / queue)
- `diamond` (router / policy gate / classifier)
- `circle` (compact operator like `'$+$'`, `'$\sum$'`)
- `note` (dashed loss / equation callout)

## Semantic Roles (`node.role`, `group.role`, `edge.role`)
`input` · `encoder` · `attention` · `decoder` · `output` · `loss` · `memory` · `freeze` · `accent` · `neutral`

## Inline LaTeX Math
Wrap TeX in single `$...$` inside **single-quoted YAML strings** so backslashes stay literal:
```yaml
label: 'Loss $\mathcal{L}$'
sublabel: '$\mathcal{L}_{\text{CE}} + \lambda \mathcal{L}_{\text{align}}$'
```
PaperFig compiles LaTeX via MathJax into **100% pure SVG `<path>` vectors** (no `<foreignObject>`, no webfonts).

## Groups & Edges
```yaml
groups:
  - id: g_block
    label: Fusion Block
    badge: "×N"
    role: attention
    style: dashed      # dashed | solid | subtle
    parent: g_outer    # optional nested group

edges:
  - { from: a, to: b, label: '$Q, K, V$' }
  - from: b
    to: a
    label: Feedback
    style: dashed      # solid | dashed | dotted
    curve: curved      # orthogonal | curved | straight
    arrow: end         # end | both | none
    role: loss
    fromSide: bottom   # auto | top | bottom | left | right
    toSide: bottom
    arc: 52
```
