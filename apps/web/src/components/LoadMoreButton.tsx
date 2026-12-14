/** "Load more" for cursor-paginated lists (`useInfiniteQuery`). Hidden when there is no next page. */
export function LoadMoreButton({
  hasNextPage,
  isFetchingNextPage,
  onClick,
}: {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onClick: () => void;
}) {
  if (!hasNextPage) return null;
  return (
    <button
      type="button"
      disabled={isFetchingNextPage}
      aria-busy={isFetchingNextPage || undefined}
      onClick={onClick}
      className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-50"
    >
      {isFetchingNextPage ? 'Loading…' : 'Load more'}
    </button>
  );
}
