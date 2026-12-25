import { forwardRef } from 'react';
import { cn } from './utils.js';

const base = 'button inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-center text-sm font-semibold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60';

const variants = {
  primary: 'button-primary border-transparent',
  secondary: 'button-secondary border-border',
  quiet: 'button-quiet border-transparent',
  danger: 'button-danger border-transparent',
};

export function buttonStyles({ variant = 'primary', wide = false, className = '' } = {}) {
  return cn(base, variants[variant] || variants.primary, wide && 'w-full', className);
}

const Button = forwardRef(function Button({ variant = 'primary', wide = false, className = '', type = 'button', ...props }, ref) {
  return <button ref={ref} className={buttonStyles({ variant, wide, className })} type={type} {...props} />;
});

export default Button;
