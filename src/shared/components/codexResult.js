// Proxy polling returns the identity directly; exchange wraps it in connection.
export function codexResult(data) {
  const email = data.status === "done" ? data.email : data.connection?.email;
  return { email: typeof email === "string" ? email : null };
}
