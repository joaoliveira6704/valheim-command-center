/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        void: '#060908',
        abyss: '#0a100e',
        moss: '#101a16',
        pine: '#16241d',
        rune: '#d9b56b',
        gold: '#f0cf8a',
        ember: '#dc8a4f',
        frost: '#93bdb4',
        mist: '#9aa9a2',
        blood: '#c9614d',
        sage: '#6f8f7f',
      },
      fontFamily: {
        display: ['Cinzel', 'Georgia', 'serif'],
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        glass: '0 24px 80px -24px rgba(0,0,0,0.75), inset 0 1px 0 rgba(255,255,255,0.04)',
        glow: '0 0 40px -8px rgba(217,181,107,0.45)',
        'glow-sm': '0 0 18px -4px rgba(217,181,107,0.35)',
      },
      backgroundImage: {
        'rune-grid':
          'linear-gradient(rgba(217,181,107,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(217,181,107,0.035) 1px, transparent 1px)',
      },
      backgroundSize: {
        'rune-grid': '56px 56px',
      },
      animation: {
        'aurora-slow': 'aurora 24s ease-in-out infinite alternate',
        'aurora-slower': 'aurora 34s ease-in-out infinite alternate-reverse',
        'pulse-ring': 'pulseRing 3.4s ease-in-out infinite',
        'float': 'float 7s ease-in-out infinite',
        'shimmer': 'shimmer 2.8s linear infinite',
        'flicker': 'flicker 5s ease-in-out infinite',
      },
      keyframes: {
        aurora: {
          '0%': { transform: 'translate3d(-6%, -4%, 0) scale(1) rotate(0deg)', opacity: '0.55' },
          '50%': { transform: 'translate3d(5%, 6%, 0) scale(1.15) rotate(8deg)', opacity: '0.8' },
          '100%': { transform: 'translate3d(-2%, 8%, 0) scale(1.05) rotate(-6deg)', opacity: '0.6' },
        },
        pulseRing: {
          '0%, 100%': { transform: 'scale(1)', opacity: '0.7' },
          '50%': { transform: 'scale(1.08)', opacity: '0.25' },
        },
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-6px)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        flicker: {
          '0%, 100%': { opacity: '1' },
          '45%': { opacity: '0.82' },
          '50%': { opacity: '1' },
          '55%': { opacity: '0.9' },
        },
      },
    },
  },
  plugins: [],
}
