export type SpeechState = {
  frame_id: string;
  phase: "pending" | "done" | "silent";
};

export function bubbleDelay(
  frame: { id: string; text: string; kind: string } | undefined,
  speech: SpeechState | undefined,
  seconds: number,
): number | null {
  if (!frame?.text) return null;
  const current = speech?.frame_id === frame.id ? speech : undefined;
  if (current?.phase === "pending") return null;
  if (current?.phase === "done") return 1000;
  if (frame.kind === "subtitle") return null;
  return seconds > 0 ? seconds * 1000 : null;
}
