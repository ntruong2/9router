import { useCallback, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

const listStyle = "min-w-0 divide-y divide-black/[0.03] dark:divide-white/[0.03] max-h-[500px] overflow-y-auto pr-1";

export default function ConnectionList({ connections, children }) {
  if (connections.length <= 50) {
    return <div className={listStyle}>{connections.map(children)}</div>;
  }
  return <VirtualList connections={connections}>{children}</VirtualList>;
}

function VirtualList({ connections, children }) {
  const container = useRef(null);
  const getItemKey = useCallback(index => connections[index].id, [connections]);
  const list = useVirtualizer({
    count: connections.length,
    getScrollElement: () => container.current,
    getItemKey,
    estimateSize: () => 78,
    overscan: 6,
  });
  const items = list.getVirtualItems();
  return (
    <div ref={container} className={listStyle}>
      <div style={{ height: list.getTotalSize() }}>
        <div className="divide-y divide-black/[0.03] dark:divide-white/[0.03]" style={{ paddingTop: items[0]?.start ?? 0 }}>
          {items.map(({ key, index }) => (
            <div key={key} data-index={index} ref={list.measureElement}>
              {children(connections[index], index)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
