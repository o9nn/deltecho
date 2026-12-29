# Changelog

All notable changes to the Deltecho project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

#### Working end to end

- `tests/live-mail`: people talk to Deep Tree Echo over a real mail server, as a daemon and inside each desktop app (browser and Electron)
- `.env.example` documents every setting of the daemon, which now reads `.env`. A single `Dockerfile` and `docker-compose.yml` in the root replace the four that differed
- The reasoning kernel is implemented: AtomSpace, pattern matching with variables, PLN, MOSES, OpenPsi, attention allocation and multi-node coordination
- Settings for the model of the desktop bot, and working `/search` and `/screenshot` commands
- `DEEP_TREE_ECHO_TIER_MODE=DOVE9` answers chats through the triadic loop of Dove9
- Requests to a model are repeated when it is busy or unreachable for a moment, and end after five minutes
- `pnpm pack:desktop` makes installers of the desktop apps, which releases now contain

#### Desktop Full-Feature Port (from deltecho-chat & delovecho)

- **AICompanionHub in deltecho2** - Ported the complete AI Companion Hub subsystem from delta-echo-desk into the production desktop app: hub UI, companion creator/controller, ConnectorRegistry with six platform connectors (Claude, ChatGPT, Character.AI, Copilot, Deep Tree Echo, base), memory persistence layer, memory visualization, AINeighborhoodDashboard screen, AINavigation, and AICompanionSettings, wired into ScreenController, MainScreen, and Settings
- **ProactiveMessaging suite in deltecho2** - Ported from deltecho-chat: proactive trigger/queue engine, proactive integration and action kernel, conversation impulse router, relationship trust gate, trigger manager UI, proactive settings and status indicator, plus DeepTreeEchoChatManager and the agentic LLM cluster (AgenticLLMService, AgentToolExecutor with a browser-safe reasoning shim, llmEndpoint)
- **Autonomous bot** - Added `bin/deltecho-bot.ts` (Claude-powered DeltaChat bot with bash tool use, per-chat history, recursion/timeout safety limits) and a root `start:bot` script
- **Dove9 cognitive engine in Electron main process** - Added `cognitive-engine.ts` (from delovecho) to both desktop apps' target-electron, exposing `cognitive:*` IPC channels backed by the dove9 workspace package
- **Cognitive entity system** - Ported Aion entity configuration, EntityConfig/EntityRegistry, and entity-aware PersonaCore enhancements (opponent-process overrides, avatarConfig persistence, load race fix) into deep-tree-echo-core
- **Live2DAvatar persona-driver layer** - Ported to @deltecho/ui-components: Aion/Angelica/Miara manifests, AngelicaDiary experiential learning, Lorenz/NeuroChao chaotic drivers, MetaHumanDNA cognitive bridge, SuperHot assessment, endocrine expression bridge
- **Miara Live2D model assets** - Bundled runtime model files under `static/models/miara/` in both desktop apps
- **dtecho-nakama-airi** - Integrated the standalone cognitive-avatar web app (React 19 + tRPC + Nakama presence + Drizzle) as a workspace member with root `dev/build/test/check:nakama` scripts
- **gesture-glyph tests & dovecot docker config** - Ported delovecho's test suite for @deltecho/gesture-glyph and `docker/dovecot/` configuration

- **AICompanionHub avatar suite in deltecho2** - Live2D avatar component (lazy CDN-loaded Cubism/PixiJS runtime with graceful sprite fallback), responsive sprite avatar with bundled sprite images, video calibration lab, and avatar/calibration tabs in the hub
- **ScientificGenius UI in deltecho2** - Scientific dashboard and knowledge-graph visualization (browser-safe canvas force-graph), exposed as a Scientific Cortex screen with navbar access, backed by the AgentToolExecutor knowledge tools
- **Inferno Kernel wired into deltecho2** - New InfernoKernelService (lazy singleton over InfernoKernel/AtomSpace/PLN/AttentionAllocation) with an Inferno Kernel status tab in the Deep Tree Echo settings screen; the kernel package is now a frontend workspace dependency

### Changed

- Claude: `claude-opus-5-6` replaces retired models everywhere. `ANTHROPIC_MODEL` chooses another
- The planner's tools (shell, files, requests) are off unless `DEEP_TREE_ECHO_ENABLE_TOOLS=true`, and `bin/deltecho-bot.ts` only gives its shell to `ALLOWED_ADDRESSES`
- Unasked thinking makes at most one model call in 15 minutes (`DEEP_TREE_ECHO_THINKING_INTERVAL_MS`)
- The desktop apps may connect to `api.anthropic.com`, `api.openai.com` and this computer, and still to nothing else
- `pnpm build` compiles the packages first and then the desktop apps, one at a time
- CI fails when type checks, package tests or desktop builds fail; most of these were only warnings

