# Zora Code

[![tests](https://github.com/michaelsimunec/zora-code/actions/workflows/tests.yml/badge.svg)](https://github.com/michaelsimunec/zora-code/actions/workflows/tests.yml) [![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Electron 44](https://img.shields.io/badge/Electron-44-47848f?logo=electron&logoColor=white)](https://www.electronjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Claude Code](https://img.shields.io/badge/Claude%20Code-CLI-d97757)](https://docs.claude.com/en/docs/claude-code)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

A desktop app (Electron) for running Claude Code across project folders. Each folder's sessions run in tabs, with claude.ai and Claude Design open in panes beside them, and a home screen, a questions page and a tasks panel that come from a personal assistant. The assistant sits behind one small interface, and a mock version with made-up data is included, so the whole app runs with nothing else installed.

This is the public version of the app I use every day with my own private assistant, Zora. The assistant itself is not in this repo. What is here is the app, the interface it talks through, and a mock backend that shows how the two fit together.

![One change from task to live in about thirty seconds: pick a recommended task, Claude Code edits and tests, a command waits for approval, then one click ships it](docs/images/demo.gif)

<sub>The loop from the demo on [michaelsimunec.com](https://michaelsimunec.com/apps/zora-code), on invented projects.</sub>

**[What it does](#what-it-does)** · **[How it fits together](#how-it-fits-together)** · **[Project folders](#how-a-project-folder-is-laid-out)** · **[Quick start](#quick-start)** · **[Configuration](#configuration)** · **[Your own backend](#plugging-in-your-own-backend)** · **[Tests](#tests)**

## What it does

Claude Code runs in a terminal, and a terminal knows nothing about the rest of my day or about the other projects I have going. This app was built to put all of it in one window: real Claude Code sessions in tabs, grouped by the project folder they run in, next to the tasks, decisions and questions my assistant is holding for me.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.jpg">
  <img alt="Home" src="docs/images/home.jpg">
</picture>

The sidebar lists the assistant's projects and the folders you have added, each with its colour (from its domain: work, personal projects, learning or admin), and under each one the sessions running in it. An assistant project (a folder under `PROJECTS_DIR` named by its slug) also shows its status and open tasks, and a folder that is a git repository shows its branch. A session can only start inside a folder on the list.

From there, the home screen suggests which sessions are worth starting now, each with the folder it runs in and a prompt to start it with. When a session ends, a short handoff note is written to the folder's `HANDOFF.md` and sent to the assistant, so the next session (or the next day) picks up where this one stopped.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/questions-dark.jpg">
  <img alt="Questions" src="docs/images/questions.jpg">
</picture>

The Questions page gathers everything that waits on an answer: decisions a project is stuck on, tasks the assistant proposes, facts it wants confirmed. Each one can be answered in place.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/session-dark.jpg">
  <img alt="A Claude Code session" src="docs/images/session.jpg">
</picture>

Each tab is a real Claude Code process on your machine, run through a pseudo terminal, so everything Claude Code does in a normal terminal works the same here. Closing a tab does not end the session right away. It keeps running for a while (30 minutes by default) and can be picked up again from the sidebar. Beside it, the timeline shows each turn of the session (the prompt, the tools it used, the files it changed and the commits it made), read from Claude Code's own transcript.

The side panel shows this week's tasks (or a project's own tasks when you are in its folder, as above), today's goals and calendar, and how the current session is going.

In the desktop window, claude.ai and Claude Design open as panes over the same sheet as the terminals (Shift+Cmd+C and Shift+Cmd+D). They stay loaded when you switch away, and the sign-in is kept between launches. Links that leave Anthropic's sites open in your default browser. Closing the window only hides it, so sessions keep running; Cmd+Q quits.

## How it fits together

```mermaid
---
config:
  flowchart:
    wrappingWidth: 300
---
flowchart TB
    subgraph WIN["Desktop window · Electron"]
        UI["App page: Preact + xterm.js"]
        PANES["claude.ai and Claude Design panes"]
    end
    SVC{{"Local service: Node, HTTP + WebSocket on 127.0.0.1"}}
    UI <==>|"HTTP + WebSocket, token"| SVC
    SVC <==> PTY["node-pty"]
    PTY <==> CLI(["Claude Code CLI"])
    SVC <--> IF["Backend interface: src/backend.ts"]
    IF --> MOCK["MockBackend: made-up data in memory"]
    IF --> HTTP["HttpBackend: your assistant over HTTP"]

    style WIN fill:transparent,stroke:#8b949e,stroke-dasharray:4 3
    classDef key stroke:#0969da,stroke-width:3px
    classDef out fill:#1a7f37,stroke:#1a7f37,color:#ffffff
    class SVC key
    class CLI out
```

The desktop window is a thin shell: one view loads the local service's page, and the panes are separate browser views it places where the page asks. The same page also works in a normal browser tab, without the panes.

The page never talks to the assistant directly. The local service does, through one interface with twelve methods plus two properties: read tasks, goals, calendar, projects and questions; complete a task, answer a question, write a note, and a few more. `BACKEND_URL` decides which version is used. With it unset, the mock runs and nothing leaves the machine.

## Features

| Feature | What it does |
| --- | --- |
| Desktop window | Electron window with the app, plus claude.ai and Claude Design panes that stay signed in |
| Claude Code tabs | Real Claude Code sessions, through node-pty and xterm.js |
| Project folders | Sessions grouped by project or folder in the sidebar, with a domain colour, and a project's status and open tasks; `folders.json` is the allowlist |
| Sessions that outlast the tab | A closed tab keeps its session running for a set time, then ends it and saves it to reopen later |
| Resume | Lists earlier Claude Code conversations in a folder, read from Claude Code's own transcripts |
| Timeline | Each turn of a session with its tools, edited files and commits, read from the transcript as it grows |
| Home | Two to five sessions worth starting now, picked by `claude -p` from your tasks, goals and recent work |
| Questions | Every open decision, proposal and question from the assistant, answered in place |
| Side panel | Tasks, Today, Calendar, Waiting, Ask, the current session and its timeline, in a layout you can drag and fold |
| Handoff notes | A paragraph drafted from the session's timeline and diff, edited by you, saved to `HANDOFF.md` and sent to the assistant |
| Slash palette | `/` lists Claude Code's commands plus the skills and custom commands the folder can use, with their descriptions |
| File picker | `@` picks a file in the folder |
| Docs | The folder's `docs/` pages, nested as they are on disk, with pinned files and links at the top |
| Ship | The folder's checks, then commit, push and its own deploy, one step at a time, asking first |
| Themes | Light and dark, with matching Claude Code themes so the terminal fits the page |

## How a project folder is laid out

There are two kinds of folder. Any folder you add to the list gets the same things; an assistant project's folder adds three files the sidebar reads.

Any listed folder:

```
my-folder/
  .git/              if it is a git repository, its branch shows in the sidebar
  HANDOFF.md         handoff notes are added under "## Session log"
  docs/              shown on the Docs page, subfolders nested
    overview.md
  .claude/
    skills/          skills for this folder (each a folder with SKILL.md)
    commands/        custom slash commands (one .md file each)
  .zora-code.json    optional: Ship's checks and deploy step
```

Its label, domain, and the Docs page's pins and links come from its entry in `folders.json` (below), not from files in the folder.

An assistant project also lives at `PROJECTS_DIR/<slug>`, and the sidebar reads three more files from it:

```
PROJECTS_DIR/recipe-box/
  README.md          the first "# " heading is the project's name, if the assistant gives none
  tasks.md           "- [ ] ..." lines under "## Open" are its open tasks
  plan.md            numbered lines under "## Milestones" are its milestones
```

With the mock backend, `PROJECTS_DIR` is the demo workspace, and each demo project is also in `folders.json`, so it gets both lists.

The slash palette looks for skills and commands in the folder's own `.claude/`, then in the `.claude/` of every folder above it up to your home folder, then in `~/.claude`. Each one shows where it came from and the description from its front matter.

The folder list lives in `folders.json` in the data folder. Each entry can set a label, a domain, and the Docs page's pins and links:

```json
{
  "folders": [
    {
      "path": "/Users/you/code/recipe-box",
      "label": "Recipe Box",
      "domain": "personal-projects",
      "docs": {
        "pins": ["overview.md"],
        "links": [{ "label": "Live site", "url": "https://example.com" }]
      }
    }
  ]
}
```

## Quick start

You need macOS, or Linux with zsh, Node 22.13 or newer, pnpm 11, and [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in.

```bash
pnpm install
pnpm app
```

`pnpm app` builds everything and opens the desktop window. If the local service is not already running, the window starts it (`node dist/index.js`) and stops it again when you quit.

The first `pnpm app` also downloads the Electron binary for your platform, since the `electron` package fetches it the first time it runs rather than at install.

To use it in a browser instead, without the panes:

```bash
pnpm build
pnpm start
```

The service prints an address like `http://127.0.0.1:4710/?token=...`. Open it in your browser. The token is swapped for a cookie on the first visit, so later visits only need `http://127.0.0.1:4710`. Use 127.0.0.1 exactly: `localhost` is refused, since the service only accepts its own host name.

On the first run with no backend set, a demo workspace is made in `~/.zora-code/demo/projects`: three made-up projects, each with a README, tasks, a plan and a docs page. Home, Questions and the panel all run on the mock, and Home's suggestions are written ahead for the demo instead of asking Claude.

## Configuration

Everything is set through environment variables.

| Variable | Default | What it sets |
| --- | --- | --- |
| `ZORA_CODE_PORT` | `4710` | The port on 127.0.0.1 |
| `ZORA_CODE_DATA` | `~/.zora-code` | Where sessions, settings, the folder list and the desktop window's profile are kept |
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
- The desktop window's panes only browse claude.ai, claude.com and anthropic.com; every other link opens in your browser. Only claude.ai may use the microphone, notifications and the clipboard.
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
ui/               the app page (Preact, xterm.js)
desktop/          the Electron window: main process, preload bridge, pane rules
scripts/          the UI build (esbuild) and the Claude Code theme generator
docs/             backend-api.md and the screenshots
```

## Tests

```bash
pnpm test
pnpm typecheck
```

223 tests with Vitest. They cover the service over real HTTP and WebSocket with a fake terminal, `HttpBackend` against a stand-in server, the mock backend, Home's recommender with a fake Claude, the question cards and their answers, the desktop window's navigation, permission and shortcut rules, and the UI's pure logic. No test starts Claude Code or reaches the network.

## Licence

MIT
