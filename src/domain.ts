// Which area of life a project belongs to, so it wears the same colour on Home and in the sidebar.
// Worked out from the backend's own data (the tags on its open tasks), never by a model or a hash
// of the name.

/** The domains, in the order the page lists them. */
export const DOMAINS = ["family", "friends", "work", "personal-projects", "health", "admin"] as const;
export type Domain = (typeof DOMAINS)[number];

/** A tag, or a calendar's name ("Personal projects"), as a domain, or null. */
export function asDomain(tag: string): Domain | null {
  const k = tag.trim().toLowerCase().replace(/\s+/g, "-");
  return (DOMAINS as readonly string[]).includes(k) ? (k as Domain) : null;
}

/**
 * A project's domain: the most common domain among its open tasks' tags (ties in DOMAINS order),
 * so the user's own tagging wins. Without one, a project is a personal project.
 */
export function projectDomain(taskTags: readonly (readonly string[])[]): Domain {
  const count = new Map<Domain, number>();
  for (const tags of taskTags)
    for (const t of tags) {
      const d = asDomain(t);
      if (d) count.set(d, (count.get(d) ?? 0) + 1);
    }
  let best: Domain | null = null;
  for (const d of DOMAINS) if ((count.get(d) ?? 0) > (best ? (count.get(best) ?? 0) : 0)) best = d;
  return best ?? "personal-projects";
}
