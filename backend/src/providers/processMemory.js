// Memory used by a process and all its children, in MB (Linux only).
// Chromium runs as many processes (browser, renderer, GPU...), so measuring
// only the main one would hide most of the usage.
//
// We add up PSS, not RSS. Chromium's processes share a lot of memory (the
// browser code, fonts, shared buffers). RSS counts that shared memory once
// per process, so the sum can be 2-4x the real use and made the watchdog
// restart healthy clients for "using too much memory". PSS splits each shared
// page between the processes that use it, so the sum is the true total.
import fs from 'node:fs/promises';

async function memoryKb(pid) {
  try {
    const rollup = await fs.readFile(`/proc/${pid}/smaps_rollup`, 'utf8');
    const pss = rollup.match(/^Pss:\s+(\d+)/m)?.[1];
    if (pss !== undefined) return Number(pss);
  } catch {
    // older kernels have no smaps_rollup: fall back to RSS below
  }
  const status = await fs.readFile(`/proc/${pid}/status`, 'utf8');
  return Number(status.match(/VmRSS:\s+(\d+)/)?.[1] ?? 0);
}

async function parentPid(pid) {
  try {
    const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8');
    // Field 4 is the parent pid; the command name (field 2) may contain spaces, so split after ")".
    return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
  } catch {
    return null; // process ended while we were reading
  }
}

export async function processTreeMemoryMb(rootPid) {
  if (!rootPid || process.platform !== 'linux') return null;
  const entries = await fs.readdir('/proc').catch(() => []);
  const pids = entries.filter((e) => /^\d+$/.test(e)).map(Number);
  const children = new Map(); // ppid → [pid]
  await Promise.all(pids.map(async (pid) => {
    const ppid = await parentPid(pid);
    if (ppid === null) return;
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }));
  // Walk the tree from the root, then measure only those processes.
  const tree = new Set();
  const queue = [rootPid];
  while (queue.length) {
    const pid = queue.pop();
    if (tree.has(pid)) continue;
    tree.add(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  const sizes = await Promise.all([...tree].map((pid) => memoryKb(pid).catch(() => 0)));
  return Math.round(sizes.reduce((a, b) => a + b, 0) / 1024);
}
