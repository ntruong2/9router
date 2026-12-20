import { performance } from 'node:perf_hooks';
import { setImmediate } from 'node:timers/promises';

let sample;
export function workerResources() {
  const now=performance.now();
  if (sample && now-sample.now<5000) return sample.result;
  const cpu=process.cpuUsage();
  const elapsed=sample ? now-sample.now : 0;
  const pct=sample ? (cpu.user+cpu.system-sample.cpu.user-sample.cpu.system)/(10*elapsed) : null;
  const result=setImmediate().then(()=>({
    cpuPct:pct,rssBytes:process.memoryUsage.rss(),loopMs:performance.now()-now,
    connections:globalThis[Symbol.for('9router.httpState')]?.connections ?? null,
  }));
  sample={now,cpu,result};
  return result;
}
