const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { test } = require('node:test');

const run = promisify(execFile);

test('the canonical adapter accepts both authenticated service identities', async t => {
  let service;
  let reads = 0;
  const server = createServer((request, response) => {
    if (request.url === '/api/config') {
      response.end(JSON.stringify({ service, token: 'stage-fixture' }));
    } else if (request.url === '/api/dj-agent' && request.headers['x-dj-token'] === 'stage-fixture') {
      reads++;
      response.end(JSON.stringify({ status: 'ready' }));
    } else {
      response.writeHead(403).end('{}');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = String(server.address().port);
  const modulePath = require.resolve('../hyphy-engine.cjs');
  const script = 'require(process.argv[1]).getActivity().then(a => console.log(a.status)).catch(() => process.exitCode = 1)';
  const query = (variables) => run(process.execPath, ['-e', script, modulePath], { env: variables });

  service = 'hyphy-engine-music';
  assert.equal((await query({ HYPHY_STAGE_ENGINE_PORT: port, DOT_AFTERHOURS_PORT: '1' })).stdout.trim(), 'ready');
  service = 'afterhours-music';
  assert.equal((await query({ DOT_AFTERHOURS_PORT: port })).stdout.trim(), 'ready');
  service = 'unrelated-service';
  await assert.rejects(query({ HYPHY_STAGE_ENGINE_PORT: port }));
  assert.equal(reads, 2);
});

test('the Ideas setting forwards a boolean to the authenticated Engine and reads it back', async t => {
  const requests = [];
  const server = createServer(async (request, response) => {
    if (request.url === '/api/config') {
      response.end(JSON.stringify({ service: 'hyphy-engine-music', token: 'stage-fixture' }));
      return;
    }
    if (request.url !== '/api/set-session' || request.method !== 'POST' ||
        request.headers['x-dj-token'] !== 'stage-fixture') {
      response.writeHead(403).end('{}');
      return;
    }
    const body = [];
    for await (const chunk of request) body.push(chunk);
    const input = JSON.parse(Buffer.concat(body));
    requests.push(input);
    response.end(JSON.stringify({ virtualDJIdeasAvailable: true, useVirtualDJIdeas: input.enabled }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const modulePath = require.resolve('../hyphy-engine.cjs');
  const env = { HYPHY_STAGE_ENGINE_PORT: String(server.address().port) };
  const script = 'require(process.argv[1]).run({ action: "virtualdj-ideas", enabled: JSON.parse(process.argv[2]) })' +
    '.then(state => console.log(JSON.stringify(state.virtualDJIdeas))).catch(() => process.exitCode = 1)';
  assert.deepEqual(JSON.parse((await run(process.execPath, ['-e', script, modulePath, 'true'], { env })).stdout),
    { enabled: true });
  assert.deepEqual(JSON.parse((await run(process.execPath, ['-e', script, modulePath, 'false'], { env })).stdout),
    { enabled: false });
  await assert.rejects(run(process.execPath, ['-e', script, modulePath, '"true"'], { env }));
  assert.deepEqual(requests, [{ action: 'virtualdj-ideas', enabled: true }, { action: 'virtualdj-ideas', enabled: false }]);
});
