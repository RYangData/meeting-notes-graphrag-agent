import type { Config } from "tailwindcss";

export default {
  // Opt into class-based dark mode. The app has no theme toggle and its surfaces
  // are light, so Tailwind's default `media` strategy would fire `dark:` variants
  // whenever the OS is dark — turning markdown headings white on the always-light
  // chat background (invisible titles). With "class", `dark:` only applies under a
  // `.dark` ancestor, which nothing sets → deterministic light mode.
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
} satisfies Config;
