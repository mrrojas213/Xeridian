import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Dimensions,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  UIManager,
  Platform
} from "react-native";
import { useExerciseCounter, ExerciseMode } from "../hooks/useExerciseCounter";
import { formatDuration, logWorkoutSession } from "../services/workoutLog";

const { width, height } = Dimensions.get("window");

// Shows both elbow angles under the stats. Handy for testing: a screenshot at the bottom of
// a pushup shows what the app sees. Set to false to hide it.
const SHOW_DEBUG = true;
const fmt = (a: number | null) => (a === null ? "--" : `${Math.round(a)}°`);

// Load the camera library only if its native code exists. In Expo Go it does not, and
// importing it normally would crash the whole app (including the login screen).
let RNMediapipe: any = null;
let switchCamera: (() => void) | null = null;
try {
  const mediapipe = require("@thinksys/react-native-mediapipe");
  RNMediapipe = mediapipe.RNMediapipe;
  switchCamera = mediapipe.switchCamera;
} catch {
  // Native module missing (Expo Go): the screen shows a short explanation instead.
}

const isAndroid = Platform.OS === "android";
const ComponentName = isAndroid ? "TsMediapipeViewManager" : "TsMediapipeView";
const isLinked = RNMediapipe != null && UIManager.getViewManagerConfig(ComponentName) != null;

type TrackerScreenProps = {
  /** Called after the session has been logged, to leave the tracker. */
  onEndWorkout?: () => void;
  /** Which exercise this session is for. Shown in the summary. */
  exerciseName?: string;
  /** When true the tracker runs all detectors and locks to the first exercise that scores a rep. */
  autoDetect?: boolean;
  /** Older prop name, still honoured so existing callers keep working. */
  onBack?: () => void;
};

