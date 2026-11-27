import React from "react";

const MC_COLORS: Record<string, string> = {
  "0": "#111827",
  "1": "#2563eb",
  "2": "#16a34a",
  "3": "#0891b2",
  "4": "#dc2626",
  "5": "#9333ea",
  "6": "#f59e0b",
  "7": "#cbd5e1",
  "8": "#64748b",
  "9": "#60a5fa",
  a: "#4ade80",
  b: "#22d3ee",
  c: "#f87171",
  d: "#f472b6",
  e: "#fde047",
  f: "#ffffff",
};

interface TextRun {
  text: string;
  color?: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

export function parseMinecraftText(input: string): TextRun[] {
  const runs: TextRun[] = [];
  let color: string | undefined;
  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;
  let buf = "";

  const flush = () => {
    if (!buf) return;
    runs.push({ text: buf, color, bold, italic, underline, strike });
    buf = "";
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "§" && i + 1 < input.length) {
      const code = input[i + 1].toLowerCase();
      flush();
      i++;
      if (MC_COLORS[code]) {
        color = MC_COLORS[code];
        bold = false;
        italic = false;
        underline = false;
        strike = false;
      } else if (code === "l") {
        bold = true;
      } else if (code === "o") {
        italic = true;
      } else if (code === "n") {
        underline = true;
      } else if (code === "m") {
        strike = true;
      } else if (code === "r") {
        color = undefined;
        bold = false;
        italic = false;
        underline = false;
        strike = false;
      }
      continue;
    }
    buf += ch;
  }
  flush();
  return runs;
}

export const McFormattedText: React.FC<{ text: string; className?: string }> = ({
  text,
  className,
}) => {
  const runs = parseMinecraftText(text);
  return (
    <span className={className}>
      {runs.map((run, idx) => (
        <span
          key={idx}
          style={{
            color: run.color,
            fontWeight: run.bold ? 700 : undefined,
            fontStyle: run.italic ? "italic" : undefined,
            textDecoration:
              run.underline && run.strike
                ? "underline line-through"
                : run.underline
                  ? "underline"
                  : run.strike
                    ? "line-through"
                    : undefined,
          }}
        >
          {run.text}
        </span>
      ))}
    </span>
  );
};

export function formatTimeMs(ms: number, withTenths = false): string {
  const clamped = Math.max(0, Math.floor(ms));
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const base = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  if (!withTenths) return base;
  const tenths = Math.floor((clamped % 1000) / 100);
  return `${base}.${tenths}`;
}
