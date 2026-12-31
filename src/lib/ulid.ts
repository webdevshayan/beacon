import { randomBytes } from "node:crypto";

/**
 * ULID generator (Crockford base32, 26 chars) per docs/data-model.md #1.
 * Opaque, lexicographically sortable, generated in-process. Monotonic within
 * the same millisecond so IDs from one process never collide or invert.
 */
const ENCODING = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // 32 chars, no I/L/O/U

let lastTime = 0;
let lastRandom: number[] = [];

function encodeTime(time: number): string {
  let out = "";
  for (let i = 9; i >= 0; i--) {
    const mod = time % 32;
    out = ENCODING[mod] + out;
    time = (time - mod) / 32;
  }
  return out;
}

function randomChars(count: number): number[] {
  const bytes = randomBytes(count);
  const chars: number[] = [];
  for (let i = 0; i < count; i++) {
    chars.push(bytes[i]! % 32);
  }
  return chars;
}

function incrementRandom(chars: number[]): number[] {
  const next = [...chars];
  for (let i = next.length - 1; i >= 0; i--) {
    next[i] = next[i]! + 1;
    if (next[i]! < 32) return next;
    next[i] = 0;
  }
  // 32^16 overflow is astronomically unlikely; reseed.
  return randomChars(next.length);
}

export function ulid(now: number = Date.now()): string {
  const time = now;
  let randomPart: number[];
  if (time === lastTime) {
    randomPart = incrementRandom(lastRandom);
  } else {
    randomPart = randomChars(16);
  }
  lastTime = time;
  lastRandom = randomPart;
  return encodeTime(time) + randomPart.map((c) => ENCODING[c]).join("");
}

/** Strict ULID shape check (used by Zod schemas for opaque ids from clients). */
export function isUlid(value: string): boolean {
  return /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/.test(value);
}
