# Deep Tree Echo Orchestrator

System-level orchestrator daemon for Deep Tree Echo AI that coordinates functionality across desktop applications and DeltaChat infrastructure.

## Overview

The orchestrator acts as a central coordinator that:

- **Manages DeltaChat Integration**: Direct access to DeltaChat core via JSON-RPC
- **Coordinates Desktop Apps**: IPC server for communication with delta-echo-desk and deltecho2
- **Enables Autonomous Operation**: Background daemon that runs 24/7
- **Schedules Tasks**: Cron-like scheduling for proactive actions
- **Provides External Integration**: Webhook server for external services

## Architecture

```
┌─────────────────────────────────────────────────────┐
│          Deep Tree Echo Orchestrator                │
├─────────────────────────────────────────────────────┤
│  ┌────────────────┐  ┌────────────────────────────┐ │
│  │ DeltaChat      │  │ IPC Server                 │ │
│  │ Interface      │  │ (Desktop App Communication)│ │
│  └────────────────┘  └────────────────────────────┘ │
│  ┌────────────────┐  ┌────────────────────────────┐ │
│  │ Task Scheduler │  │ Webhook Server             │ │
│  │ (Cron-like)    │  │ (External Integration)     │ │
│  └────────────────┘  └────────────────────────────┘ │
└─────────────────────────────────────────────────────┘
```

## Usage

From the root of the repository:

```bash
pnpm install && pnpm build
cp .env.example .env
pnpm start:orchestrator
```

Everything is configured with environment variables, which [.env.example](../.env.example) explains. The daemon reads `.env` from the folder it is started in. It needs

- a language model: a key for OpenAI, Claude or OpenRouter, or a local server such as Ollama
- a Delta Chat account: the address and password of a mailbox, or a chatmail setup code

The daemon runs `deltachat-rpc-server` itself, so nothing else has to be installed. Accounts, memories and identity are kept in `~/.deep-tree-echo`.

In Docker, `docker compose up --build` in the root of the repository does the same, with the state in a volume.

### What it listens on

| What                                     | Where                                         |
| ---------------------------------------- | --------------------------------------------- |
| Desktop apps                             | a socket, `IPC_SOCKET_PATH` or `IPC_TCP_PORT` |
| Webhooks, `/health`                      | `WEBHOOK_PORT`, 3000 by default               |
| Mail from Dovecot (milter), if available | `DEEP_TREE_ECHO_MILTER_SOCKET`                |

### What it may do

By default the bot only talks. `DEEP_TREE_ECHO_ENABLE_TOOLS=true` lets its planner run commands, use files and make requests. People who write to the bot influence its plans, so only turn this on where you would let them do that themselves.

It also thinks when nobody wrote to it. `DEEP_TREE_ECHO_THINKING_INTERVAL_MS` limits how often that costs a call to the language model.

## Tests

```bash
pnpm --filter deep-tree-echo-orchestrator test
sudo pnpm test:live-mail    # the daemon on a real mail server, see tests/live-mail
```

## License

GPL-3.0-or-later
