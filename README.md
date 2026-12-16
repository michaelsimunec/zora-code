# Zora Code

[![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Claude Code](https://img.shields.io/badge/Claude%20Code-CLI-d97757)](https://docs.claude.com/en/docs/claude-code)
[![Tests: 209](https://img.shields.io/badge/tests-209%20passing-2ea44f)](#tests)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

Claude Code sessions in a browser tab on your own machine, with a home screen, a questions page and a side panel of tasks that come from a personal assistant. The assistant sits behind one small interface, and a mock version with made-up data is included, so the whole app runs with nothing else installed.

This is the public version of the terminal app I use every day with my own private assistant, Zora. The assistant itself is not in this repo. What is here is the app, the interface it talks through, and a mock backend that shows how the two fit together.

![Home](docs/images/home.jpg)

**[What it does](#what-it-does)** · **[How it fits together](#how-it-fits-together)** · **[Quick start](#quick-start)** · **[Configuration](#configuration)** · **[Your own backend](#plugging-in-your-own-backend)** · **[Tests](#tests)**

## What it does

Claude Code runs in a terminal, and a terminal knows nothing about the rest of my day. This app was built to put the two side by side: real Claude Code sessions in browser tabs, next to the tasks, decisions and questions my assistant is holding for me.

From there, the home screen suggests which sessions are worth starting now, each with the folder it runs in and a prompt to start it with. When a session ends, a short handoff note goes back to the assistant, so the next session (or the next day) picks up where this one stopped.

![Questions](docs/images/questions.jpg)

The Questions page gathers everything that waits on an answer: decisions a project is stuck on, tasks the assistant proposes, facts it wants confirmed. Each one can be answered in place.

![A Claude Code session](docs/images/session.jpg)

Each tab is a real Claude Code process on your machine, run through a pseudo terminal, so everything Claude Code does in a normal terminal works the same here. Closing a tab does not end the session right away. It keeps running for a while (30 minutes by default) and can be picked up again from the sidebar.

The side panel shows this week's tasks (or a project's own tasks when you are in its folder, as above), today's goals and calendar, and how the current session is going.

## How it fits together

```mermaid
flowchart TB
    UI["Browser UI<br/>Preact + xterm.js"]
    SVC["Local service<br/>Node, HTTP + WebSocket on 127.0.0.1"]
    IF{{"Backend interface<br/>src/backend.ts"}}
    MOCK["MockBackend<br/>made-up data in memory"]
    HTTP["HttpBackend<br/>your assistant over HTTP"]
    PTY["node-pty"]
    CLI["Claude Code CLI"]

    UI <-->|"HTTP + WebSocket, token"| SVC
    SVC <--> IF
    IF --> MOCK
    IF --> HTTP
    SVC <--> PTY
    PTY <--> CLI
```

The browser never talks to the assistant directly. The local service does, through one interface with twelve methods plus two properties: read tasks, goals, calendar, projects and questions; complete a task, answer a question, write a note, and a few more. `BACKEND_URL` decides which version is used. With it unset, the mock runs and nothing leaves the machine.

## Features

| Feature | What it does |
| --- | --- |
| Claude Code tabs | Real Claude Code sessions in the browser, through node-pty and xterm.js |
| Sessions that outlast the tab | A closed tab keeps its session running for a set time, then ends it and saves it to reopen later |
| Resume | Lists earlier Claude Code conversations in a folder, read from Claude Code's own transcripts |
| Home | Two to five sessions worth starting now, picked by `claude -p` from your tasks, goals and recent work |
| Questions | Every open decision, proposal and question from the assistant, answered in place |
| Side panel | Tasks, Today, Calendar, Waiting, Ask, the current session and its timeline, in a layout you can drag and fold |
| Handoff notes | A paragraph drafted from the session's timeline and diff, edited by you, saved to `HANDOFF.md` and sent to the assistant |
| Ship | The folder's checks, then commit, push and its own deploy, one step at a time, asking first |
| Composer | `@` to pick a file, `/` to pick a Claude Code command or skill |
| Docs | A read-only view of a folder's `docs/` pages |
| Themes | Light and dark, with matching Claude Code themes so the terminal fits the page |

## Quick start

You need macOS, or Linux with zsh, Node 22.13 or newer, pnpm 11, and [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in.

```bash
pnpm install
pnpm build
pnpm start
```

The service prints an address like `http://127.0.0.1:4710/?token=...`. Open it in your browser. The token is swapped for a cookie on the first visit, so later visits only need `http://127.0.0.1:4710`. Use 127.0.0.1 exactly: `localhost` is refused, since the service only accepts its own host name.

On the first run with no backend set, a demo workspace is made in `~/.zora-code/demo/projects`: three made-up projects, each with a README, tasks and a plan. Home, Questions and the panel all run on the mock, and Home's suggestions are written ahead for the demo instead of asking Claude.

## Configuration

Everything is set through environment variables.

| Variable | Default | What it sets |
| --- | --- | --- |
| `ZORA_CODE_PORT` | `4710` | The port on 127.0.0.1 |
| `ZORA_CODE_DATA` | `~/.zora-code` | Where sessions, settings and the folder list are kept |
| `BACKEND_URL` | unset | Your assistant's base URL. Unset means the mock backend |
| `BACKEND_TOKEN` | unset | Sent as `Authorization: Bearer <token>` when set |
| `PROJECTS_DIR` | `<data>/projects`, or `<data>/demo/projects` with the mock | One folder per backend project, named by its slug |
| `ZORA_CODE_CLAUDE_BIN` | `~/.local/bin/claude` | The Claude Code binary |
| `ZORA_CODE_DETACH_MINUTES` | `30` | How long a closed tab's session keeps running (also changeable in the sidebar) |
| `ZORA_CODE_LABEL` | `This machine` | What the page calls this computer |

A folder can add its own checks and deploy step for Ship in a `.zora-code.json` file at its root.

## Plugging in your own backend

There are two ways:

1. Write a class that implements `Backend` from `src/backend.ts` and use it in `src/index.ts` in place of the other two. `src/mock/backend.ts` is a complete example.
2. Run a server that answers the same HTTP routes as `HttpBackend` and set `BACKEND_URL` to it.

[`docs/backend-api.md`](docs/backend-api.md) lists every method, every route with its request and answer, the auth header and the live event stream.

## Security

- The service only listens on 127.0.0.1.
- Every request needs the token printed at start. Requests from another origin or host name are refused.
- Sessions only start in folders you have added to the list.
- Ship and other actions that reach past your machine ask before they run.
- The service writes two theme files into `~/.claude/themes` so Claude Code can match the page. It never changes Claude Code's own settings.

## Project layout

```
src/              the local service
  index.ts          start up: config, backend, server
  local.ts          the HTTP routes and the WebSocket for terminals
  backend.ts        the Backend interface and its data shapes
  backend-http.ts   HttpBackend
  mock/             MockBackend, its made-up data, and the demo workspace
  sessions.ts       Claude Code and shell sessions over node-pty, kept in SQLite
  home.ts           Home's recommended sessions
  questions.ts      turns the assistant's questions into cards and answers
  handoff.ts        handoff notes
  ship.ts           checks, commit, push, deploy
ui/               the browser app (Preact, xterm.js)
scripts/          the UI build (esbuild) and the Claude Code theme generator
docs/             backend-api.md and the screenshots
```

## Tests

```bash
pnpm test
pnpm typecheck
```

209 tests with Vitest. They cover the service over real HTTP and WebSocket with a fake terminal, `HttpBackend` against a stand-in server, the mock backend, Home's recommender with a fake Claude, the question cards and their answers, and the UI's pure logic. No test starts Claude Code or reaches the network.

## Licence

MIT
