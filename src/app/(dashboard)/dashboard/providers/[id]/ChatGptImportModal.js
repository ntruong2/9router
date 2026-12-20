import { useEffect, useRef, useState } from "react";
import { Button, Modal, OAuthModal } from "@/shared/components";

const endpoint = "/api/providers/chatgpt-import";

export default function ChatGptImportModal({ providerInfo, onConnected, onClose }) {
  const [queue, setQueue] = useState(null);
  const [selected, setSelected] = useState([]);
  const [active, setActive] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error("Could not load the import list. Close and reopen to retry.");
        setQueue(await res.json());
      }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, []);

  async function update(action) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setActive(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, revision: queue.revision, ids: action === "create" ? selected : undefined }),
      });
      const next = await res.json();
      if (!res.ok) throw new Error(next.error);
      setQueue(next);
      setSelected([]);
      if (action === "start") setActive(next.items.find(item => item.status === "waiting"));
      if (action === "sync") onConnected();
      if (action === "pause") onClose();
    } catch (err) {
      setError(err.message || "Reopen the list to continue.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const { options = [], items = [] } = queue || {};
  const available = options.filter(o => !o.linked);
  const count = status => items.filter(i => i.status === status).length;
  const remaining = count("pending") + count("waiting");
  const progress = `${items.length - remaining}/${items.length} processed · ${count("done")} connected · ${count("failed")} failed · ${count("skipped")} skipped`;
  if (active) return (
    <OAuthModal isOpen provider="chatgpt" providerInfo={providerInfo} codexConnectionId={active.id}
      oauthMeta={{ importRevision: queue.revision }} importInfo={{ email: active.email, progress, update }}
      onClose={() => update("pause")} onSuccess={() => update("sync")} />
  );

  return (
    <Modal isOpen title="Import from Codex" onClose={onClose}>
      <div className="space-y-4 text-sm">
        {error && <p role="alert" className="text-red-600">{error}</p>}
        {!queue && !error && <p>Loading accounts…</p>}
        {queue && !items.length && (!options.length ? <p>No Codex accounts with an email found. Connect Codex first.</p> : <>
          <p>Choose accounts to authorize one at a time. This list is shared on this server.</p>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" disabled={!available.length || busy} checked={!!available.length && selected.length === available.length}
              onChange={e => setSelected(e.target.checked ? available.map(o => o.id) : [])} />
            Select all available ({available.length})
          </label>
          <div className="max-h-[42vh] divide-y divide-border overflow-auto">
            {options.map(o => <label key={o.id} className="flex items-center gap-2 py-3">
              <input type="checkbox" disabled={o.linked || busy} checked={selected.includes(o.id)}
                onChange={e => setSelected(e.target.checked ? [...selected, o.id] : selected.filter(id => id !== o.id))} />
              <span className="flex-1 break-all">{o.email}</span>{o.linked && <span className="text-xs text-text-muted">Use Reconnect</span>}
            </label>)}
          </div>
          <Button fullWidth disabled={!selected.length || busy} onClick={() => update("create")}>Create list ({selected.length})</Button>
        </>)}
        {!!items.length && <>
          <p role="status">{progress}</p>
          <progress className="w-full accent-primary" max={items.length} value={items.length - remaining} />
          <div className="max-h-[35vh] divide-y divide-border overflow-auto">
            {items.map(i => <div key={i.id} className="flex justify-between gap-2 py-2"><span className="break-all">{i.email || "Account removed"}</span><span className="capitalize">{i.status}</span></div>)}
          </div>
          {!!remaining && <p>Close all Incognito windows before continuing. A new link replaces any previous link.</p>}
          <div className="flex flex-wrap gap-2">
            {!!remaining && <Button disabled={busy} onClick={() => update("start")}>Continue</Button>}
            {!!count("failed") && <Button variant="secondary" disabled={busy} onClick={() => update("retry")}>Retry failed</Button>}
            <Button variant="secondary" disabled={busy} onClick={onClose}>{remaining ? "Close" : "Done"}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { if (window.confirm("Clear this shared list? Connected accounts will stay saved.")) update("clear"); }}>Clear list</Button>
          </div>
        </>}
      </div>
    </Modal>
  );
}
