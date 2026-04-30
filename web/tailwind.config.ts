import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        soil: "#564138",
        vine: "#44624A",
        sun: "#E6A83B",
        mist: "#F3F1EA",
      },
    },
  },
  plugins: [],
};

export default config;
