// The demo workspace the mock backend points at: one folder per invented project under
// <data>/demo/projects (README.md, tasks.md, plan.md and a docs/ page), and a folders.json that
// lists them, written only when the data folder has none yet. Existing files are never overwritten.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO_PROJECTS, demoTasks } from "./data.js";

function put(file: string, text: string): void {
  if (!existsSync(file)) writeFileSync(file, text);
}

export function ensureDemoWorkspace(dataDir: string, projectsDir: string, now = new Date()): void {
  const tasks = demoTasks(now);
  for (const p of DEMO_PROJECTS) {
    const dir = join(projectsDir, p.slug);
    mkdirSync(join(dir, "docs"), { recursive: true });
    put(join(dir, "README.md"), `# ${p.title}\n\n${p.about}\n`);
    const open = tasks.filter((t) => t.project_id === p.slug).map((t) => `- [ ] ${t.title} (#${t.id}, ${t.priority})`);
    put(join(dir, "tasks.md"), `# Tasks\n\n## Open\n\n${open.join("\n")}\n`);
    put(join(dir, "plan.md"), `# Plan\n\n## Milestones\n\n${p.milestones.map((m, i) => `${i + 1}. ${m}`).join("\n")}\n`);
    put(join(dir, "docs", "overview.md"), `# ${p.title} overview\n\n${p.about}\n\n## Milestones\n\n${p.milestones.map((m) => `- ${m}`).join("\n")}\n`);
  }
  const folders = join(dataDir, "folders.json");
  if (!existsSync(folders)) {
    const list = DEMO_PROJECTS.map((p) => ({ path: join(projectsDir, p.slug), label: p.title, domain: "personal-projects", docs: { pins: ["overview.md"] } }));
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(folders, `${JSON.stringify({ folders: list }, null, 2)}\n`, { mode: 0o600 });
  }
}
