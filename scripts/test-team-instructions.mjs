// Every tool named in the bot instructions and skill must exist on the MCP server.
import fs from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const mcp = require('../netlify/functions/lib/team/mcp.js');

const names = new Set(mcp.TOOLS.map((tool) => tool.name));
const skill = fs.readFileSync(new URL('../docs/bots/SKILL.md', import.meta.url), 'utf8');
const mentioned = new Set();
for (const match of skill.matchAll(/^- `([a-z_]+)`/gm)) mentioned.add(match[1]);
for (const match of mcp.INSTRUCTIONS.matchAll(/\b([a-z]+_[a-z_]+)\b/g)) mentioned.add(match[1]);
const missing = [...mentioned].filter((name) => !names.has(name));
if (missing.length) {
  console.error('Missing MCP tools:', missing.join(', '));
  process.exit(1);
}
if (/update_ticket[^\n]*in_review/.test(skill) || /set `in_review`/.test(skill)) {
  console.error('Instructions still tell bots to set in_review with update_ticket');
  process.exit(1);
}
console.log(`instruction tools ok (${mentioned.size} names checked)`);
