// Transcripts are stored one turn per line as "Speaker: text" (see docs/DATA_FORMAT.md).
// Lines without a speaker label continue the previous turn.

export interface Turn {
  speaker: string;
  text: string;
}

const LABEL = /^([^:\n]{1,60}):\s+(.*)$/;

export function parseTurns(raw: string): Turn[] {
  const turns: Turn[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const m = t.match(LABEL);
    if (m) turns.push({ speaker: m[1].trim(), text: m[2].trim() });
    else if (turns.length) turns[turns.length - 1].text += ` ${t}`;
    else turns.push({ speaker: "", text: t });
  }
  return turns;
}
