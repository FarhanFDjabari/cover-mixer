import type { Part } from './audio/tune'

export const SHORTEST_PART = 0.3

/** Adds a part, joining it with any parts it touches. */
export function addPart(parts: readonly Part[], added: Part): Part[] {
  if (added.end - added.start < SHORTEST_PART) return [...parts]
  const touching = parts.filter((part) => part.start <= added.end && part.end >= added.start)
  const joined = {
    start: Math.min(added.start, ...touching.map((part) => part.start)),
    end: Math.max(added.end, ...touching.map((part) => part.end)),
  }
  return [...parts.filter((part) => !touching.includes(part)), joined].sort((a, b) => a.start - b.start)
}