export default function TrackerScreen({
  onEndWorkout,
  exerciseName = "Push-ups",
  autoDetect = false,
  onBack
}: TrackerScreenProps) {
  const mode: ExerciseMode = autoDetect ? "auto" : (exerciseName as ExerciseMode);
  const {
    reps, state, primaryAngle, angleLabel, status, landmarks, onLandmark, reset,
    detectedExercise, flatAngle, worldAngle, lowAngle, restAngle, eventInfo
  } = useExerciseCounter(mode);

  const displayName = autoDetect
    ? (detectedExercise === "auto" ? "Detecting exercise..." : detectedExercise)
    : exerciseName;

  const isCrunch = (autoDetect ? detectedExercise : exerciseName) === "Crunches";

  const leave = onEndWorkout ?? onBack;

  // Session clock: starts when the screen mounts, ticks once a second for the HUD.
  const startedAtRef = useRef<number>(Date.now());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const id = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const finishSession = useCallback(async () => {
    if (saving) return;
    setSaving(true);

    const endedAt = Date.now();
    const durationSeconds = Math.max(0, Math.floor((endedAt - startedAtRef.current) / 1000));

    try {
      const logName = autoDetect && detectedExercise !== "auto" ? detectedExercise : exerciseName;
      await logWorkoutSession({
        exercise: logName,
        repetitions: reps,
        durationSeconds,
        startedAt: new Date(startedAtRef.current).toISOString(),
        endedAt: new Date(endedAt).toISOString()
      });
    } catch (error) {
      console.warn("Failed to log workout session", error);
    }

    reset();
    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
    setSaving(false);
    leave?.();
  }, [exerciseName, leave, reps, reset, saving, autoDetect, detectedExercise]);

  const handleEndWorkout = () => {
    const durationSeconds = Math.floor((Date.now() - startedAtRef.current) / 1000);
    Alert.alert(
      "End workout?",
      `${displayName}\n${reps} rep${reps === 1 ? "" : "s"} in ${formatDuration(durationSeconds)}`,
      [
        { text: "Keep going", style: "cancel" },
        { text: "End & save", style: "destructive", onPress: finishSession }
      ]
    );
  };

  const handleSwitchCamera = () => {
    try {
      if (typeof switchCamera === "function") {
        switchCamera();
      } else {
        Alert.alert("Camera", "Switch camera is not available in this environment.");
      }
    } catch (error) {
      console.warn("Failed to switch camera", error);
      Alert.alert("Camera", "Unable to switch camera.");
    }
  };

  if (!isLinked) {
    return (
      <View style={[styles.container, styles.fallbackContainer]}>
        <Text style={styles.fallbackTitle}>Native Module Not Linked</Text>
        <Text style={styles.fallbackText}>
          @thinksys/react-native-mediapipe requires a native development build and cannot run in Expo Go.
        </Text>
        <Text style={styles.fallbackInstruction}>
          Please build a development client:{"\n"}
          • npx expo run:android{"\n"}
          • npx expo run:ios
        </Text>
        {leave && (
          <TouchableOpacity style={styles.fallbackBtn} onPress={leave}>
            <Text style={styles.fallbackBtnText}>Go Back</Text>
          </TouchableOpacity>
        )}
        <StatusBar style="light" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <RNMediapipe
        width={width}
        height={height}
        onLandmark={onLandmark}
        face={true}
        leftArm={true}
        rightArm={true}
        leftWrist={true}
        rightWrist={true}
        torso={true}
        leftLeg={true}
        rightLeg={true}
        leftAnkle={true}
        rightAnkle={true}
        frameLimit={25}
      />

      <View pointerEvents="none" style={styles.topPanel}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={styles.title}>{displayName}</Text>
          {autoDetect && (
            <View style={styles.autoDetectBadge}>
              <Text style={styles.autoDetectText}>AUTO-DETECT</Text>
            </View>
          )}
        </View>
        <Text style={styles.status}>
          {status === "tracking"
            ? `Tracking ${landmarks.length} body points`
            : "Looking for a person..."}
        </Text>

        <View style={styles.statsRow}>
          <View>
            <Text style={styles.statLabel}>REPS</Text>
            <Text style={styles.statValue}>{reps}</Text>
          </View>

          <View>
            <Text style={styles.statLabel}>{angleLabel}</Text>
            <Text style={styles.statValue}>
              {primaryAngle === null
                ? "--"
                : `${Math.round(primaryAngle)}°`}
            </Text>
          </View>

          <View>
            <Text style={styles.statLabel}>TIME</Text>
            <Text style={styles.statValue}>{formatDuration(elapsedSeconds)}</Text>
          </View>
        </View>
      </View>

      {SHOW_DEBUG && (
        <View pointerEvents="none" style={styles.debugPanel}>
          <Text style={styles.debugText}>
            3D {fmt(worldAngle)}   flat {fmt(flatAngle)}   {isCrunch ? `rest ${fmt(restAngle)}` : `lowest ${fmt(lowAngle)}`}
          </Text>
          <Text style={styles.debugText}>{eventInfo}</Text>
        </View>
      )}

      <View pointerEvents="none" style={styles.stateBadge}>
        <Text style={styles.stateText}>
          {state.toUpperCase()}
        </Text>
      </View>

      <View style={styles.bottomPanel}>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleEndWorkout}
          disabled={saving}
          style={[styles.endButton, saving && styles.endButtonDisabled]}
        >
          <Text style={styles.endText}>
            {saving ? "Saving..." : "End Workout"}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleSwitchCamera}
          style={[styles.flipButton, { marginTop: 10 }]}
        >
          <Text style={styles.flipText}>Flip Camera</Text>
        </TouchableOpacity>
      </View>

      <StatusBar style="light" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000"
  },
  fallbackContainer: {
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  fallbackTitle: {
    color: "#fff",
    fontSize: 24,
    fontWeight: "700",
    textAlign: "center",
    marginBottom: 12,
  },
  fallbackText: {
    color: "#ccc",
    fontSize: 16,
    textAlign: "center",
    marginBottom: 16,
  },
  fallbackInstruction: {
    color: "#8effff",
    fontSize: 14,
    textAlign: "center",
    marginBottom: 24,
    lineHeight: 22,
  },
  fallbackBtn: {
    backgroundColor: "#fff",
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 24,
  },
  fallbackBtnText: {
    color: "#000",
    fontSize: 16,
    fontWeight: "700",
  },
  topPanel: {
    position: "absolute",
    top: 48,
    left: 20,
    right: 20,
    padding: 16,
    borderRadius: 16,
    backgroundColor: "rgba(0, 0, 0, 0.68)"
  },
  title: {
    color: "#fff",
    fontSize: 20,
    fontWeight: "700"
  },
  status: {
    color: "#ddd",
    marginTop: 6,
    fontSize: 14
  },
  statsRow: {
    flexDirection: "row",
    gap: 36,
    marginTop: 14
  },
  statLabel: {
    color: "#aaa",
    fontSize: 11,
    fontWeight: "700"
  },
  statValue: {
    color: "#fff",
    fontSize: 24,
    fontWeight: "700",
    marginTop: 2
  },
  debugPanel: {
    position: "absolute",
    top: 200,
    alignSelf: "center",
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: "rgba(0, 0, 0, 0.68)"
  },
  debugText: {
    color: "#8effff",
    fontSize: 12,
    fontWeight: "600"
  },
  stateBadge: {
    position: "absolute",
    top: 235,
    alignSelf: "center",
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: "rgba(0, 0, 0, 0.68)"
  },
  stateText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700"
  },
  bottomPanel: {
    position: "absolute",
    left: 20,
    right: 20,
    bottom: 35,
    alignItems: "center"
  },
  flipButton: {
    minWidth: 160,
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 28,
    backgroundColor: "#fff",
    alignItems: "center"
  },
  flipText: {
    color: "#000",
    fontSize: 16,
    fontWeight: "700"
  },
  endButton: {
    alignSelf: "stretch",
    paddingVertical: 18,
    borderRadius: 28,
    backgroundColor: "#EF4444",
    alignItems: "center"
  },
  endButtonDisabled: {
    opacity: 0.6
  },
  endText: {
    color: "#fff",
    fontSize: 17,
    fontWeight: "800",
    letterSpacing: 0.5
  },
  autoDetectBadge: {
    backgroundColor: "#F59E0B",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  autoDetectText: {
    color: "#09090B",
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.5,
  }
});
