import { useSyncExternalStore } from "react";
import PropTypes from "prop-types";

const listeners = new Set();
let timer;
let now = Date.now();

function tick() {
  now = Date.now();
  listeners.forEach(notify => notify());
}

function visibilityChanged() {
  clearInterval(timer);
  if (!document.hidden) {
    tick();
    timer = setInterval(tick, 1000);
  }
}

function subscribe(notify) {
  listeners.add(notify);
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", visibilityChanged);
    visibilityChanged();
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    }
  };
}

const idle = () => () => {};
const empty = () => null;

// Rows only re-render when the earliest active lock changes.
export function useCooldown(connection) {
  const locks = Object.entries(connection)
    .filter(([key, value]) => key.startsWith("modelLock_") && value)
    .map(([, value]) => value)
    .sort();
  const snapshot = () => locks.find(lock => Date.parse(lock) > now) || null;
  return useSyncExternalStore(snapshot() ? subscribe : idle, snapshot, empty);
}

export default function CooldownTimer({ until }) {
  const secs = useSyncExternalStore(subscribe, () => Math.floor((Date.parse(until) - now) / 1000), empty);
  if (secs === null || secs < 0) return null;
  const remaining = secs < 60 ? `${secs}s` : secs < 3600
    ? `${Math.floor(secs / 60)}m ${secs % 60}s`
    : `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;

  return (
    <span className="text-xs text-orange-500 font-mono">
      ⏱ {remaining}
    </span>
  );
}

CooldownTimer.propTypes = {
  until: PropTypes.string.isRequired,
};
