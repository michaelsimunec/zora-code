# Backend API

Zora Code reads from and writes to a personal assistant through one interface, `Backend` in
`src/backend.ts`. Two versions ship:

- `MockBackend` (`src/mock/backend.ts`) runs on made-up data in memory. It is used when `BACKEND_URL` is not set.
- `HttpBackend` (`src/backend-http.ts`) talks to a server over HTTP. It is used when `BACKEND_URL` is set.

To plug in your own assistant, either write a class that implements `Backend`, or run a server that
answers the HTTP routes below and point `BACKEND_URL` at it. This page describes both.

## The interface

```ts
interface Backend {
  readonly address: string;   // "mock" or the base URL
  readonly mock: boolean;

  // Reads
  tasks(q: TaskQuery): Promise<Task[]>;
  today(): Promise<TodaySnapshot>;
  calendar(from: string, days: number): Promise<CalendarEvent[]>;
  projects(): Promise<BackendProject[]>;
  questions(): Promise<QuestionRow[]>;

  // Writes
  completeTask(id: number): Promise<{ done: Task; next: Task | null }>;
  archiveProject(slug: string, archived: boolean): Promise<void>;
  answer(a: Answer): Promise<void>;
  addNote(title: string, text: string, kind?: "session_handoff" | "decision"): Promise<{ id: number }>;
  projectLog(slug: string, text: string): Promise<{ line: string }>;
  ask(text: string): Promise<string>;

  // Live updates
  onEvent(fn: (type: string) => void): () => void;
}
```

What each one is for:

| Method | Used by |
| --- | --- |
| `tasks` | The Tasks panel, Home and the Questions page |
| `today` | The Today widget and Home (goals, the morning check-in, habits) |
| `calendar` | The Calendar widget |
| `projects` | The sidebar's project rows (status, open tasks, archived) |
| `questions` | The Questions page and the counts in the backend card |
| `completeTask` | The checkbox on a task |
| `archiveProject` | Archive and restore in the sidebar |
| `answer` | Answering a question or proposal card |
| `addNote` | Handoff notes when a session ends, and decisions with no project |
| `projectLog` | One dated line in a project's log after a session |
| `ask` | The Ask box in the panel |
| `onEvent` | Refreshing the Questions page when something changes |

Calls can fail. The app shows the last good answer and says the backend is unreachable, so a
slow or missing backend never blocks a terminal.

## Data shapes

```ts
interface Task {
  id: number;
  title: string;
  status: string;            // "open", "snoozed" or "done"
  due_at: string | null;     // ISO time
  priority: string;          // "low", "normal" or "high"
  tags: string[];
  project_id: string | null; // a project slug
}

interface TaskQuery {
  view: "week" | "overdue" | "all";
  open?: boolean;
  project?: string;
  limit: number;
}

interface BackendProject {
  slug: string;
  title?: string;
  status?: string;
  open_tasks?: number;
  suggestions?: number;
  research_files?: number;
  last_activity_at?: string | null;
  archived?: boolean;
}

interface TodaySnapshot {
  goals?: { number: number; title: string; measure: string;
            week: { actual: number; target: number; status: string } }[];
  morning?: { status: string; one_thing: string | null; list: string[] } | null;
  waiting_on?: string | null;
  habits?: { name: string; done_today: boolean; this_week: number; target: number }[];
}

interface CalendarEvent { id: number; title: string; start: string }

interface QuestionRow {
  id: number;
  kind: string;
  payload: Record<string, unknown>;
  created_at?: string;
}
```

Each project also has a folder under `PROJECTS_DIR`, named by its slug, with `README.md`,
`tasks.md` and `plan.md`. The sidebar reads the title, open tasks and milestones from those files,
so the project list still works while the backend is down.

### Question kinds

`QuestionRow.kind` decides how a card is drawn and answered. `src/questions.ts` turns rows into
cards; the payload fields it reads are:

