function validEmail(email) {
  return typeof email === 'string' && email.length <= 254 && !email.includes('----') &&
    /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(email);
}

export function parseEmails(text) {
  const emails = text.split('\n').map(line => line.trim().toLowerCase()).filter(Boolean);
  if (!emails.length || !emails.every(validEmail)) throw new Error('Invalid email list');
  return [...new Set(emails)];
}

const paused = rows => ({ rows, attempt: null, mismatch: false });

export function restoreQueue(json) {
  try {
    const rows = JSON.parse(json);
    if (!Array.isArray(rows)) return paused([]);
    const seen = new Set();
    for (const { email, status } of rows) {
      if (!validEmail(email) || email !== email.toLowerCase() || seen.has(email) ||
          !['pending', 'connected', 'skipped'].includes(status)) return paused([]);
      seen.add(email);
    }
    return paused(rows.map(({ email, status }) => ({ email, status })));
  } catch {
    return paused([]);
  }
}

/** Settings kept with the list: a reload must not quietly drop the chosen proxy. */
export function restoreOptions(json) {
  try {
    const { autoNext, proxyPoolId } = JSON.parse(json);
    return { autoNext: autoNext !== false, proxyPoolId: typeof proxyPoolId === 'string' ? proxyPoolId : '' };
  } catch {
    return { autoNext: true, proxyPoolId: '' };
  }
}

export function transition(queue, event) {
  const { rows, attempt } = queue;
  const current = rows.find(row => row.status === 'pending');
  const update = status => paused(rows.map(row => row === current ? { ...row, status } : row));
  if (attempt !== null) {
    if (event.id !== attempt) return queue;
    if (event.type === 'restart') return { ...queue, attempt: event.nextId };
    if (event.type === 'pause') return paused(rows);
    if (event.type !== 'result') return queue;
    if (event.email?.trim().toLowerCase() !== current.email) return { ...paused(rows), mismatch: true };
    const next = update('connected');
    // nextId asks to go straight on to the following account.
    return event.nextId && next.rows.some(row => row.status === 'pending') ? { ...next, attempt: event.nextId } : next;
  }
  switch (event.type) {
    case 'load': return paused(event.emails.map(email => ({ email, status: 'pending' })));
    case 'start': return current ? { ...paused(rows), attempt: event.id } : queue;
    case 'skip': return current ? update('skipped') : queue;
    case 'retry': return paused(rows.map(row => row.email === event.email && row.status === 'skipped'
      ? { ...row, status: 'pending' } : row));
    default: return queue;
  }
}
