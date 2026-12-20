export default function MoreRows({count, limit, label, onLimit, initial=10}) {
  if (count <= initial) return null;
  const hasMore = limit < count;
  return <button type="button" className="w-full border-t border-border py-3 text-xs font-semibold text-brand-800 hover:bg-surface-2 dark:text-brand-200"
    onClick={()=>onLimit(hasMore ? limit+10 : initial)}>
    Show {hasMore ? 'more' : 'fewer'} {label}
  </button>;
}
