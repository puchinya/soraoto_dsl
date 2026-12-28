// Samples of a decoded audio file as they lie in the body of an `AudioFile`.

/** Frames that lie together: all of one channel, and then of the next. The last piece may be shorter. */
export const PIECE = 65536;

/** Puts samples that come in any portions into pieces. */
export class Pieces {
  frames = 0;
  #channels: number; #piece: Float32Array<ArrayBuffer>; #at = 0; #done: Blob[] = [];
  constructor(channels: number) { this.#channels = channels; this.#piece = new Float32Array(PIECE * channels); }
  /** `block` has the samples of each channel. */
  add(block: Float32Array[]) {
    for (let from = 0; from < block[0].length;) {
      const count = Math.min(PIECE - this.#at, block[0].length - from);
      block.forEach((c, i) => this.#piece.set(c.subarray(from, from + count), i * PIECE + this.#at));
      [from, this.#at] = [from + count, this.#at + count];
      if (this.#at === PIECE) this.#close();
    }
  }
  #close() {
    const n = this.#at;
    // A Blob takes a copy, so the piece is used again.
    if (n) this.#done.push(new Blob(Array.from({ length: this.#channels }, (_, i) => this.#piece.subarray(i * PIECE, i * PIECE + n))));
    [this.frames, this.#at] = [this.frames + n, 0];
  }
  end() { this.#close(); return new Blob(this.#done); }
}
