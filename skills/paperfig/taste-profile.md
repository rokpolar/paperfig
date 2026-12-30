# PaperFig Default Taste Profile

> Curated default style profile shipped with PaperFig. Edit these rules or examples anytime to match your preferred paper or README aesthetic.

## Default Aesthetic Rules (Anti-Slop Publication Standard)

- **Academic Paper Default Theme**: Prefer `theme: neurips` (muted academic pastel washes, hairline `1.05px` strokes, crisp `rx=4` corners, TikZ Stealth arrowheads, borderless edge labels), or `minimal-mono` / `ieee` / `nature`.
- **GitHub README Default Theme**: Prefer `theme: github-light` / `github-dark` (`soft-tint` flat whitepaper look — never `left-accent` stripes or SaaS `glass` cards unless explicitly requested).
- **No AI/SaaS Chrome**: Avoid vertical left-accent bars, Lucide UI icons on paper diagrams, pill-tag clouds (`tags:`), bullet walls (`details:`), and oversized marketing subtitles. Let clean geometry, restrained muted color, and LaTeX typography carry the figure.
- **Flow Orientation**: Prefer `direction: LR` (horizontal left-to-right) with `group.direction: TB` for parallel sub-modules.
- **Abstraction Density**: Default to **`minimal`** (concise 2–4 word `label` + short `sublabel` or `$LaTeX$` expression). Only add `details:`/`tags:` when the user explicitly requests a detailed spec sheet.
- **Container Grouping (Quiet Regions)**: Use 1–3 subtle hairline `groups` (`style: solid` or `dashed`, neutral/muted role) with quiet titles — avoid loud colored group pill badges.

## Summary Profile

| Dimension | Default Preference |
| --- | --- |
| Paper Theme | `neurips` |
| README Theme | `github-light` |
| Flow Direction | `LR` |
| Abstraction Density | `balanced` |
| Grouping Style | `balanced` |
| Math / Formulas | `balanced` |
| Skip / Feedback Arcs | `balanced` |

## Golden Reference Examples (Match This Visual Craft)

### Example 1: Draft-and-Verify Speculative Decoding (PAPER)
*Prompt*: Draw a Speculative Decoding inference diagram showing a fast small Draft Model proposing K tokens, parallel verification by the large Target LLM, rejection sampling gate, and KV-cache rollback.

```yaml
title: Draft-and-Verify Speculative Decoding
theme: neurips
direction: LR
spacing:
  node: 26
  layer: 54
  group: 18

nodes:
  - id: pref
    label: Context $x_{1:t}$
    shape: pill
    role: input
  - id: small
    label: Draft LLM $q_\phi$
    sublabel: Autoregressive $K$
    shape: box
    role: encoder
  - id: big
    label: Target LLM $p_\theta$
    sublabel: Parallel Scoring
    shape: stack
    role: attention
  - id: samp
    label: Rejection Sampler
    sublabel: Exact $p_\theta$ Dist.
    shape: diamond
    role: accent
  - id: kv
    label: Shared KV Cache
    sublabel: Truncate on Reject
    shape: cylinder
    role: memory
  - id: tok
    label: Next Prefix
    shape: pill
    role: output

edges:
  - {from: pref, to: small}
  - {from: small, to: big, label: '$K$ Drafts'}
  - {from: big, to: samp}
  - {from: samp, to: tok, label: Accepted}
  - {from: samp, to: kv, style: dashed, label: Sync}
```

### Example 2: Sparse MoE Layer (PAPER)
*Prompt*: Draw a Sparse Mixture-of-Experts (MoE) Transformer layer for a NeurIPS paper showing input tokens, top-k router gating, parallel expert FFNs, weighted combination, and residual connection.

