"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Button, Modal, OAuthModal } from "@/shared/components";
import { parseEmails, restoreOptions, restoreQueue, transition } from "./codexQueue";
import { translate } from "@/i18n/runtime";

const PLACEHOLDER = `[
  {
    "accessToken": "eyJhbGc...",
    "refreshToken": "rt_...",
    "idToken": "eyJhbGc...",
    "email": "user@example.com"
  }
]`;

function normalizeToArray(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    if (Array.isArray(parsed.accounts)) return parsed.accounts;
    return [parsed];
  }
  return null;
}

const STORAGE_KEY = "codex.emailQueue.v1";
const OPTIONS_KEY = "codex.emailQueue.options.v1";
const labels = { pending: "Đang chờ", connected: "Đã kết nối", skipped: "Đã bỏ qua" };

function readQueue() {
  try {
    return restoreQueue(sessionStorage.getItem(STORAGE_KEY));
  } catch {
    return restoreQueue(null);
  }
}

function readOptions() {
  try {
    return restoreOptions(sessionStorage.getItem(OPTIONS_KEY));
  } catch {
    return restoreOptions(null);
  }
}

export default function BulkImportCodexModal({ isOpen, onClose, onSuccess, proxyPools = [] }) {
  const [queue, dispatch] = useReducer(transition, null, readQueue);
  const { rows, attempt, mismatch } = queue;
  const [emailMode, setEmailMode] = useState(rows.length > 0);
  const [emailError, setEmailError] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [options, setOptions] = useState(readOptions);
  const [proxyFailed, setProxyFailed] = useState([]);
  const { autoNext, proxyPoolId } = options;
  const activePools = proxyPools.filter(pool => pool.isActive === true);
  const proxyMissing = !!proxyPoolId && !activePools.some(pool => pool.id === proxyPoolId);
  const nextId = useRef(0);
  const current = rows.find(row => row.status === "pending");
  const currentEmail = current?.email;
  const onCodexResult = useCallback(async ({ email, connectionId }) => {
    dispatch({ type: "result", id: attempt, email, nextId: autoNext ? ++nextId.current : undefined });
    // Only the account that was asked for: a mismatch may be one already set up.
    if (proxyPoolId && email?.trim().toLowerCase() === currentEmail) {
      try {
        const res = await fetch(`/api/providers/${connectionId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ proxyPoolId }),
        });
        if (!res.ok) throw new Error();
      } catch {
        setProxyFailed(list => [...list, currentEmail]);
      }
    }
    onSuccess?.();
  }, [attempt, autoNext, currentEmail, onSuccess, proxyPoolId]);

  useEffect(() => {
    try {
      if (rows.length) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
      else sessionStorage.removeItem(STORAGE_KEY);
      sessionStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [rows, options]);

  const loadEmails = (event) => {
    event.preventDefault();
    const field = event.currentTarget.elements.emails;
    try {
      dispatch({ type: "load", emails: parseEmails(field.value) });
      setProxyFailed([]);
      setEmailError(false);
    } catch {
      if (field.value.includes("----")) field.value = "";
      setEmailError(true);
    }
  };
  const [jsonText, setJsonText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [parseError, setParseError] = useState("");
  const [result, setResult] = useState(null);

  const handleClose = () => {
    if (submitting) return;
    setJsonText("");
    setParseError("");
    setResult(null);
    onClose();
  };

  const handleSubmit = async () => {
    setParseError("");
    setResult(null);

    const trimmed = jsonText.trim();
    if (!trimmed) return;

    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      setParseError(`${translate("Invalid JSON")}: ${err.message}`);
      return;
    }

    const accounts = normalizeToArray(parsed);
    if (!accounts || accounts.length === 0) {
      setParseError(translate("No accounts found in input"));
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/oauth/codex/bulk-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accounts }),
      });
      const data = await res.json();
      if (!res.ok) {
        setParseError(data?.error || `Request failed: ${res.status}`);
        return;
      }
      setResult(data);
      if (data.success > 0 && typeof onSuccess === "function") {
        onSuccess();
      }
    } catch (err) {
      setParseError(err.message || translate("Request failed"));
    } finally {
      setSubmitting(false);
    }
  };

  const failedItems = result?.results?.filter((r) => !r.ok) || [];

  if (attempt !== null) {
    return (
      <OAuthModal key={attempt} isOpen={isOpen} provider="codex" providerInfo={{ name: "Codex" }}
        queueEmail={current.email} onCodexResult={onCodexResult}
        onCodexRetry={() => dispatch({ type: "restart", id: attempt, nextId: ++nextId.current })}
        onClose={() => dispatch({ type: "pause", id: attempt })} />
    );
  }

  return (
    <Modal isOpen={isOpen} title={translate("Bulk Add Codex Accounts")} onClose={handleClose}>
      <div className="flex gap-2 mb-4">
        <Button variant={emailMode ? "secondary" : "primary"} onClick={() => setEmailMode(false)}>JSON Tokens</Button>
        <Button disabled={submitting} variant={emailMode ? "primary" : "secondary"} onClick={() => setEmailMode(true)}>Email OAuth</Button>
      </div>
      {emailMode ? (
        <div className="flex flex-col gap-3 text-sm">
          {storageError && <p role="alert">Không lưu được tiến độ trong tab. Đóng cửa sổ có thể mất danh sách.</p>}
          {proxyFailed.length > 0 && (
            <p role="alert" className="text-amber-600 break-all">Đã kết nối nhưng chưa gán được proxy: {proxyFailed.join(", ")}. Gán lại bằng nút Proxy ở từng tài khoản.</p>
          )}
          {(!rows.length || current) && (
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                Proxy cho cả danh sách
                <select value={proxyPoolId} onChange={(e) => setOptions({ ...options, proxyPoolId: e.target.value })}
                  className="w-full rounded border border-accent/30 bg-sidebar p-2">
                  <option value="">Không gán proxy</option>
                  {proxyMissing && <option value={proxyPoolId}>Proxy đã chọn không còn hoạt động</option>}
                  {activePools.map(pool => <option key={pool.id} value={pool.id}>{pool.name}</option>)}
                </select>
              </label>
              {proxyMissing && <p role="alert" className="text-amber-600">Proxy đã chọn đang tắt hoặc đã bị xoá. Chọn proxy khác để tiếp tục.</p>}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={autoNext} onChange={(e) => setOptions({ ...options, autoNext: e.target.checked })} />
                Tự mở tài khoản tiếp theo khi kết nối xong
              </label>
            </div>
          )}
          {!rows.length ? (
            <form onSubmit={loadEmails} className="flex flex-col gap-3">
              <label htmlFor="codex-emails">Mỗi dòng một email. Không nhập mật khẩu, khóa 2FA hoặc OTP.</label>
              <textarea id="codex-emails" name="emails" autoComplete="off" spellCheck={false} required
                className="rounded border border-accent/30 bg-sidebar p-2 min-h-40" placeholder="user@example.com" />
              {emailError && <p role="alert" className="text-red-500">Danh sách không hợp lệ. Chỉ nhập địa chỉ email.</p>}
              <Button type="submit">Tạo hàng chờ</Button>
            </form>
          ) : (
            <>
              <p aria-live="polite">{Object.entries(labels).map(([status, label]) => `${label}: ${rows.filter(row => row.status === status).length}`).join(" · ")}</p>
              {mismatch && <p role="alert" className="text-amber-600">Kết nối đã lưu nhưng email không khớp hoặc bị thiếu. Kiểm tra tài khoản trước khi tiếp tục.</p>}
              {current && <p className="break-all">Tiếp theo: <strong>{current.email}</strong></p>}
              <ul className="max-h-56 overflow-y-auto divide-y divide-accent/20">
                {rows.map(row => (
                  <li key={row.email} className="flex items-center justify-between gap-2 py-2">
                    <span className="break-all">{row.email}</span>
                    <span className="shrink-0 text-xs">{labels[row.status]}</span>
                    {row.status === "skipped" && <Button size="sm" variant="ghost" onClick={() => dispatch({ type: "retry", email: row.email })}>Thử lại</Button>}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                {current && <>
                  <Button disabled={proxyMissing} onClick={() => dispatch({ type: "start", id: ++nextId.current })}>{mismatch ? "Thử lại" : "Tiếp tục với OpenAI"}</Button>
                  <Button variant="secondary" onClick={() => dispatch({ type: "skip" })}>Bỏ qua</Button>
                </>}
                <Button variant="ghost" onClick={() => dispatch({ type: "load", emails: [] })}>Xóa danh sách</Button>
              </div>
            </>
          )}
        </div>
      ) : (
      <div className="flex flex-col gap-4">
        <p className="text-xs text-text-muted">
          {translate(
            "Paste an array of codex account JSON objects. Each must include accessToken (and ideally refreshToken, idToken)."
          )}
        </p>

        <textarea
          className="w-full rounded border border-accent/30 bg-sidebar p-2 text-sm font-mono resize-y min-h-[240px] focus:outline-none focus:ring-1 focus:ring-primary"
          placeholder={PLACEHOLDER}
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          disabled={submitting}
        />

        {parseError && (
          <p className="text-xs text-red-500 break-words">{parseError}</p>
        )}

        {result && (
          <div className="flex flex-col gap-2">
            <div
              className={`text-sm font-medium ${
                result.failed > 0 ? "text-amber-600 dark:text-amber-400" : "text-green-600 dark:text-green-400"
              }`}
            >
              ✓ {result.success} {translate("added")}
              {result.failed > 0 ? `, ✗ ${result.failed} ${translate("failed")}` : ""}
            </div>
            {failedItems.length > 0 && (
              <ul className="rounded border border-accent/20 bg-sidebar/50 p-2 text-xs font-mono max-h-40 overflow-y-auto">
                {failedItems.map((item) => (
                  <li key={item.index} className="text-red-700 dark:text-red-400">
                    [{item.index}] {item.error}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex gap-2">
          <Button
            onClick={handleSubmit}
            fullWidth
            disabled={submitting || !jsonText.trim()}
          >
            {submitting ? translate("Importing...") : translate("Import All")}
          </Button>
          <Button onClick={handleClose} variant="ghost" fullWidth disabled={submitting}>
            {translate("Close")}
          </Button>
        </div>
      </div>
      )}
    </Modal>
  );
}

BulkImportCodexModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onSuccess: PropTypes.func,
  proxyPools: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.string, name: PropTypes.string, isActive: PropTypes.bool })),
};
