import { cn } from './utils.js';

export default function Input({ className = '', ...props }) {
  return (
    <input
      className={cn('min-h-11 w-full rounded-xl border border-border bg-white px-3.5 py-2.5 text-ink shadow-sm outline-none placeholder:text-muted/80 focus-visible:border-teal-700 focus-visible:ring-2 focus-visible:ring-teal-700/20 disabled:cursor-not-allowed disabled:opacity-60', className)}
      {...props}
    />
  );
}