```yaml
title: Sparse MoE Layer
theme: neurips
direction: LR
spacing:
  node: 24
  layer: 48
  group: 18

groups:
  - id: g_experts
    label: Parallel Experts
    badge: Top-2
    role: attention
    style: dashed

nodes:
  - id: x
    label: Input $x$
    shape: pill
    role: input
  - id: gate
    label: Router
    shape: diamond
    role: accent
  - id: e1
    label: Expert 1
    shape: rounded
    role: encoder
    group: g_experts
  - id: e2
    label: Expert 2
    shape: rounded
    role: encoder
    group: g_experts
  - id: en
    label: Expert $N$
    shape: rounded
    role: freeze
    dashed: true
    group: g_experts
  - id: mix
    label: '$\sum$'
    shape: circle
    role: neutral
  - id: y
    label: Output $y$
    shape: pill
    role: output

edges:
  - {from: x, to: gate}
  - {from: gate, to: e1, label: '$g_1$'}
  - {from: gate, to: e2, label: '$g_2$'}
  - {from: gate, to: en, style: dotted}
  - {from: e1, to: mix}
  - {from: e2, to: mix}
  - {from: en, to: mix, style: dotted}
  - {from: mix, to: y}
  - from: x
    to: mix
    label: Residual
    style: dashed
    curve: curved
    fromSide: bottom
    toSide: bottom
    arc: 56
```

### Example 3: Local-First CRDT Sync Engine (README)
*Prompt*: Draw a GitHub README diagram for a local-first collaborative app using CRDTs, IndexedDB offline storage, WebSocket sync relay, and conflict-free merge across devices.

```yaml
title: Local-First CRDT Sync Engine
theme: blueprint
direction: LR
spacing:
  node: 26
  layer: 54
  group: 18

groups:
  - id: g_client
    label: Browser / Desktop Client
    badge: Offline-First
    role: encoder
    style: dashed

nodes:
  - id: ui
    label: Reactive UI
    sublabel: 0ms Local Writes
    shape: pill
    role: input
    group: g_client
  - id: crdt
    label: CRDT Document
    sublabel: Automerge / Yjs
    shape: rounded
    role: encoder
    group: g_client
  - id: idb
    label: IndexedDB
    sublabel: Local Persistence
    shape: cylinder
    role: memory
    group: g_client
  - id: relay
    label: WebSocket Relay
    sublabel: Delta Broadcast
    shape: diamond
    role: attention
  - id: peer
    label: Peer Devices
    sublabel: Conflict-Free Merge
    shape: stack
    role: output

edges:
  - {from: ui, to: crdt, arrow: both, label: Mutate}
  - {from: crdt, to: idb, arrow: both, style: dashed, label: Persist}
  - {from: crdt, to: relay, arrow: both, label: Deltas}
  - {from: relay, to: peer, arrow: both, label: Sync}
```

### Example 4: Multi-Agent Coding Swarm (README)
*Prompt*: Draw a GitHub README architecture for a multi-agent coding swarm with a Coordinator, shared task board, isolated Git worktree workers (Coder, Reviewer, Tester), and final PR merger.

```yaml
title: Multi-Agent Coding Swarm
subtitle: Parallel Git worktrees coordinated via shared message board
theme: github-light
direction: LR
spacing:
  node: 24
  layer: 54
  group: 18

groups:
  - id: g_swarm
    label: Isolated Worktree Agents
    badge: Parallel
    role: decoder
    style: dashed

nodes:
  - id: goal
    label: Issue / Spec
    shape: pill
    role: input
  - id: coord
    label: Coordinator
    sublabel: Plan & Dispatch
    shape: rounded
    role: attention
  - id: coder
    label: Coder Agents
    sublabel: Branch Worktrees
    shape: stack
    role: encoder
    group: g_swarm
  - id: rev
    label: Reviewer Agent
    sublabel: Diff Audit
    shape: rounded
    role: accent
    group: g_swarm
  - id: test
    label: Verifier Agent
    sublabel: Build + Test
    shape: rounded
    role: decoder
    group: g_swarm
  - id: pr
    label: Merged PR
    shape: pill
    role: output

edges:
  - {from: goal, to: coord}
  - {from: coord, to: coder, label: Tasks}
  - {from: coder, to: rev, label: Diff}
  - {from: coder, to: test, label: Branch}
  - {from: rev, to: pr}
  - {from: test, to: pr, label: Green CI}
```
