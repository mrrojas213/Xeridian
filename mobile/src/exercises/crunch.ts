import { Landmark } from "../types/pose";
import { angle } from "../utils/pose";

export type CrunchState = "down" | "ascending" | "top" | "descending";

const LEFT_SHOULDER = 11;
const LEFT_HIP = 23;
const LEFT_KNEE = 25;
const RIGHT_SHOULDER = 12;
const RIGHT_HIP = 24;
const RIGHT_KNEE = 26;

const DOWN_ANGLE = 150; // lying flat (hip angle > 150°)
const TOP_ANGLE = 120; // crunched up (hip angle < 120°)

/** Average hip angle (both sides) in degrees, or null if the body is not in the data. */
export function hipAngleOf(landmarks: Landmark[]): number | null {
  if (landmarks.length <= RIGHT_KNEE) return null;
  const left = angle(landmarks[LEFT_SHOULDER], landmarks[LEFT_HIP], landmarks[LEFT_KNEE]);
  const right = angle(landmarks[RIGHT_SHOULDER], landmarks[RIGHT_HIP], landmarks[RIGHT_KNEE]);
  return (left + right) / 2;
}

export function updateCrunch(
  landmarks: Landmark[],
  previousState: CrunchState,
  repetitions: number
) {
  if (landmarks.length <= RIGHT_KNEE) {
    return { state: previousState, repetitions };
  }

  const left = angle(landmarks[LEFT_SHOULDER], landmarks[LEFT_HIP], landmarks[LEFT_KNEE]);
  const right = angle(landmarks[RIGHT_SHOULDER], landmarks[RIGHT_HIP], landmarks[RIGHT_KNEE]);
  const hipAngle = (left + right) / 2;

  let state: CrunchState;
  if (hipAngle > DOWN_ANGLE) state = "down";
  else if (hipAngle < TOP_ANGLE) state = "top";
  else if (previousState === "top" || previousState === "descending") state = "descending";
  else state = "ascending";

  const next = previousState === "descending" && state === "down" ? repetitions + 1 : repetitions;
  return { state, repetitions: next, primaryAngle: hipAngle };
}
