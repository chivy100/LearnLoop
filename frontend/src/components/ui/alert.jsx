const variants = {
  error: 'border-red-300 bg-danger-soft text-red-950',
  success: 'border-emerald-300 bg-success-soft text-success',
  info: 'border-teal-200 bg-teal-100 text-teal-900',
  warning: 'border-amber-300 bg-warning-soft text-amber-950',
};

export default function Alert({ variant = 'info', className = '', ...props }) {
  return <div className={cn('rounded-xl border px-4 py-3 text-sm leading-relaxed', variants[variant] || variants.info, className)} {...props} />;
}
import { cn } from './utils.js';

