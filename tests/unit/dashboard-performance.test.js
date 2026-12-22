import { expect, it, vi, afterEach } from 'vitest';
import { GET as providers } from '@/app/api/providers/route.js';
import { GET as speed } from '@/app/api/usage/speed/route.js';
import { getSpeedRows } from '@/lib/db/index.js';
vi.mock('@/lib/db/repos/sessionPins.js',()=>({listPins:async()=>[{session:'anon',connectionId:'abcdefgh-1',switches:1,cacheRatio:0.5}]}));

vi.mock('@/lib/db/repos/settingsRepo.js',()=>({getSettings:async()=>({})}));
vi.mock('@/models', () => ({
  getProviderNodes: async () => [],
  getProviderConnections: async (filter = {}) => [
    { id: '1', provider: 'codex', email: 'a@example.org', accessToken: 'secret' },
    { id: '2', provider: 'chatgpt', email: 'A@example.org' },
  ].filter(c => !filter.provider || c.provider === filter.provider),
}));
vi.mock('@/lib/db/index.js', () => ({ SPEED_PERIODS: ['1h','24h'], getSpeedRows: vi.fn(async () => ({rows: [], accountNames: {}})) }));
afterEach(() => vi.useRealTimers());
it('scopes provider details without returning accounts from other providers', async () => {
  expect((await (await providers()).json()).connections).toHaveLength(2);
  const response = await providers(new Request('http://localhost/api/providers?provider=chatgpt'));
  const data = await response.json();
  expect(data.connections.map(c => c.id)).toEqual(['2']);
  expect(Object.keys(data)).toEqual(['connections']);
  expect(JSON.stringify(data)).not.toContain('secret');
});
it('shares speed work by period, expires and retries failures', async () => {
  // The aggregation yields with setImmediate, so that one stays real.
  vi.useFakeTimers({ toFake: ['Date','setTimeout','clearTimeout','setInterval','clearInterval'] });
  const read = period => speed(new Request(`http://localhost/api/usage/speed?period=${period}`));
  const responses = await Promise.all([read('24h'),read('24h'),read('1h')]);
  const body = await responses[2].json();
  expect(body.pools[0]).toMatchObject({provider:'codex',enabled:1,windows:[]});
  expect(body.resources.rssBytes).toBeGreaterThan(0);
  expect(Number.isFinite(body.resources.loopMs)).toBe(true);
  expect(body.resources.loop.samples).toBe(0);
  expect(body.health).toEqual([]);
  expect(body.cacheSavings).toEqual({cached:0,priced:0,usd:null});
  expect(JSON.stringify(body.pools)).not.toContain('secret');
  expect(body.live).toMatchObject({running:0,waiting:0,attempts:0,errorRate:null,fallbackRate:null});
  expect(body.sessions).toEqual([{session:'anon',account:'abcdefgh',switches:1,cacheRatio:0.5}]);
  expect(await responses[0].json()).toEqual(await responses[1].json());
  await read('24h');
  expect(getSpeedRows).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(6000);
  getSpeedRows.mockRejectedValueOnce(Error('temporary'));
  expect((await read('24h')).status).toBe(500);
  expect((await read('24h')).status).toBe(200);
  expect(getSpeedRows).toHaveBeenCalledTimes(4);
});
