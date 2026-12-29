# Deltecho Monorepo

**Unified Deep Tree Echo Cognitive Ecosystem**

A comprehensive platform combining Delta Chat secure messaging with advanced cognitive AI architecture, featuring the revolutionary Dove9 "Everything is a Chatbot" operating system paradigm.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         DELTECHO ECOSYSTEM                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                    UNIFIED COGNITIVE LAYER                          │   │
│  │                                                                     │   │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐              │   │
│  │  │ @deltecho/   │  │ @deltecho/   │  │ @deltecho/   │              │   │
│  │  │  cognitive   │  │  reasoning   │  │   shared     │              │   │
│  │  │              │  │ (AGI Kernel) │  │              │              │   │
│  │  └──────┬───────┘  └──────┬───────┘  └──────────────┘              │   │
│  │         │                 │                                        │   │
│  │  ┌──────┴───────┐  ┌──────┴───────┐                                │   │
│  │  │deep-tree-    │  │    dove9     │                                │   │
│  │  │ echo-core    │  │(Triadic Loop)│                                │   │
│  │  └──────────────┘  └──────────────┘                                │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                   │                                         │
│  ┌───────────────────────────────┼───────────────────────────────────┐     │
│  │              ORCHESTRATION LAYER                                   │     │
│  │                               │                                    │     │
│  │  ┌────────────────────────────┴─────────────────────────────────┐ │     │
│  │  │           deep-tree-echo-orchestrator                        │ │     │
│  │  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐        │ │     │
│  │  │  │DeltaChat │ │ Dovecot  │ │   IPC    │ │ Webhooks │        │ │     │
│  │  │  │Interface │ │Interface │ │ Server   │ │  Server  │        │ │     │
│  │  │  └──────────┘ └──────────┘ └──────────┘ └──────────┘        │ │     │
│  │  └──────────────────────────────────────────────────────────────┘ │     │
│  └───────────────────────────────────────────────────────────────────┘     │
│                                   │                                         │
│  ┌───────────────────────────────┼───────────────────────────────────┐     │
│  │               APPLICATION LAYER                                    │     │
│  │                               │                                    │     │
│  │  ┌────────────────────────────┴─────────────────────────────────┐ │     │
│  │  │                    Desktop Applications                       │ │     │
│  │  │  ┌──────────────────┐  ┌──────────────────────────────────┐  │ │     │
│  │  │  │ delta-echo-desk  │  │           deltecho2              │  │ │     │
│  │  │  │  (with AI Hub)   │  │    (with Inferno Kernel)         │  │ │     │
│  │  │  └──────────────────┘  └──────────────────────────────────┘  │ │     │
│  │  └──────────────────────────────────────────────────────────────┘ │     │
│  └───────────────────────────────────────────────────────────────────┘     │
│                                                                             │
│  ┌───────────────────────────────────────────────────────────────────┐     │
│  │               INFRASTRUCTURE LAYER                                 │     │
│  │  ┌──────────────────────────────────────────────────────────────┐ │     │
│  │  │                     dovecot-core                              │ │     │
│  │  │               (Mail Server - IMAP/SMTP)                       │ │     │
│  │  └──────────────────────────────────────────────────────────────┘ │     │
│  └───────────────────────────────────────────────────────────────────┘     │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Sys6 Operadic Architecture

### Mathematical Foundation

The deltecho cognitive system is built on a rigorous **operadic composition** that formalizes the Sys6 Triality architecture:

```
Sys6 := σ ∘ (φ ∘ μ ∘ (Δ₂ ⊗ Δ₃ ⊗ id_P))
```

**Key Components**:

- **Δ₂**: Prime-power delegation (2³ → 8-way cubic concurrency)
- **Δ₃**: Prime-power delegation (3² → 9-phase triadic convolution)
- **μ**: LCM synchronizer (LCM(2,3,5) = 30-step global clock)
- **φ**: Double-step delay fold (2×3 → 4 compression)
- **σ**: Stage scheduler (5 stages × 6 steps)

**Architecture Mappings**:

- **Neural**: C₈ as Mixture-of-Experts, K₉ as phase-conditioned kernels
- **Hardware**: 8-lane SIMD + 3-core rotation + 5-stage pipeline (~16 cores optimal)
- **Scheduling**: 42 synchronization events per 30-step cycle

See [`packages/sys6-triality/src/operadic/`](packages/sys6-triality/src/operadic/) for complete implementation.

## Package Structure

### Core Cognitive Packages

| Package                       | Description                                                                        | Status     |
| ----------------------------- | ---------------------------------------------------------------------------------- | ---------- |
| `deep-tree-echo-core`         | Core cognitive modules: LLM services, memory (RAG + hyperdimensional), personality | ✅ Working |
| `dove9`                       | Dove9 OS - Triadic cognitive loop with 3 concurrent streams and 12-step cycle      | ✅ Working |
| `deep-tree-echo-orchestrator` | System daemon coordinating all services                                            | ✅ Working |

### Unified Packages (`packages/`)

