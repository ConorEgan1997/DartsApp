/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        board: { 950: '#07090a', 900: '#0d1112', 800: '#151b1c', 700: '#1f2729', 600: '#2c3739' },
        oche: { 400: '#4ade80', 500: '#22c55e', 600: '#16a34a', 700: '#15803d' },
        flight: { 400: '#f87171', 500: '#ef4444' },
      },
      fontFamily: { display: ['"Barlow Condensed"', 'system-ui', 'sans-serif'], sans: ['Inter', 'system-ui', 'sans-serif'] },
    },
  },
  plugins: [],
};
