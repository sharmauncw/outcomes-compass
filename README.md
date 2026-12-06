# Outcomes Compass

A Forge app for Confluence + Jira that brings public IPEDS outcomes insight —
peer benchmarking and the drivers behind graduation rates — into the tools
institutional research and planning teams already work in.

Built by Akanksha Sharma as a solo entry in **Codegeist 2026** (Atlassian's
global hackathon). Build completed November 28, 2026; competition submission
due December 22, 2026.

## What it does

- Resolves a peer set for any institution in the bundled public IPEDS extract
  (2,874 institutions).
- Computes peer medians and completion-gap flags from the IPEDS Outcomes Lab
  fact set (graduation-rate model R² 0.745, MAE 7.15 points on held-out
  2021–2023 data).
- Drafts Jira issues from benchmark findings, and answers planning questions
  through a Rovo agent backed by the same verified fact set.

## Layout

- `app/` — the Forge app: `manifest.yml`, a dependency-free computation core
  (`src/core/compass-core.js`) shared by the backend, the Custom UI, and the
  tests; the bundled IPEDS extract; and a node test suite (8 tests, all
  passing).
- `prototype/` — a local prototype that serves the Custom UI bundle with no
  Atlassian account required.
- `tools/` — the script that generates the IPEDS extract (generated data is
  never hand-edited).

## Run locally

```bash
node prototype/serve.js   # http://localhost:3000
cd app && npm test        # 8 tests
```

Data: public IPEDS data only (NCES). No institutional or student-level
private data is used anywhere in this project.
