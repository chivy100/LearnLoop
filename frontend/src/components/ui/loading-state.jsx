import { Skeleton } from './skeleton.jsx';
import { cn } from './utils.js';

/** What is being fetched, with placeholder lines so the page does not look empty. */
export default function LoadingState({ children, className = '' }) {
  return (
    <div className={cn('ll-loading', className)} role="status" aria-live="polite" data-loading>
      <span>{children}</span>
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  );
}
