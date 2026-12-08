import { BadRequestError } from "../errors/AppError.js";
import { isKnownSubStream, isSeniorClass, streamOfSubStream } from "../constants/streams.js";

export interface StreamPair {
  stream?: string | null;
  subStream?: string | null;
}

// Validates a stream/subStream write against the student's class and returns the columns
// to persist. `current` is the stored pair (merged under the patch); `className` is the
// class the student will have after the write.
//  - both or neither must be sent in a patch, and a listed subStream must belong to stream
//    (400); a custom subStream (not in the list) is accepted as-is
//  - Class 9/10 (or unrecognised): sending a stream is a 400; an existing pair is cleared
//    when the class moves out of 11/12
//  - Class 11/12: nothing sent -> keep the current pair (may be null for legacy rows)
export function resolveStreamWrite(
  className: string,
  patch: StreamPair,
  current: StreamPair = {}
): { stream?: string | null; subStream?: string | null } {
  const sent = patch.stream != null || patch.subStream != null;
  if (!isSeniorClass(className)) {
    if (sent) throw new BadRequestError("stream and subStream apply to Class 11 and 12 students only");
    return current.stream || current.subStream ? { stream: null, subStream: null } : {};
  }
  if (!sent) return {};
  if (!patch.stream || !patch.subStream) {
    throw new BadRequestError("stream and subStream must be provided together");
  }
  // A listed sub-stream must belong to the stream; a custom (free-text) one is accepted
  // under whichever stream the student picked.
  if (isKnownSubStream(patch.subStream) && streamOfSubStream(patch.subStream) !== patch.stream) {
    throw new BadRequestError(`subStream "${patch.subStream}" does not belong to stream "${patch.stream}"`);
  }
  return { stream: patch.stream, subStream: patch.subStream };
}