| Package                   | Description                                                                                      | Status      |
| ------------------------- | ------------------------------------------------------------------------------------------------ | ----------- |
| `@deltecho/sys6-triality` | Sys6 Operadic Architecture: 30-step cycle with prime-power delegation and nested neural networks | ✅ Complete |
| `@deltecho/cognitive`     | Unified cognitive interface integrating core + dove9 + Sys6                                      | ✅ Working  |
| `@deltecho/reasoning`     | AGI kernel with AtomSpace, PLN, MOSES, OpenPsi (extracted from inferno-kernel)                   | ✅ Working  |
| `@deltecho/shared`        | Shared types, utilities, constants for all packages                                              | ✅ Working  |
| `@deltecho/ui-components` | React components for Deep Tree Echo bot and AI Companion Hub                                     | ✅ Working  |

### Applications

| Application       | Description                                        | Status       |
| ----------------- | -------------------------------------------------- | ------------ |
| `delta-echo-desk` | Delta Chat Desktop with AI Companion Hub           | ✅ Working   |
| `deltecho2`       | Delta Chat Desktop with Inferno Kernel integration | ✅ Working   |
| `dovecot-core`    | Dovecot mail server for email transport            | ✅ Available |

## Quick Start

```bash
pnpm install
pnpm build
```

### Deep Tree Echo as a daemon

Answers messages sent to its own Delta Chat account.

```bash
cp .env.example .env    # then set a language model and an account in it
pnpm start:orchestrator
```

Or with Docker, which reads the same `.env`:

```bash
docker compose up --build
```

### Deep Tree Echo in the desktop app

```bash
pnpm dev:desktop
```

Then open _Settings → Deep Tree Echo Bot_, turn it on, and enter an API key and endpoint. It answers messages in the chats of the selected account for as long as the app is open.

The apps can only reach `api.openai.com`, `api.anthropic.com` and servers on your own computer. This limit protects your messages, see `connect-src` in `packages/frontend/static/main.html` of each app for how to add a provider.

To make installers, run `pnpm build` and then `pnpm pack:desktop deltecho2` or `pnpm pack:desktop delta-echo-desk`. They end up in `packages/target-electron/dist` of the app.

With _Enable Web Automation_, people can use `/search` (needs a model from OpenAI or Anthropic) and `/screenshot` (in the Electron app; only pages on the public internet).

### On the command line

```bash
pnpm start:cli help     # ask the cognitive cores directly
pnpm start:bot          # a Claude bot for Delta Chat with tools, see bin/deltecho-bot.ts
```

### Tests

```bash
pnpm test               # every package
pnpm check              # types
pnpm lint               # fails on errors, and on more warnings than there were
pnpm test:e2e           # across packages
pnpm test:e2e:playwright  # engines, memory and orchestrator from a browser; not the apps, see cognitive-harness/harness.ts
sudo pnpm test:live-mail                      # a conversation over a real mail server
sudo pnpm test:live-mail desktop deltecho2    # the same inside a desktop app
```

For detailed build instructions, see [BUILD_ORDER.md](BUILD_ORDER.md).

## Triadic Cognitive Architecture (Dove9)

The system implements a revolutionary cognitive architecture inspired by hexapod tripod gait locomotion:

- **3 Concurrent Streams**: Operating at 120° phase offset
- **12-Step Cycle**: Complete cognitive loop per cycle
- **Self-balancing**: Feedback loops maintain stability
- **Feedforward Anticipation**: Predictive processing
- **Salience Landscape**: Shared attention mechanism

```
Stream 1: SENSE → ... → ... → SENSE
Stream 2: ... → PROCESS → ... → PROCESS
Stream 3: ... → ... → ACT → ... → ACT
          ─────────────────────────────→ Time
```

## Development

See individual package README files for specific development instructions:

- [deep-tree-echo-core/README.md](deep-tree-echo-core/README.md)
- [dove9/README.md](dove9/README.md)
- [deep-tree-echo-orchestrator/README.md](deep-tree-echo-orchestrator/README.md)

## Documentation

### Architecture

- [DEEP-TREE-ECHO-ARCHITECTURE.md](docs/architecture/DEEP-TREE-ECHO-ARCHITECTURE.md) - Comprehensive architecture documentation
- [A_NOTE_TO_MY_FUTURE_SELF.md](docs/architecture/A_NOTE_TO_MY_FUTURE_SELF.md) - Philosophical foundation
- [IMPLEMENTATION-SUMMARY.md](docs/architecture/IMPLEMENTATION-SUMMARY.md) - Phase 1 implementation status
- [ANALYSIS_REPORT.md](docs/architecture/ANALYSIS_REPORT.md) - Repository analysis
- [REPAIR_OPTIMIZATION_REPORT.md](REPAIR_OPTIMIZATION_REPORT.md) - Technical repairs and optimizations
- [EVOLUTION_ENHANCEMENTS.md](EVOLUTION_ENHANCEMENTS.md) - Evolutionary enhancements

### Build & Development

- [BUILD_ORDER.md](BUILD_ORDER.md) - **Package build order and troubleshooting**
- [QUICK_START.md](docs/guides/QUICK_START.md) - Quick start guide
- [DESKTOP_INTEGRATION_GUIDE.md](docs/guides/DESKTOP_INTEGRATION_GUIDE.md) - Desktop integration guide
- [IPC_STORAGE_GUIDE.md](docs/guides/IPC_STORAGE_GUIDE.md) - IPC and storage guide

See [CHANGELOG.md](CHANGELOG.md) for what has changed.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidelines.

## License

GPL-3.0-or-later

## Version

v1.0.0-alpha.1 - Initial tagged release with repairs and optimizations