| Kind | Payload | Answered with |
| --- | --- | --- |
| `task_proposal` | `title`, `why`, `project` | `projects.answer_suggestion` |
| `habit_proposal` | `name`, `cadence`, `target_per_week`, `why` | `habits.answer_proposal` |
| `subscription` | `merchant`, `name`, `amount`, `currency`, `cadence`, `next_date`, `kind` | `money.answer_proposal` |
| `project_question` | `project`, `qid`, `title`, `text`, `why`, `options`, `multi` | `projects.answer_question` |
| `tidy_confirm` | `title`, `reason`, `evidence`, `project` | `tidy.answer` |
| `trade_idea` | `symbol`, `direction`, `setup` | Shown only, answered in the assistant |
| `contradiction`, `entity_link`, `entity_create`, `category`, `merge`, `duplicate`, `orphan`, `tag_merge` | per kind (`predicate`, `old`, `new`, `name`, `a`, `b`, `text` and so on) | `POST /questions/{id}/answer` |
| anything else | any | Shown only, answered in the assistant |

The memory kinds (the second last row) are facts the assistant wants confirmed. The panel counts
any kind it does not know as one of them.

## HTTP routes

`HttpBackend` calls these routes on `BACKEND_URL`. If `BACKEND_TOKEN` is set, every request carries
`Authorization: Bearer <token>`. If it is empty, no header is sent. Reads time out after 4 seconds,
writes after 5 to 10, and the ask bar after 90.

### Reads: `GET /api/agent?path=...`

The route to read is passed as `path`, along with its own query parameters. The answer is JSON.

| `path` | Extra parameters | Answer |
| --- | --- | --- |
| `/modules/tasks/list` | `view`, `limit`, optional `status=open`, optional `project_id` | `{ "data": Task[] }` |
| `/modules/goals/today` | none | `{ "data": TodaySnapshot }` |
| `/modules/calendar/events` | `from` (ISO date), `days` | `{ "data": CalendarEvent[] }` |
| `/modules/projects/list` | `kind=all`, `archived=1` | `{ "data": BackendProject[] }` |
| `/questions` | none | `{ "questions": QuestionRow[] }` |

A non-2xx status is treated as unreachable.

### Writes: `POST /api/agent`

The body is `{ "path": string, "body": object }`. The answer is `{ "result": ... }` on success or
`{ "error": "..." }` on failure. Tool calls wrap their arguments in `input`.

| `path` | `body` | `result` |
| --- | --- | --- |
| `/tools/tasks.complete` | `{ "input": { "id": 101 } }` | `{ "done": Task, "next": Task \| null }` |
| `/tools/projects.archive` | `{ "input": { "slug": "...", "archived": true } }` | anything |
| `/tools/projects.log` | `{ "input": { "slug": "...", "text": "..." } }` | `{ "line": "..." }` |
| `/tools/projects.decide` | `{ "input": { "slug": "...", "text": "..." } }` | anything |
| `/tools/projects.answer_suggestion` | `{ "input": { "question_id": 1, "accept": true } }` | anything |
| `/tools/projects.answer_question` | `{ "input": { "question_id": 1, "picks": ["..."], "note": "...", "decision": false } }` | anything |
| `/tools/habits.answer_proposal` | `{ "input": { "question_id": 1, "accept": true } }` | anything |
| `/tools/money.answer_proposal` | `{ "input": { "question_id": 1, "accept": true, "amount": 9.99 } }` | anything |
| `/tools/tidy.answer` | `{ "input": { "question_id": 1, "close": true } }` | anything |
| `/questions/{id}/answer` | `{ "choice": "..." }` | anything |
| `/notes` | `{ "title": "...", "body": "...", "kind": "session_handoff" \| "decision", "from": "zora-code" }` | `{ "id": 7 }` |

Answering a task that is a decision sends two calls in order: the decision (`projects.decide`, or
a `/notes` entry when the task has no project), then `tasks.complete`.

### The ask bar: `POST /api/inbound`

The body is `{ "text": "..." }`. The answer is `{ "text": "the reply" }`, or `{ "error": "..." }`
with a non-2xx status.

### Live events: `GET /api/events`

A server-sent event stream (`text/event-stream`). Only the event name is read; data is ignored.
After an event named `question`, `item`, `habit`, `money`, `project` or `trade`, the app reads the
questions again. Other names are ignored.

```
event: question
data: {}

```

The stream opens when the first page subscribes and closes when the last one leaves. If it drops,
the app reconnects after 2 seconds, doubling the wait up to a minute.

## Links into the assistant

When a real backend is set, a few buttons open the assistant's own pages in a new tab:
`BACKEND_URL/tasks` for the task list, and `BACKEND_URL/<space>` for a question that has to be
answered there. With the mock backend these links are hidden.
