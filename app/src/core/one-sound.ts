// One sound at a time: whatever starts playing (Listen, a video, an answer read aloud) pauses the others, so two
// voices never talk over each other and the lock-screen buttons always drive the sound that is heard.
const owners = new Map<string, () => void>();

export function claimSound(who: string, pauseMe: () => void): void {
  owners.set(who, pauseMe);
  for (const [k, pause] of owners) if (k !== who) { try { pause(); } catch { /* a player that is gone */ } }
}
