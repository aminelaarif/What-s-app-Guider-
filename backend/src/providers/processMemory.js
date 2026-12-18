// Memory used by a process and all its children, in MB (Linux only).
// Chromium runs as many processes (browser, renderer, GPU...), so measuring
// only the main one would hide most of the usage.
import fs from 'node:fs/promises';

async function readStat(pid) {
  try {
    const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8');
    // Field 4 is the parent pid; the command name (field 2) may contain spaces, so split after ")".
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ppid = Number(fields[1]);
    const status = await fs.readFile(`/proc/${pid}/status`, 'utf8');
    const rssKb = Number(status.match(/VmRSS:\s+(\d+)/)?.[1] ?? 0);
    return { ppid, rssKb };
  } catch {
    return null; // process ended while we were reading
  }
}

export async function processTreeRssMb(rootPid) {
  if (!rootPid || process.platform !== 'linux') return null;
  const entries = await fs.readdir('/proc').catch(() => []);
  const pids = entries.filter((e) => /^\d+$/.test(e)).map(Number);
  const stats = new Map();
  await Promise.all(pids.map(async (pid) => {
    const s = await readStat(pid);
    if (s) stats.set(pid, s);
  }));
  // Walk the tree from the root.
  let totalKb = 0;
  const queue = [rootPid];
  const seen = new Set();
  while (queue.length) {
    const pid = queue.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    totalKb += stats.get(pid)?.rssKb ?? 0;
    for (const [child, s] of stats) if (s.ppid === pid) queue.push(child);
  }
  return Math.round(totalKb / 1024);
}
