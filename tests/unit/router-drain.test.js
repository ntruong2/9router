import {it,expect} from 'vitest';
import {createRequire} from 'node:module';
import http from 'node:http';
import {once, EventEmitter} from 'node:events';

it('marks draining before close and lets an accepted stream finish on localhost',async()=>{
  const create=http.createServer;
  const {trackServer}=createRequire(import.meta.url)('../../custom-server.js');
  http.createServer=create;
  let end;
  const server=create((req,res)=>{res.write('begin');end=()=>res.end('end')});
  const signals=new EventEmitter();
  const state=trackServer(server,signals);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const response=await fetch(`http://127.0.0.1:${server.address().port}`,{signal:AbortSignal.timeout(3000)});
    expect(state.connections).toBe(1);
    expect(state.draining).toBe(false);
    signals.emit('SIGTERM');
    expect(state.draining).toBe(true);
    const closed=once(server,'close');
    server.close();
    end();
    expect(await response.text()).toBe('beginend');
    await closed;
    expect(signals.listenerCount('SIGINT')).toBe(0);
  } finally {server.closeAllConnections();server.close()}
});
