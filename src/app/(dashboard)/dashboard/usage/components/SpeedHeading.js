export default function SpeedHeading({icon, title, children}) {
  return <div className="flex min-w-0 items-center gap-2">
    <span aria-hidden="true" className="material-symbols-outlined shrink-0 rounded-full bg-primary/10 p-1.5 text-primary" style={{fontSize:18}}>{icon}</span>
    <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
    <button type="button" popoverTarget={`help-${icon}`} aria-label={`About ${title}`} className="flex size-8 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-surface-2">
      <span aria-hidden="true" className="material-symbols-outlined" style={{fontSize:16}}>info</span>
    </button>
    <div id={`help-${icon}`} popover="auto" className="fixed inset-0 m-auto w-[min(90vw,24rem)] rounded-2xl border border-border bg-surface p-4 text-xs leading-relaxed text-text-secondary shadow-lg backdrop:bg-black/20">
      <div className="mb-2 flex items-center justify-between font-semibold text-text-primary">{title}<button type="button" popoverTarget={`help-${icon}`} popoverTargetAction="hide" aria-label="Close" className="material-symbols-outlined size-8">close</button></div>
      {children}
    </div>
  </div>;
}
