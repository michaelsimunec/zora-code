// The colour a place wears: a backend project's life domain, a listed folder's own domain from
// folders.json, and none for any other folder. Home and the sidebar both ask here, so a project is
// one colour everywhere.
import type { Domain, Folder, Projects } from "./api";

export interface Hue {
  name: string;
  color: string;
}

/**
 * The domain hues, from the tokens, as literals so a name typed wrong cannot build a variable that
 * silently draws nothing. The hue always travels with its name, so colour is never the only cue.
 */
export const DOMAIN_HUE: Record<Domain, Hue> = {
  family: { name: "Family", color: "var(--domain-family)" },
  friends: { name: "Friends", color: "var(--domain-friends)" },
  work: { name: "Work", color: "var(--domain-work)" },
  "personal-projects": { name: "Personal projects", color: "var(--domain-personal-projects)" },
  health: { name: "Health", color: "var(--domain-health)" },
  admin: { name: "Admin", color: "var(--domain-admin)" },
};

/** A tile with no domain: grey, so it reads as "none" rather than as one more colour. */
export const NO_HUE = "var(--text-muted)";

function inside(dir: string, root: string): boolean {
  return dir === root || dir.startsWith(root.endsWith("/") ? root : `${root}/`);
}

/** The domain of the place a directory sits in, or null. */
export function domainAt(dir: string, projects: Projects | null, folders: Folder[] = []): Hue | null {
  const z = projects?.projects.find((x) => inside(dir, x.dir));
  if (z) return z.domain ? DOMAIN_HUE[z.domain] : null;
  // The nearest listed folder the user gave a domain.
  const f = folders.filter((x) => x.domain && inside(dir, x.path)).sort((a, b) => b.path.length - a.path.length)[0];
  return f?.domain ? DOMAIN_HUE[f.domain] : null;
}