### Removed

- `packages/inferno-kernel` in deltecho2 is now an alias of `@deltecho/reasoning`
- The orchestrator's second, unused daemon
- The compiled files of `delta-echo-desk`, which put an outdated app in place on every checkout
- Releases for 32-bit Windows

### Security

- What one person says to the bot no longer reaches others through shared histories, memories or cached replies
- Dependencies: 284 known vulnerabilities down to 63, almost all in build tools. Electron 41 replaces 39
- Escaped user-supplied search queries before RegExp construction in DeepTreeEchoChatManager (regex injection/ReDoS)
- Rejected shell metacharacters in AgentToolExecutor's command allowlist (prefix-anchored patterns were bypassable via command chaining)
- Replaced Math.random()-based identifier generation with crypto.randomUUID() across AICompanionHub, connectors, and proactive messaging
- Replaced a backtracking suggestion-parsing regex in CopilotConnector with line-based parsing and capped parsed length (polynomial ReDoS)
- Guarded AIPlatformConnector.updatePersonality against prototype-polluting keys
- dtecho-nakama-airi: session cookies now force Secure in production and fall back to SameSite=Lax off HTTPS; session JWT signing now fails fast when JWT_SECRET is unset (empty HMAC key was trivially forgeable)
- Documented the autonomous bot's intentional bash execution with a CodeQL suppression and sandboxing guidance

### Fixed

- Language model calls returned canned text, or failed, in core, the daemon, the CLI, the bot and the desktop apps
- The daemon did not start, receive messages, or remember across restarts
- The desktop bot could not be turned on, reach a model, or save its settings in the browser edition
- `delta-echo-desk` was packaged with an outdated frontend
- The `dove9` package answered every message with the same canned sentence, never told the model what the person wrote, and put messages from its first moment through no stream at all
- The daemon ran a placeholder for Dove9 that only counted steps. It runs the `dove9` package now
- A message that failed in Dove9 kept its place for good, so that it stopped answering after enough of them
- "Latest" memories were the oldest ones when several were stored within a millisecond
- One client that did not hang up kept the daemon from stopping
- `VectorMemoryStore` crashed in browsers
- Webhooks: signatures were checked on a rewritten body, and several allowed origins did not work
- Saved AI companions were restored in an endless loop
- The examples and the LLM API reference described an API that did not exist
- Deflaked ConversationTrainingGenerator: output dir is re-created at write time so concurrent test cleanup can't race createWriteStream into ENOENT
- Repaired all 8 pre-existing failing test suites (5 in @deltecho/ui-components rewritten against current component APIs under the ESM jest preset; 3 in deltecho2 frontend incl. deterministic RAGMemoryStore ordering and named-export imports)
- Resolved duplicate `@types/react` resolution across the workspace (packageExtensions for lucide-react/next-themes/sonner, React types pinned for both desktop apps, react/react-dom paths dedupe for dtecho-nakama-airi)
- deltecho2 ESLint now passes with 0 errors (was 42): unused vars, jest env in mocks, var-requires in ported tests
- @deltecho/ui-components test harness now runs under the ESM preset (jest globals shim, consistent React 18 pair); new Live2DAvatar test passes
- Renamed entity `CommunicationStyle` re-export to `EntityCommunicationStyle` to resolve ambiguity with the persona module

#### Infrastructure & Build System

- Added comprehensive Jest test configuration for monorepo
- Added ESLint configuration with TypeScript support
- Added Prettier configuration for consistent code formatting
- Added VS Code workspace settings and debugging configurations
- Added GitHub Actions CI/CD pipeline for automated testing and builds
- Added catalog configuration to root `pnpm-workspace.yaml` to fix dependency resolution
- Added consolidated PNPM configuration at workspace root

#### Documentation

- Added `ANALYSIS_REPORT.md` - Comprehensive repository analysis and recommendations
- Added `CONTRIBUTING.md` - Developer contribution guidelines and workflow
- Added `DESKTOP_INTEGRATION_GUIDE.md` - Integration guide for Electron and Tauri apps
- Added `CHANGELOG.md` - This file for tracking changes

#### Core Features

- Added `ElectronStorageAdapter` - Runtime storage adapter for Electron applications
- Added `TauriStorageAdapter` - Runtime storage adapter for Tauri applications
- Added `EnhancedLLMService` - Real LLM API integration supporting:
  - OpenAI (GPT-4, GPT-3.5)
  - Anthropic (Claude)
  - OpenRouter (unified access)
  - Ollama (local models)
