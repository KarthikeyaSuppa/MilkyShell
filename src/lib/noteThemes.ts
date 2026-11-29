import { StickyNoteColor } from "../types/shell";

export interface NoteThemeStyle {
  id: StickyNoteColor;
  label: string;
  swatch: string;
  cardBg: string;
  border: string;
  text: string;
  mutedText: string;
  inputBg: string;
}

export const NOTE_THEMES: Record<StickyNoteColor, NoteThemeStyle> = {
  lime: {
    id: "lime",
    label: "Electric Lime",
    swatch: "#b8f91e",
    cardBg:
      "linear-gradient(155deg, rgba(192, 252, 42, 0.90) 0%, rgba(164, 232, 18, 0.84) 100%)",
    border: "rgba(255, 255, 255, 0.55)",
    text: "#151a08",
    mutedText: "rgba(21, 26, 8, 0.68)",
    inputBg: "rgba(255, 255, 255, 0.28)",
  },
  lavender: {
    id: "lavender",
    label: "Soft Lavender",
    swatch: "#d5ccff",
    cardBg:
      "linear-gradient(155deg, rgba(224, 214, 255, 0.92) 0%, rgba(196, 184, 255, 0.84) 100%)",
    border: "rgba(255, 255, 255, 0.62)",
    text: "#19152b",
    mutedText: "rgba(25, 21, 43, 0.66)",
    inputBg: "rgba(255, 255, 255, 0.34)",
  },
  amber: {
    id: "amber",
    label: "Warm Cream",
    swatch: "#ffe184",
    cardBg:
      "linear-gradient(155deg, rgba(255, 234, 160, 0.92) 0%, rgba(252, 209, 108, 0.84) 100%)",
    border: "rgba(255, 255, 255, 0.6)",
    text: "#241904",
    mutedText: "rgba(36, 25, 4, 0.66)",
    inputBg: "rgba(255, 255, 255, 0.32)",
  },
  sky: {
    id: "sky",
    label: "Glacier Sky",
    swatch: "#8ce0ff",
    cardBg:
      "linear-gradient(155deg, rgba(164, 232, 255, 0.90) 0%, rgba(114, 206, 255, 0.84) 100%)",
    border: "rgba(255, 255, 255, 0.58)",
    text: "#091d2b",
    mutedText: "rgba(9, 29, 43, 0.66)",
    inputBg: "rgba(255, 255, 255, 0.32)",
  },
  rose: {
    id: "rose",
    label: "Petal Rose",
    swatch: "#ffb3d1",
    cardBg:
      "linear-gradient(155deg, rgba(255, 200, 224, 0.92) 0%, rgba(255, 158, 200, 0.84) 100%)",
    border: "rgba(255, 255, 255, 0.58)",
    text: "#2b0c1a",
    mutedText: "rgba(43, 12, 26, 0.66)",
    inputBg: "rgba(255, 255, 255, 0.32)",
  },
  glass: {
    id: "glass",
    label: "Frosted Milk",
    swatch: "#ffffff",
    cardBg:
      "linear-gradient(155deg, rgba(255, 255, 255, 0.28) 0%, rgba(255, 255, 255, 0.14) 100%)",
    border: "rgba(255, 255, 255, 0.32)",
    text: "#ffffff",
    mutedText: "rgba(255, 255, 255, 0.72)",
    inputBg: "rgba(0, 0, 0, 0.18)",
  },
};

export const NOTE_COLOR_ORDER: StickyNoteColor[] = [
  "lime",
  "lavender",
  "amber",
  "sky",
  "rose",
  "glass",
];
