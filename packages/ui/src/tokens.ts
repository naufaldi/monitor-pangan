/**
 * Hex mirror of the color tokens in tokens.css, for places CSS variables cannot
 * reach (Leaflet path styles, SVG attributes). tokens.test.ts keeps them in sync.
 */
export const color = {
  canvas: "#fff6de",
  paper: "#fffbed",
  ink: "#123f30",
  slate: "#505940",
  hairline: "#b6b296",
  ember: "#a92d18",
  emberSoft: "#ffe9df",
  heat: "#f97316",
  heatSoft: "#fff1e6",
  gold: "#eab308",
  goldSoft: "#fdf8e6",
  leaf: "#00bd7d",
  leafSoft: "#e7f6ef",
  leafDeep: "#106344",
  selected: "#ffedba",
  highlight: "#ffd14a",
  chili: "#be341d",
  water: "#d5eae2",
  plotGap: "#1a1c16",
  plotFlat: "#ffffff",
  plotHigh: "#dc2626",
  plotLow: "#00714c",
} as const

export type ColorToken = keyof typeof color