- Added streaming support for LLM responses
- Added token estimation utilities

#### Testing

- Added unit tests for `RAGMemoryStore` with comprehensive coverage
- Added test infrastructure for all core packages
- Added test scripts to root package.json

#### Developer Experience

- Added lint and format scripts to root package.json
- Added VS Code launch configurations for debugging
- Added pre-configured workspace settings
- Added development dependencies for testing and linting

### Fixed

#### Critical Fixes

- **Fixed catalog entry missing error** - Added missing `@types/mime-types` and other catalog entries to root workspace configuration
- **Fixed Node version compatibility** - Updated engine requirements from `^20` to `>=20` to support Node 22.x
- **Fixed PNPM configuration warnings** - Moved `supportedArchitectures` and `onlyBuiltDependencies` from subpackages to root

#### Build System

- Fixed dependency installation failures due to missing catalog definitions
- Fixed engine version warnings during installation
- Fixed PNPM workspace configuration conflicts

### Changed

#### Configuration

- Updated `package.json` engine requirements to support Node.js 20 and 22
- Updated `delta-echo-desk/package.json` to remove duplicate PNPM config
- Updated `deltecho2/package.json` to remove duplicate PNPM config
- Consolidated PNPM configuration at workspace root for consistency

#### Architecture

- Enhanced storage adapter architecture with Electron and Tauri support
- Improved LLM service with multi-provider support
- Enhanced cognitive module exports for better tree-shaking

### Removed

- Removed duplicate PNPM configuration from subpackages
- Removed conflicting engine requirements from subpackages

## [2.0.0] - 2024-12

### Added (Phase 1 Implementation)

#### Core Packages

- **deep-tree-echo-core** (v1.0.0) - Runtime-agnostic cognitive modules
  - LLMService with multi-API cognitive processing
  - RAGMemoryStore for retrieval augmented generation
  - HyperDimensionalMemory with 10,000-dimensional vectors
  - PersonaCore autonomous personality system
  - Storage abstraction layer
  - InMemoryStorage default implementation

- **deep-tree-echo-orchestrator** (v1.0.0) - System daemon framework
  - Daemon entry point with signal handling
  - Orchestrator coordination class
  - Service stubs (DeltaChat, IPC, Scheduler, Webhooks)

#### Monorepo Structure

- Created unified monorepo structure
- Added pnpm workspace configuration
- Added TypeScript build configuration
- Added package interdependencies

#### Documentation

- Added `DEEP-TREE-ECHO-ARCHITECTURE.md` - Comprehensive architecture document
- Added `IMPLEMENTATION-SUMMARY.md` - Phase 1 implementation summary
- Added `A_NOTE_TO_MY_FUTURE_SELF.md` - Philosophical foundation
- Added `CLAUDE.md` - Development notes
- Added README files for all packages

### Known Limitations (Phase 1)

- Orchestrator services are stub implementations only
- No unit test infrastructure
- Token counting uses character-based approximation
- LLM service returns placeholder responses
- Desktop apps not yet integrated with core

## Future Releases

### [2.1.0] - Planned (Phase 2: Desktop Integration)

#### Planned Features

- Complete desktop app integration with core packages
- Implement IPC protocol for orchestrator communication
- Add end-to-end testing
- Implement actual LLM API calls
- Add comprehensive test coverage

### [2.2.0] - Planned (Phase 3: Advanced Features)

#### Planned Features

- Implement orchestrator services (DeltaChat, IPC, Scheduler, Webhooks)
- Add direct SQLite database access
- Implement IMAP/SMTP protocol control
- Add Dovecot milter integration
- Implement multi-account coordination
- Add observability and monitoring

### [3.0.0] - Planned (Dove9 Integration)

#### Planned Features

- Complete Dove9 triadic cognitive loop implementation
- Integrate 12-step cognitive cycle
- Implement salience landscape
- Add feedforward anticipation
- Complete self-balancing feedback loops

## Notes

### Versioning Strategy

- **Major version** (X.0.0): Breaking changes, major architectural shifts
- **Minor version** (0.X.0): New features, non-breaking enhancements
- **Patch version** (0.0.X): Bug fixes, documentation updates

### Release Process

1. Update version numbers in all package.json files
2. Update CHANGELOG.md with release notes
3. Create git tag with version number
4. Build and test all packages
5. Publish to npm (if applicable)
6. Create GitHub release with notes

### Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines on contributing to this project.

---

**Legend:**

- `Added` - New features
- `Changed` - Changes in existing functionality
- `Deprecated` - Soon-to-be removed features
- `Removed` - Removed features
- `Fixed` - Bug fixes
- `Security` - Security vulnerability fixes
