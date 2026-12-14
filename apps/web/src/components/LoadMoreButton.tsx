import { Button } from './ui/Button';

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
    <div className="flex justify-center pt-1">
      <Button size="sm" loading={isFetchingNextPage} onClick={onClick}>
        {isFetchingNextPage ? 'Loading…' : 'Load more'}
      </Button>
    </div>
  );
}
