import {it,expect} from 'vitest';
import {parseLine,selectLines,groupLines} from '@/app/(dashboard)/dashboard/console-log/consoleView.js';

it('groups adjacent messages across timestamps only, preserving raw lines and session tags',()=>{
  const rows=['[10:00:00] 🔵 ▶ POST cx/a','[10:00:01] 🔵 ▶ POST cx/a','other','[10:00:03] 🔵 ▶ POST cx/a','[10:00:04] 🟡 ▶ POST cx/a'].map((s,id)=>({...parseLine(s),id}));
  const groups=groupLines(selectLines(rows,'cx/a','All'));
  expect(groups.map(g=>g.lines.length)).toEqual([2,1,1]);
  expect(groups[0].lines).toEqual(rows.slice(0,2));
});
it('separates total latency from TTFT and ignores unrelated times',()=>{
  expect(parseLine('[12:33:45] 🔵 📊 DONE 1240ms · TTFT 120ms · IN 7 · OUT 8')).toMatchObject({latency:'1240ms',text:'TTFT 120ms · IN 7 · OUT 8'});
  expect(parseLine('[12:33:45] 🟡 ✗ ERROR 401 · cgt/a · 310ms\nToken revoked').latency).toBe('310ms');
  expect(parseLine('retry in 300ms').latency).toBeFalsy();
});

it('keeps correlation separate from level and retains raw multiline errors',()=>{
  const raw='[22:33:45] 🟡 ✗ ERROR 401 · cgt/astra\n    token revoked';
  expect(parseLine(raw)).toMatchObject({time:'22:33:45',level:'Error',label:'401',raw});
  expect(parseLine('[22:33:45] 🔴 ▶ POST cx/astra')).toMatchObject({level:'Request',label:'POST',text:'cx/astra'});
  expect(parseLine('[22:33:45] ⚪ ⚙ RTK:51').level).toBe('Info');
  expect(parseLine('[22:33:45] 🟡 📊 501 tokens').level).toBe('Success');
  expect(parseLine('[22:33:45] ⚠️  [AUTH] retry').level).toBe('Warning');
  expect(parseLine('plain text').text).toBe('plain text');
});
it('searches full messages and intersects with the selected level',()=>{
  const rows=['[ERROR] request\nCX/Alpha','POST cx/alpha','ERROR other'].map(parseLine);
  expect(selectLines(rows,' cx/alpha ','Error')).toEqual([rows[0]]);
  expect(selectLines(rows,'','All')).toEqual(rows);
});
