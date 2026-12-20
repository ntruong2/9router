export function registerShutdown(close) {
  // Next exits explicitly after finishing HTTP requests and after() callbacks.
  const stop = () => {
    if (globalThis[Symbol.for('9router.httpState')]?.draining) return;
    process.exit(0);
  };
  process.once('exit', close);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
