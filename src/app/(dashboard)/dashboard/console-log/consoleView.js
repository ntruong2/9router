// The dot identifies a request group, not severity.
const tags = new Map(Object.entries({
  '🟢':'#16a34a','🔵':'#3b82f6','🟣':'#a855f7','🟡':'#eab308',
  '🟠':'#f97316','🔴':'#ef4444','⚪':'#94a3b8','🟤':'#a16207',
}));

export function parseLine(raw) {
  const [,time,tag,icon,body] = raw.match(/^(?:\[(\d\d:\d\d:\d\d)\]\s*)?(?:([🟢🔵🟣🟡🟠🔴⚪🟤])\s+)?(?:([▶⚙✗📊🔑⚠❌ℹ🔍📥📤💥🌊])️?\s+)?(.*)$/su);
  const method = body.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+/);
  const status = body.match(/^(?:(?:ERROR|BLOCKED)\s+)?([1-5]\d\d)\b/);
  let level = 'Info';
  if (['✗','❌','💥'].includes(icon) || /^\[?(?:ERROR|BLOCKED|FATAL)\b/i.test(body)) level='Error';
  else if (icon==='⚠' || /^\[?(?:WARN(?:ING)?|RETRY)\b/i.test(body)) level='Warning';
  else if (icon==='📊') level='Success';
  else if (method || icon==='▶' || icon==='📥') level='Request';
  else if (status && (icon==='📤' || time || /^\d{3} \(/.test(body))) level=Number(status[1])>=400?'Error':'Success';
  const prefix = level==='Request' ? method : icon==='📊' ? null : status;
  const label = prefix?.[1] ?? ({Success:'OK',Request:'REQ',Warning:'WARN',Error:'ERROR',Info:'INFO'})[level];
  // The label column already shows this level.
  let text = prefix ? body.slice(prefix[0].length).replace(/^\s*·?\s*/,'') : body.replace(/^\[(?:WARN|ERROR)\]\s*/,'');
  const duration = icon==='📊' ? text.match(/^DONE (\d+ms) · /) :
    icon==='✗' ? text.match(/ · (\d+ms)(?=\s|$)/) :
    ['📤','💥'].includes(icon) ? text.match(/^\((\d+ms)\)\s*/) : null;
  if(duration) text=text.replace(duration[0],'');
  return {raw,time,tag:tags.get(tag),level,label,text:text || body || raw,latency:duration?.[1]};
}

export function formatLatency(latency) {
  const ms=parseInt(latency,10);
  return ms>=1000 ? `${(ms/1000).toFixed(1)}s` : latency||'';
}

export function groupLines(rows) {
  const groups=[];
  for(const row of rows) {
    const key=row.raw.replace(/^\[\d\d:\d\d:\d\d\]\s*/, '');
    const last=groups.at(-1);
    if(last?.key===key && last.lines.at(-1).id+1===row.id) last.lines.push(row);
    else groups.push({key,lines:[row]});
  }
  return groups;
}

export function selectLines(rows,query,level) {
  const term = query.trim().toLowerCase();
  return rows.filter(row=>(level==='All'||row.level===level) && row.raw.toLowerCase().includes(term));
}
