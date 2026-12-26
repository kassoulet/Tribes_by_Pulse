// The clock the pictures follow.
//
// Firefox moves AudioContext.currentTime in steps of 512 or 1024 samples (10.7 or 21.3 ms at 48 kHz), and a refresh is 16.7 ms at 60 Hz:
// read at every refresh, the audio clock shows some pictures twice and skips others.  This clock goes by the time of the
// refreshes instead and is pulled gently towards the audio clock, so it stays with the music and cannot drift.
const PULL = 3;       // a third of a second to close most of a distance
const FAR = 0.1;      // seconds: more than this is not a step but a clock that was late, stopped or moved

export class SmoothClock {
  constructor() { this.restart(); }

  /** After a jump, a pause or a change of clock: the next reading is taken as it is. */
  restart() { this.time = null; }

  /** The picture's time at a refresh: `audio` is the audio clock then, `now` the refresh's own time, both in seconds. */
  at(audio, now) {
    const passed = this.time === null ? 0 : Math.max(0, now - this.now);
    this.now = now;
    if (this.time === null) return this.time = audio;
    const next = this.time + passed, off = audio - next;
    if (off > FAR) this.time = audio;                                       // behind: catch up at once
    else if (off > -FAR) this.time = next + off * Math.min(1, PULL * passed);
    // else too far ahead: wait for the audio clock, never run backwards
    return this.time;
  }
}
