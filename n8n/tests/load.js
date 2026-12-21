// Loads the functions of an n8n Code node straight from the workflow JSON
// (the part above "// ---- run ----"), so the tests check the code that n8n
// actually runs. Edit the code in n8n, export the workflow, run `npm test`.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKFLOWS = join(dirname(fileURLToPath(import.meta.url)), '..', 'workflows');

export function load(file, nodeName) {
  const workflow = JSON.parse(readFileSync(join(WORKFLOWS, file), 'utf8'));
  const node = workflow.nodes.find((n) => n.name === nodeName);
  if (!node) throw new Error(`No node "${nodeName}" in ${file}`);
  const code = node.parameters.jsCode;
  const cut = code.indexOf('// ---- run ----');
  if (cut < 0) throw new Error(`Node "${nodeName}" has no "// ---- run ----" line`);
  const library = code.slice(0, cut);
  const names = [...library.matchAll(/^(?:async )?function (\w+)|^const (\w+) =/gm)].map((m) => m[1] || m[2]);
  return new Function(`${library}\nreturn { ${names.join(', ')} };`)();
}
