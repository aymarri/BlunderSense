/** Judges games away from the page, so that the page stays responsive. */
import { Rust } from "./wasm.ts";

let rust: Rust;

self.onmessage = async ({ data }: MessageEvent) => {
  try {
    if (data.wasm) {
      rust = await Rust.start(data.wasm);
      rust.loadModel(new Uint8Array(data.model));
      rust.loadHabits(new Uint8Array(data.habits));
      self.postMessage({ ready: true });
    } else {
      self.postMessage({ judged: rust.games(data.player, data.pgn) });
    }
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
