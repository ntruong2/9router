import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { getDirectDispatcher, resetDirectDispatchersForTests } from '../../open-sse/utils/proxyFetch.js';

it('shares a cold dispatcher, reuses idle sockets, and allows overlapping streams', async () => {
  resetDirectDispatchersForTests();
  const agents = await Promise.all([getDirectDispatcher(), getDirectDispatcher()]);
  const sockets = [];
  let waiting;
  const server = createServer((req, res) => {
    sockets.push(req.socket);
    if (req.url === '/parallel') {
      if (!waiting) { waiting = res; return; }
      waiting.end('ok');
    }
    res.end('ok');
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const get = async (agent, path) => {
      const {body} = await agent.request({origin:`http://127.0.0.1:${server.address().port}`,path,method:'GET',headersTimeout:1500});
      return body.text();
    };
    await get(agents[0], '/');
    await new Promise(resolve => setImmediate(resolve));
    await get(agents[1], '/');
    expect(await Promise.all(agents.map(agent => get(agent, '/parallel')))).toEqual(['ok','ok']);
    expect(sockets[0] === sockets[1]).toBe(true);
    expect(agents[0] === agents[1]).toBe(true);
    expect(sockets[2] === sockets[3]).toBe(false);
  } finally {
    server.closeAllConnections();
    server.close();
    await Promise.all([...new Set(agents)].map(agent => agent.destroy()));
    resetDirectDispatchersForTests();
  }
});
