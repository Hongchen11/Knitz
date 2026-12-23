'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { TOOLS, TOOL_DEFINITIONS, buildWebToolProtocolPrompt } = require('../src/agent/tool-schemas');

function definitionsByName() {
  const map = new Map();
  for (const tool of TOOL_DEFINITIONS) map.set(tool.function.name, tool);
  return map;
}

test('every TOOLS constant has exactly one definition', () => {
  const byName = definitionsByName();
  assert.equal(byName.size, TOOL_DEFINITIONS.length, 'two definitions share a name');
  assert.deepEqual([...byName.keys()].sort(), Object.values(TOOLS).sort());
});

test('TOOLS values are unique', () => {
  const values = Object.values(TOOLS);
  assert.equal(new Set(values).size, values.length);
});

test('every definition carries the fields a provider needs', () => {
  for (const tool of TOOL_DEFINITIONS) {
    const fn = tool.function;
    assert.equal(tool.type, 'function');
    assert.equal(typeof fn.name, 'string');
    assert.ok(fn.name.length > 0);
    assert.equal(typeof fn.description, 'string');
    assert.ok(fn.description.length > 0, `${fn.name} has no description`);
    assert.equal(fn.parameters.type, 'object');
    assert.equal(typeof fn.parameters.properties, 'object');

    const properties = Object.keys(fn.parameters.properties || {});
    assert.ok(properties.length > 0, `${fn.name} takes no parameters`);
    for (const required of fn.parameters.required || []) {
      assert.ok(properties.includes(required), `${fn.name} requires undeclared "${required}"`);
    }
  }
});

test('the prompt lists every tool with its properties and required fields', () => {
  const prompt = buildWebToolProtocolPrompt();
  for (const tool of TOOL_DEFINITIONS) {
    const fn = tool.function;
    const props = Object.keys(fn.parameters.properties).join(', ');
    const required = (fn.parameters.required || []).join(', ');
    assert.ok(prompt.includes(`- ${fn.name}(${props}) [req: ${required}]:`), `${fn.name} is missing from the prompt`);
  }
});

test('the default prompt describes an empty project and the tool call format', () => {
  const prompt = buildWebToolProtocolPrompt();
  assert.ok(prompt.includes('Project folder: (unknown)'));
  assert.ok(prompt.includes('Existing files: (empty folder)'));
  assert.ok(prompt.includes('```agent_tool'));
  assert.ok(prompt.includes('TOKEN-SAVER MODE'));
  assert.ok(!prompt.includes('WRITING STYLE'));
});

test('tokenSaver off keeps the long descriptions and renumbers the rules', () => {
  const long = TOOL_DEFINITIONS.find((t) => t.function.description.length > 130).function;

  const on = buildWebToolProtocolPrompt({ tokenSaver: true });
  assert.ok(on.includes(`${long.description.slice(0, 127)}...`));

  const off = buildWebToolProtocolPrompt({ tokenSaver: false });
  assert.ok(off.includes(long.description));
  assert.ok(!off.includes('TOKEN-SAVER MODE'));
  assert.ok(off.includes('6. Format for invoking tools'));
});

test('a workspace summary and a file list reach the prompt', () => {
  const prompt = buildWebToolProtocolPrompt({
    workspaceSummary: { path: 'C:/work/app', stacks: ['Node.js', 'React'], total_files: 12, total_dirs: 3, total_size: '1.2 MB' },
    fileList: ['README.md', 'src/index.js']
  });
  assert.ok(prompt.includes('Project folder: C:/work/app'));
  assert.ok(prompt.includes('Detected stack: Node.js, React'));
  assert.ok(prompt.includes('Files: 12 across 3 folders (1.2 MB)'));
  assert.ok(prompt.includes('- README.md'));
  assert.ok(prompt.includes('- src/index.js'));
});

test('the file list is cut at 40 entries', () => {
  const fileList = Array.from({ length: 45 }, (_, i) => `file-${i}.js`);
  const prompt = buildWebToolProtocolPrompt({ fileList });
  assert.ok(prompt.includes('- file-39.js'));
  assert.ok(!prompt.includes('- file-40.js'));
});

test('prepacked context is placed before the roster', () => {
  const prompt = buildWebToolProtocolPrompt({ prepackedContext: 'PREPACKED-CONTEXT-MARKER' });
  assert.ok(prompt.includes('PREPACKED-CONTEXT-MARKER'));
});

test('a writing style adds its block and preset off leaves it out', () => {
  const withStyle = buildWebToolProtocolPrompt({ writingStyle: { custom: 'Keep it short.' } });
  assert.ok(withStyle.includes('WRITING STYLE'));
  assert.ok(withStyle.includes('Keep it short.'));

  const off = buildWebToolProtocolPrompt({ writingStyle: { preset: 'off' } });
  assert.ok(!off.includes('WRITING STYLE'));
});
