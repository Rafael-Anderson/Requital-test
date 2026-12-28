// Reads a robots.txt the way Google does: the group for the crawler's own name, else
// the one for everybody; the longest matching line wins, Allow on a tie.
export function mayOpen(robots: string, agent: string, path: string): boolean {
  const groups: { agents: string[]; rules: [boolean, string][] }[] = [];
  let naming = false;
  for (const line of robots.split('\n')) {
    const m = /^\s*([a-z-]+)\s*:\s*(\S*)/i.exec(line.replace(/#.*/, ''));
    if (!m) continue;
    const field = m[1].toLowerCase();
    if (field === 'user-agent') {
      if (!naming) groups.push({ agents: [], rules: [] });
      groups[groups.length - 1].agents.push(m[2].toLowerCase());
    } else if ((field === 'allow' || field === 'disallow') && m[2]) {
      groups[groups.length - 1]?.rules.push([field === 'allow', m[2]]);
    }
    naming = field === 'user-agent';
  }
  const own = groups.filter((g) => g.agents.includes(agent.toLowerCase()));
  const rules = (
    own.length ? own : groups.filter((g) => g.agents.includes('*'))
  ).flatMap((g) => g.rules);
  let best: [boolean, string] = [true, ''];
  for (const rule of rules) {
    const pattern = rule[1]
      .replace(/[.+?^{}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    if (!new RegExp(`^${pattern}`).test(path)) continue;
    if (
      rule[1].length > best[1].length ||
      (rule[1].length === best[1].length && rule[0])
    )
      best = rule;
  }
  return best[0];
}
