import { cn } from './utils.js';

export function Card({ className = '', as: Component = 'section', ...props }) {
  return <Component className={cn('w-full rounded-2xl border border-hairline bg-surface shadow-card', className)} {...props} />;
}

export function CardHeader({ className = '', ...props }) {
  return <div className={cn('space-y-2', className)} {...props} />;
}

export function CardContent({ className = '', ...props }) {
  return <div className={cn(className)} {...props} />;
}
