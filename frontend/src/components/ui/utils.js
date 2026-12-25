export function cn(...classes) {
  return classes.filter((value) => typeof value === 'string' && value.trim()).join(' ');
}
