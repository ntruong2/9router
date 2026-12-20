const normalize = value => typeof value === "string" ? value.trim().toLowerCase() : "";

export function codexImportOptions(connections) {
  const linked = new Set(connections.filter(c => c.provider === "chatgpt").map(c => normalize(c.email)));
  const options = new Map();
  for (const connection of connections) {
    if (connection.provider !== "codex" || !connection.id) continue;
    const key = normalize(connection.email);
    if (!/^[^@\s]+@[^@\s]+$/.test(key) || options.has(key)) continue;
    options.set(key, { id: connection.id, email: connection.email.trim(), linked: linked.has(key) });
  }
  return [...options.values()];
}

export function checkImportEmail(expected, actual) {
  if (expected && normalize(expected) !== normalize(actual)) {
    throw new Error("ChatGPT did not return the selected Codex email. Try again with the selected account.");
  }
}
