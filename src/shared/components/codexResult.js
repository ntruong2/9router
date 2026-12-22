// Proxy polling returns the identity directly; exchange wraps it in connection.
export function codexResult(data) {
  const id = data.status === "done" ? data.connectionId : data.connection?.id;
  const email = data.status === "done" ? data.email : data.connection?.email;
  return { email: typeof email === "string" ? email : null, connectionId: typeof id === "string" ? id : null };
}

/**
 * Ask OpenAI for a fresh sign-in with the queued address filled in. Without it,
 * the browser session of the previous account would answer for the next one.
 */
export function queuedAuthUrl(authUrl, email) {
  const url = new URL(authUrl);
  url.searchParams.set("prompt", "login");
  if (email) url.searchParams.set("login_hint", email);
  return url.toString();
}
