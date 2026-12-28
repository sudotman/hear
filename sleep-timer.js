// Sleep timer: stops playback after some listening time, or at the end of the
// current chapter. The clock only runs while something is playing, so pausing
// to talk to someone doesn't use it up.

export const SLEEP_MINUTES = [5, 10, 15, 30, 45, 60];
// The last seconds fade out where the browser allows it (iOS keeps the
// element's volume fixed, and system voices have no volume of their own).
export const FADE_MS = 8_000;

export function createSleepTimer({ now = Date.now, isActive, onExpire, onFade = () => {}, onChange = () => {} }) {
  let mode = "off";
  let remaining = 0;
  let last = 0;
  let endWord = 0;
  let interval = null;
  let faded = false;

  function setMode(next) {
    mode = next;
    last = now();
    clearInterval(interval);
    interval = mode === "off" ? null : setInterval(tick, 1_000);
  }

  function restoreVolume() {
    if (faded) onFade(1);
    faded = false;
  }

  function change(next) {
    setMode(next);
    restoreVolume();
    onChange();
  }

  function expire() {
    setMode("off");
    onExpire();
    // Only once the sound has stopped.
    restoreVolume();
    onChange();
  }

  // Runs every second, and on each `timeupdate`: iOS slows intervals down on
  // the lock screen, but keeps sending those while audio plays.
  function tick() {
    if (mode !== "time") return;
    const time = now();
    const elapsed = Math.max(0, time - last);
    last = time;
    if (!isActive()) return;
    remaining -= elapsed;
    if (remaining <= 0) {
      expire();
      return;
    }
    if (remaining < FADE_MS) {
      faded = true;
      onFade(remaining / FADE_MS);
    }
    onChange();
  }

  return {
    tick,
    get mode() { return mode; },
    get remainingMs() { return mode === "time" ? Math.max(0, remaining) : 0; },
    start(minutes) {
      remaining = minutes * 60_000;
      change("time");
    },
    extend(minutes) {
      if (mode !== "time") return;
      tick();
      if (mode !== "time") return;
      remaining += minutes * 60_000;
      change("time");
    },
    stopAtWord(word) {
      endWord = word;
      change("chapter");
    },
    // Playback reached this word. Returns true when the timer stopped it.
    reached(word) {
      tick();
      if (mode !== "chapter" || word < endWord - 0.05) return false;
      expire();
      return true;
    },
    clear() {
      if (mode !== "off") change("off");
    },
  };
}

export function sleepLabel(timer) {
  if (timer.mode === "chapter") return "Chapter";
  if (timer.mode !== "time") return "";
  const seconds = Math.ceil(timer.remainingMs / 1000);
  return seconds > 60 ? `${Math.ceil(seconds / 60)} min` : `${seconds} s`;
}
