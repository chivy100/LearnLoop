/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        teal: {
          900: 'rgb(var(--ll-teal-900) / <alpha-value>)',
          700: 'rgb(var(--ll-teal-700) / <alpha-value>)',
          100: 'rgb(var(--ll-teal-100) / <alpha-value>)',
        },
        ink: 'rgb(var(--ll-ink) / <alpha-value>)',
        'text-secondary': 'rgb(var(--ll-text-secondary) / <alpha-value>)',
        muted: 'rgb(var(--ll-muted) / <alpha-value>)',
        canvas: 'rgb(var(--ll-canvas) / <alpha-value>)',
        surface: 'rgb(var(--ll-surface) / <alpha-value>)',
        elevated: 'rgb(var(--ll-elevated) / <alpha-value>)',
        subtle: 'rgb(var(--ll-subtle) / <alpha-value>)',
        'nav-surface': 'rgb(var(--ll-nav-surface) / <alpha-value>)',
        border: 'rgb(var(--ll-border) / <alpha-value>)',
        hairline: 'rgb(var(--ll-border-hairline) / <alpha-value>)',
        danger: 'rgb(var(--ll-danger) / <alpha-value>)',
        'danger-soft': 'rgb(var(--ll-danger-soft) / <alpha-value>)',
        success: 'rgb(var(--ll-success) / <alpha-value>)',
        'success-soft': 'rgb(var(--ll-success-soft) / <alpha-value>)',
        warning: 'rgb(var(--ll-warning) / <alpha-value>)',
        'warning-soft': 'rgb(var(--ll-warning-soft) / <alpha-value>)',
        info: 'rgb(var(--ll-info) / <alpha-value>)',
        'info-soft': 'rgb(var(--ll-info-soft) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
        editorial: ['"Be Vietnam Pro"', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
      },
      boxShadow: {
        card: 'var(--ll-shadow)',
        overlay: 'var(--ll-shadow-overlay)',
      },
      maxWidth: {
        auth: '76rem',
        'auth-card': '28rem',
        content: '80rem',
      },
    },
  },
  plugins: [],
};
