// Review probes for commit 6cfb205. These assertions confirm the OLD bugs.
// After fixing the runtime, replace these with tests asserting correct behavior.
// From the RPG repository: node docs/rpg-review-repro.cjs . [absolute esbuild module path]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const [checkout, esbuildModule = 'esbuild'] = process.argv.slice(2);
if (!checkout) {
  console.error('Usage: node docs/rpg-review-repro.cjs <RPG checkout> [absolute esbuild module path]');
  process.exit(1);
}
const root = path.resolve(checkout);
const runtimePath = path.join(root, 'src/rpg-core/runtime/RpgRuntime.ts');
const rulesetPath = path.join(root, 'src/data/ruleset/default-ruleset.json');
for (const file of [runtimePath, rulesetPath]) {
  if (!fs.existsSync(file)) throw new Error(`Missing RPG checkout file: ${file}`);
}
const esbuild = require(esbuildModule);
const output = esbuild.buildSync({
  absWorkingDir: root,
  entryPoints: [runtimePath],
  bundle: true, write: false, platform: 'node', format: 'cjs',
});
const filename = path.join(root, 'review-memory.cjs');
const compiled = new Module(filename);
compiled._compile(output.outputFiles[0].text, filename);
const { RpgRuntime } = compiled.exports;
const bundle = JSON.parse(fs.readFileSync(rulesetPath, 'utf8'));
function makeRuntime() {
  const runtime = new RpgRuntime(bundle, () => 0.5);
  runtime.spawnEncounter(['orc_warrior']);
  return runtime;
}
let runtime = makeRuntime();
runtime.patchActiveMember('char_lyra', {
  currentHp: 0, activeStatuses: ['dead'], memorizedSpellIds: ['magic_missile'],
});
let result = runtime.castSpell({casterId: 'char_lyra', spellId: 'magic_missile', targetIds: ['orc_warrior_1'], source: 'memorized'});
assert.equal(result.ok, true);
assert.equal(result.events.filter(e => e.type === 'DAMAGE').length, 1);
console.log('R01 confirmed: dead caster deals damage.', JSON.stringify(result));
runtime = makeRuntime();
runtime.patchActiveMember('char_lyra', {memorizedSpellIds: ['magic_missile']});
result = runtime.castSpell({casterId: 'char_lyra', spellId: 'magic_missile', targetIds: ['missing_target'], source: 'memorized'});
assert.equal(result.ok, true);
assert.equal(runtime.getActiveParty().find(m => m.id === 'char_lyra').memorizedSpellIds.length, 0);
assert.equal(result.events.filter(e => e.type === 'DAMAGE').length, 0);
console.log('R02 confirmed: invalid target consumes spell.', JSON.stringify(result));
runtime = makeRuntime();
const monster = runtime.getActiveEncounter()[0];
monster.currentHp = monster.maxHp = 100;
result = runtime.castSpell({casterId: 'char_aldric', spellId: 'magic_missile', targetIds: [monster.instanceId, monster.instanceId], source: 'scroll'});
assert.equal(result.events.filter(e => e.type === 'DAMAGE').length, 2);
assert.equal(monster.currentHp, 84);
console.log('R03 confirmed: duplicate target receives two damage events.', JSON.stringify(result));
