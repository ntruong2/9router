import { performance } from 'node:perf_hooks';

export function summarizeDelay(samples,now) {
  const values=samples.filter(s=>now-s.at<60000).map(s=>s.ms).sort((a,b)=>a-b);
  const rank=p=>values[Math.ceil(values.length*p)-1]??null;
  return {samples:values.length,p50:rank(0.5),p95:rank(0.95),max:rank(1)};
}

// The old setImmediate measured the work of assembling this very dashboard.
// Record timer lateness independently of requests, only while Speed is in use.
function readLoop(now) {
  const state=globalThis[Symbol.for('9router.loopSamples')]??={samples:[]};
  state.lastRead=now;
  if (!state.timer) {
    let previous=now;
    state.timer=setInterval(()=>{
      const at=performance.now();
      if (at-state.lastRead>120000) {
        clearInterval(state.timer);
        state.timer=null;
        state.samples=[];
        return;
      }
      state.samples.push({at,ms:Math.max(0,at-previous-250)});
      if (state.samples.length>240) state.samples.shift();
      previous=at;
    },250);
    state.timer.unref?.();
  }
  return summarizeDelay(state.samples,now);
}

let sample;
export function workerResources() {
  const now=performance.now();
  if (sample && now-sample.now<5000) return sample.result;
  const cpu=process.cpuUsage();
  const elapsed=sample ? now-sample.now : 0;
  const pct=sample ? (cpu.user+cpu.system-sample.cpu.user-sample.cpu.system)/(10*elapsed) : null;
  const loop=readLoop(now);
  const result=Promise.resolve({
    // Older dashboard bundles call loopMs.toFixed() during a rolling deploy.
    cpuPct:pct,rssBytes:process.memoryUsage.rss(),loopMs:loop.p50??0,loop,
    connections:globalThis[Symbol.for('9router.httpState')]?.connections ?? null,
  });
  sample={now,cpu,result};
  return result;
}
