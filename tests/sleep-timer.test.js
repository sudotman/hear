import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSleepTimer, sleepLabel } from "../sleep-timer.js";

describe("sleep timer", () => {
  let playing;
  let expired;
  let volumes;
  let timer;

  beforeEach(() => {
    vi.useFakeTimers();
    playing = true;
    expired = 0;
    volumes = [];
    timer = createSleepTimer({
      isActive: () => playing,
      onExpire: () => { expired += 1; volumes.push("stopped"); },
      onFade: (volume) => volumes.push(volume),
    });
  });
  afterEach(() => vi.useRealTimers());

  it("stops after the chosen listening time, fading out first", () => {
    timer.start(5);
    vi.advanceTimersByTime(4 * 60_000);
    expect(expired).toBe(0);
    expect(sleepLabel(timer)).toBe("60 s");
    vi.advanceTimersByTime(60_000);
    expect(expired).toBe(1);
    expect(timer.mode).toBe("off");
    // Quieter and quieter, then stopped, and only then back to full volume.
    const stop = volumes.indexOf("stopped");
    const fade = volumes.slice(0, stop);
    expect(fade.length).toBeGreaterThan(3);
    expect(fade).toEqual([...fade].sort((left, right) => right - left));
    expect(volumes.slice(stop)).toEqual(["stopped", 1]);
  });

  it("does not count time spent paused", () => {
    timer.start(5);
    vi.advanceTimersByTime(60_000);
    playing = false;
    vi.advanceTimersByTime(60 * 60_000);
    expect(expired).toBe(0);
    expect(sleepLabel(timer)).toBe("4 min");
    playing = true;
    vi.advanceTimersByTime(4 * 60_000);
    expect(expired).toBe(1);
  });

  it("can be extended, and undoes a fade that had begun", () => {
    timer.start(5);
    vi.advanceTimersByTime(5 * 60_000 - 3_000);
    expect(volumes.at(-1)).toBeLessThan(1);
    timer.extend(5);
    expect(volumes.at(-1)).toBe(1);
    vi.advanceTimersByTime(5 * 60_000);
    expect(expired).toBe(0);
    vi.advanceTimersByTime(3_000);
    expect(expired).toBe(1);
  });

  it("stops when playback reaches the end of the chapter", () => {
    timer.stopAtWord(120);
    expect(timer.reached(60)).toBe(false);
    vi.advanceTimersByTime(3 * 60 * 60_000);
    expect(expired).toBe(0);
    expect(timer.reached(120)).toBe(true);
    expect(expired).toBe(1);
    expect(timer.reached(121)).toBe(false);
  });
});
