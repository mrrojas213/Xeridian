import { useCallback, useRef, useState } from "react";
import { extractLandmarks, extractWorldLandmarks, parseLandmarkEvent } from "../utils/pose";
import { angle } from "../utils/pose";
import { Landmark, TrackingStatus } from "../types/pose";
import { PushupState, elbowAngleOf, updatePushup } from "../exercises/pushup";
import { SquatState, updateSquat } from "../exercises/squat";
import { LungeState, updateLunge } from "../exercises/lunge";
import { CrunchCounter, hipAngleOf } from "../exercises/crunch";

export type ExerciseMode = "Push-ups" | "Squats" | "Lunges" | "Crunches" | "auto";

// ── Landmark indices for the knee-angle helper ──────────────────────────────
const LEFT_HIP = 23;
const LEFT_KNEE = 25;
const LEFT_ANKLE = 27;
const RIGHT_HIP = 24;
const RIGHT_KNEE = 26;
const RIGHT_ANKLE = 28;

/** Average knee angle (both legs) in degrees, or null if the legs are not in the data. */
function kneeAngleOf(landmarks: Landmark[]): number | null {
  if (landmarks.length <= RIGHT_ANKLE) return null;
  const left = angle(landmarks[LEFT_HIP], landmarks[LEFT_KNEE], landmarks[LEFT_ANKLE]);
  const right = angle(landmarks[RIGHT_HIP], landmarks[RIGHT_KNEE], landmarks[RIGHT_ANKLE]);
  return (left + right) / 2;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function angleLabelFor(mode: ExerciseMode): string {
  switch (mode) {
    case "Push-ups":
      return "ELBOW ANGLE";
    case "Squats":
    case "Lunges":
      return "KNEE ANGLE";
    case "Crunches":
      return "HIP ANGLE";
    case "auto":
      return "ANGLE";
  }
}

function debugAngleFn(mode: ExerciseMode): (landmarks: Landmark[]) => number | null {
  switch (mode) {
    case "Push-ups":
      return elbowAngleOf;
    case "Squats":
    case "Lunges":
      return kneeAngleOf;
    case "Crunches":
      return hipAngleOf;
    case "auto":
      return () => null;
  }
}

/** Returns true when the exercise is in its resting position (low-angle resets here). */
function isRestState(mode: ExerciseMode, exerciseState: string): boolean {
  switch (mode) {
    case "Push-ups":
      return exerciseState === "up";
    case "Squats":
    case "Lunges":
      return exerciseState === "standing";
    case "Crunches":
      return exerciseState === "down";
    case "auto":
      return false;
  }
}

function initialStateFor(mode: ExerciseMode): string {
  switch (mode) {
    case "Push-ups":
      return "up";
    case "Crunches":
      return "down";
    case "auto":
      return "waiting";
    default:
      return "standing";
  }
}

// ── Hook ────────────────────────────────────────────────────────────────────

/**
 * Generic exercise counter. Works for any supported exercise or in auto-detect
 * mode where the exercise is determined by the first completed rep.
 */
export function useExerciseCounter(exerciseMode: ExerciseMode) {
  const [landmarks, setLandmarks] = useState<Landmark[]>([]);
  const [status, setStatus] = useState<TrackingStatus>("searching");
  const [reps, setReps] = useState(0);
  const [state, setState] = useState<string>(initialStateFor(exerciseMode));
  const [primaryAngle, setPrimaryAngle] = useState<number | null>(null);
  const [angleLabel, setAngleLabel] = useState(angleLabelFor(exerciseMode));
  const [detectedExercise, setDetectedExercise] = useState<ExerciseMode>(exerciseMode);

  // Debug values
  const [flatAngle, setFlatAngle] = useState<number | null>(null);
  const [worldAngle, setWorldAngle] = useState<number | null>(null);
  const [lowAngle, setLowAngle] = useState<number | null>(null);
  const [restAngle, setRestAngle] = useState<number | null>(null); // crunches: learned resting hip angle
  const lowRef = useRef<number | null>(null);
  const [eventInfo, setEventInfo] = useState("no events yet");
  const eventCount = useRef(0);

  // Per-exercise state machine refs
  const pushupStateRef = useRef<PushupState>("up");
  const pushupRepsRef = useRef(0);
  const squatStateRef = useRef<SquatState>("standing");
  const squatRepsRef = useRef(0);
  const lungeStateRef = useRef<LungeState>("standing");
  const lungeRepsRef = useRef(0);
  // Crunches use an adaptive counter: it learns your resting hip angle, so no fixed thresholds.
  const crunchCounterRef = useRef(new CrunchCounter());

  // Which mode is currently active (may switch from "auto" once locked)
  const activeRef = useRef<ExerciseMode>(exerciseMode);
  const lockedRef = useRef(exerciseMode !== "auto");

  // ── onLandmark callback ─────────────────────────────────────────────────
  const onLandmark = useCallback((rawData: unknown) => {
    /** Run one detector and return a normalised result. */
    function runDetector(
      mode: ExerciseMode,
      lm: Landmark[]
    ): { state: string; repetitions: number; primaryAngle?: number } {
      switch (mode) {
        case "Push-ups": {
          const r = updatePushup(lm, pushupStateRef.current, pushupRepsRef.current);
          pushupStateRef.current = r.state;
          pushupRepsRef.current = r.repetitions;
          return { state: r.state, repetitions: r.repetitions, primaryAngle: r.primaryAngle };
        }
        case "Squats": {
          const r = updateSquat(lm, squatStateRef.current, squatRepsRef.current);
          squatStateRef.current = r.state;
          squatRepsRef.current = r.repetitions;
          return { state: r.state, repetitions: r.repetitions, primaryAngle: r.kneeAngle };
        }
        case "Lunges": {
          const r = updateLunge(lm, lungeStateRef.current, lungeRepsRef.current);
          lungeStateRef.current = r.state;
          lungeRepsRef.current = r.repetitions;
          return { state: r.state, repetitions: r.repetitions, primaryAngle: r.primaryAngle };
        }
        case "Crunches": {
          const counter = crunchCounterRef.current;
          const hip = hipAngleOf(lm);
          if (hip === null) return { state: counter.state, repetitions: counter.reps };
          counter.update(hip);
          return { state: counter.state, repetitions: counter.reps, primaryAngle: hip };
        }
        default:
          return { state: "waiting", repetitions: 0 };
      }
    }

    // ── Parse incoming landmark event ───────────────────────────────────
    const data = parseLandmarkEvent(rawData);
    const flat = extractLandmarks(data);

    eventCount.current += 1;
    setEventInfo(
      `events ${eventCount.current} | sent ${typeof rawData} | points ${flat.length} | 3D points ${extractWorldLandmarks(data).length}`
    );

    if (flat.length === 0) {
      setStatus("searching");
      return;
    }

    setLandmarks(flat);
    setStatus("tracking");

    // Count with 3-D world landmarks when available (angle is not distorted
    // by how the phone is angled). Otherwise fall back to the flat positions.
    const world = extractWorldLandmarks(data);
    const forCounting = world.length >= 33 ? world : flat;

    let resultState: string;
    let resultReps: number;
    let resultAngle: number | undefined;
    let currentMode: ExerciseMode;

    if (!lockedRef.current) {
      // ── Auto-detect: run all four detectors ─────────────────────────
      const pushupResult = runDetector("Push-ups", forCounting);
      const squatResult = runDetector("Squats", forCounting);
      const lungeResult = runDetector("Lunges", forCounting);
      const crunchResult = runDetector("Crunches", forCounting);

      // Lock to whichever exercise scores the first rep.
      if (pushupResult.repetitions > 0) {
        lockedRef.current = true;
        activeRef.current = "Push-ups";
        setDetectedExercise("Push-ups");
        setAngleLabel(angleLabelFor("Push-ups"));
      } else if (squatResult.repetitions > 0) {
        lockedRef.current = true;
        activeRef.current = "Squats";
        setDetectedExercise("Squats");
        setAngleLabel(angleLabelFor("Squats"));
      } else if (lungeResult.repetitions > 0) {
        lockedRef.current = true;
        activeRef.current = "Lunges";
        setDetectedExercise("Lunges");
        setAngleLabel(angleLabelFor("Lunges"));
      } else if (crunchResult.repetitions > 0) {
        lockedRef.current = true;
        activeRef.current = "Crunches";
        setDetectedExercise("Crunches");
        setAngleLabel(angleLabelFor("Crunches"));
      }

      currentMode = activeRef.current;

      // Surface the result for whichever exercise is now active.
      switch (currentMode) {
        case "Push-ups":
          resultState = pushupResult.state;
          resultReps = pushupResult.repetitions;
          resultAngle = pushupResult.primaryAngle;
          break;
        case "Squats":
          resultState = squatResult.state;
          resultReps = squatResult.repetitions;
          resultAngle = squatResult.primaryAngle;
          break;
        case "Lunges":
          resultState = lungeResult.state;
          resultReps = lungeResult.repetitions;
          resultAngle = lungeResult.primaryAngle;
          break;
        case "Crunches":
          resultState = crunchResult.state;
          resultReps = crunchResult.repetitions;
          resultAngle = crunchResult.primaryAngle;
          break;
        default:
          // Still scanning – nothing detected yet.
          resultState = "waiting";
          resultReps = 0;
          resultAngle = undefined;
          break;
      }
    } else {
      // ── Specific mode (or already locked) ───────────────────────────
      currentMode = activeRef.current;
      const result = runDetector(currentMode, forCounting);
      resultState = result.state;
      resultReps = result.repetitions;
      resultAngle = result.primaryAngle;
    }

    // ── Update exposed state ────────────────────────────────────────────
    setState(resultState);
    setReps(resultReps);

    if (typeof resultAngle === "number") {
      setPrimaryAngle(resultAngle);

      if (isRestState(currentMode, resultState) || lowRef.current === null) {
        lowRef.current = resultAngle;
      } else {
        lowRef.current = Math.min(lowRef.current, resultAngle);
      }
      setLowAngle(lowRef.current);
    }

    if (currentMode === "Crunches") setRestAngle(crunchCounterRef.current.rest);

    // Debug: flat / world angles using the active exercise's angle function.
    const angleFn = debugAngleFn(currentMode);
    setFlatAngle(angleFn(flat));
    setWorldAngle(world.length >= 33 ? angleFn(world) : null);
  }, []);

  // ── Reset ───────────────────────────────────────────────────────────────
  const reset = useCallback(() => {
    pushupStateRef.current = "up";
    pushupRepsRef.current = 0;
    squatStateRef.current = "standing";
    squatRepsRef.current = 0;
    lungeStateRef.current = "standing";
    lungeRepsRef.current = 0;
    crunchCounterRef.current.reset();

    activeRef.current = exerciseMode;
    lockedRef.current = exerciseMode !== "auto";

    setState(initialStateFor(exerciseMode));
    setReps(0);
    setPrimaryAngle(null);
    setAngleLabel(angleLabelFor(exerciseMode));
    setDetectedExercise(exerciseMode);
    setLowAngle(null);
    setRestAngle(null);
    lowRef.current = null;
  }, [exerciseMode]);

  return {
    reps,
    state,
    primaryAngle,
    angleLabel,
    status,
    landmarks,
    onLandmark,
    reset,
    detectedExercise,
    flatAngle,
    worldAngle,
    lowAngle,
    restAngle,
    eventInfo,
  };
}
