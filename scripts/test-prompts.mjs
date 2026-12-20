#!/usr/bin/env node
// Reverse It — prompt pack checks. Run: node scripts/test-prompts.mjs
import assert from 'node:assert/strict';
import { PACKS, totalPrompts, drawPrompt } from '../prompts.mjs';

const fails = [];
const check = (cond, msg) => {
  if (!cond) fails.push(msg);
};

check(PACKS.length === 5, `expected 5 packs, got ${PACKS.length}`);
const seen = new Map();
for (const pack of PACKS) {
  check(pack.id && pack.name, 'pack missing id/name');
  check(pack.items.length >= 50, `pack ${pack.id} has only ${pack.items.length} items`);
  for (const item of pack.items) {
    check(typeof item === 'string' && item.trim() === item && item.length > 0, `bad item in ${pack.id}: ${JSON.stringify(item)}`);
    check(item.split(/\s+/).length <= 5, `too long for a fun flip (${item.split(/\s+/).length} words): "${item}"`);
    const key = item.toLowerCase();
    check(!seen.has(key), `duplicate phrase "${item}" in ${pack.id} and ${seen.get(key)}`);
    seen.set(key, pack.id);
  }
}
check(totalPrompts() >= 300, `total prompts ${totalPrompts()} < 300`);

// drawPrompt returns a real phrase and avoids the excluded one
const first = drawPrompt('');
check(first.text && first.pack, 'drawPrompt returned nothing');
for (let i = 0; i < 50; i++) {
  const p = drawPrompt('Unique New York');
  check(p.text !== 'Unique New York' || totalPrompts() === 1, 'drawPrompt returned the excluded phrase');
}

if (fails.length) {
  console.error('FAIL');
  for (const f of fails) console.error(' - ' + f);
  process.exit(1);
}
console.log(`PASSED — prompt checks: ${PACKS.length} packs, ${totalPrompts()} phrases`);
for (const p of PACKS) console.log(`   ${p.name}: ${p.items.length}`);
