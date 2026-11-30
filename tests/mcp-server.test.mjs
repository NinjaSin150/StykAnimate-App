import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtempSync, readFileSync, existsSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';

// End-to-end: the MCP server speaks the protocol over stdio and drives a full
// fight from project creation to a saved .styk that passes the app's own
// validators. No engine build, no browser, no Python.

const server = join(dirname(fileURLToPath(import.meta.url)), '..', 'mcp', 'server.mjs');

function client() {
  const child = spawn(process.execPath, [server], {stdio: ['pipe', 'pipe', 'pipe']});
  child.stderr.on('data', () => {});   // server logs stay out of test output
  let dead = null;
  child.on('exit', code => {dead = code; for (const resolve of pending.values()) resolve({error: {message: `server exited with ${code}`}}); pending.clear();});
  let nextId = 1;
  const pending = new Map();
  let buffer = '';
  child.stdout.on('data', chunk => {
    buffer += chunk.toString('utf8');
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      if (message.id !== undefined && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    }
  });
  return {
    call(method, params) {
      const id = nextId++;
      return new Promise((resolvePromise, rejectPromise) => {
        if (dead !== null) return rejectPromise(new Error(`server already exited with ${dead}`));
        const timer = setTimeout(() => {pending.delete(id); rejectPromise(new Error(`${method}: timed out`));}, 30000);
        pending.set(id, message => {
          clearTimeout(timer);
          if (message.error) rejectPromise(new Error(`${method}: ${message.error.message}`));
          else resolvePromise(message.result);
        });
        child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
      });
    },
    notify(method, params) {
      child.stdin.write(JSON.stringify({jsonrpc: '2.0', method, params}) + '\n');
    },
    close() {
      child.stdin.end();
      child.kill();
    },
  };
}

test('initialize handshake and tool listing', async () => {
  const c = client();
  const init = await c.call('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test'}});
  assert.equal(init.serverInfo.name, 'stykanimate-mcp');
  assert.ok(init.capabilities.tools);
  c.notify('notifications/initialized');
  const list = await c.call('tools/list', {});
  const names = list.tools.map(t => t.name);
  for (const expected of ['create_project', 'list_actions', 'choreograph', 'add_vfx', 'add_sfx',
    'set_pose', 'get_pose', 'preview', 'validate', 'save_project', 'set_camera', 'set_background']) {
    assert.ok(names.includes(expected), `tool ${expected} present`);
  }
  assert.equal(new Set(names).size, names.length, 'tool names are unique');
  // Every tool has a JSON Schema.
  for (const tool of list.tools) {
    assert.equal(tool.inputSchema.type, 'object', `${tool.name}: object schema`);
    assert.equal(typeof tool.description, 'string');
  }
  c.close();
});

test('a full fight through the protocol lands a valid .styk file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'styk-mcp-'));
  const c = client();
  try {
    await c.call('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test'}});
    c.notify('notifications/initialized');

    const created = await c.call('tools/call', {name: 'create_project', arguments: {name: 'Protocol fight'}});
    assert.ok(created.content[0].text.includes('Blue'));
    assert.ok(created.content[0].text.includes('Red'));

    const actions = await c.call('tools/call', {name: 'list_actions', arguments: {}});
    assert.ok(actions.content[0].text.includes('actions'));
    const catalogue = actions.structuredContent.actions;
    assert.ok(catalogue.length >= 45);

    const fight = await c.call('tools/call', {name: 'choreograph', arguments: {
      beats: [
        {fighter: 'Blue', action: 'dash-forward', atTick: 0},
        {fighter: 'Blue', action: 'jab', atTick: 11},
        {fighter: 'Red', action: 'haymaker', atTick: 8},
        {fighter: 'Red', action: 'roundhouse-kick', atTick: 30},
        {fighter: 'Blue', action: 'power-charge', atTick: 40},
        {fighter: 'Blue', action: 'power-palm', atTick: 66},
        {fighter: 'Red', action: 'dark-slam', atTick: 74},
      ],
    }});
    assert.ok(fight.structuredContent.stats.frames > 60, 'a real timeline compiled');
    assert.ok(fight.structuredContent.impacts.length >= 4, 'impacts were detected');

    const vfx = await c.call('tools/call', {name: 'add_vfx', arguments: {preset: 'Energy charge', atTick: 40, target: 'Blue'}});
    assert.ok(vfx.content[0].text.includes('Energy charge'));
    const sfx = await c.call('tools/call', {name: 'add_sfx', arguments: {sound: 'whoosh', atTick: 11}});
    assert.ok(sfx.content[0].text.includes('whoosh'));
    const camera = await c.call('tools/call', {name: 'set_camera', arguments: {preset: 'follow-duo', atTick: 0, duration: 200}});
    assert.ok(camera.content[0].text.includes('Follow'));
    const background = await c.call('tools/call', {name: 'set_background', arguments: {style: 'midnight'}});
    assert.ok(background.content[0].text.includes('Midnight'));

    const pose = await c.call('tools/call', {name: 'get_pose', arguments: {fighter: 'Blue', tick: 12}});
    assert.equal(pose.structuredContent.pose.torso !== undefined, true);

    const preview = await c.call('tools/call', {name: 'preview', arguments: {from: 0, to: 24, step: 6, path: join(dir, 'preview')}});
    assert.ok(preview.structuredContent.files.length >= 4);
    assert.ok(existsSync(preview.structuredContent.files[0]));

    const check = await c.call('tools/call', {name: 'validate', arguments: {}});
    assert.equal(check.structuredContent.ok, true, `validation: ${check.structuredContent.documentProblems}`);

    const savePath = join(dir, 'fight.styk');
    const saved = await c.call('tools/call', {name: 'save_project', arguments: {path: savePath}});
    assert.ok(saved.content[0].text.includes('Saved'));
    const document = JSON.parse(readFileSync(savePath, 'utf8'));
    assert.equal(document._styk.format, 'StykAnimate');
    assert.ok(document.keyframes.length > 60);
    assert.ok(document._styk.vfxClips.clips.length > 4, 'impact VFX + manual VFX present');
    assert.ok(Object.keys(document._styk.audio.assets).length >= 2, 'SFX embedded');
    assert.ok(document.backgrounds.length >= 1, 'background set');

    // A bad tool call reports an error result, not a crash.
    const bad = await c.call('tools/call', {name: 'describe_action', arguments: {id: 'nope'}});
    assert.equal(bad.isError, true);
    // The server survives and still answers.
    const ping = await c.call('ping');
    assert.deepEqual(ping, {});
  } finally {
    c.close();
    rmSync(dir, {recursive: true, force: true});
  }
});

test('resources and prompts are served', async () => {
  const c = client();
  await c.call('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test'}});
  const resources = await c.call('resources/list', {});
  const uris = resources.resources.map(r => r.uri);
  for (const uri of ['stykanimate://actions', 'stykanimate://vfx', 'stykanimate://sfx', 'stykanimate://guide']) {
    assert.ok(uris.includes(uri), `resource ${uri}`);
  }
  const guide = await c.call('resources/read', {uri: 'stykanimate://guide'});
  assert.ok(guide.contents[0].text.includes('workflow'));
  const actions = await c.call('resources/read', {uri: 'stykanimate://actions'});
  assert.ok(JSON.parse(actions.contents[0].text).length >= 45);
  const prompts = await c.call('prompts/list', {});
  assert.ok(prompts.prompts.length >= 3);
  const prompt = await c.call('prompts/get', {name: 'quick-fight'});
  assert.ok(prompt.messages[0].content.text.includes('StykAnimate MCP'));
  c.close();
});
