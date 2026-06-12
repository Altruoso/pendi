/**
 * Native health-data bridge — a structural mirror of the tauri-plugin-health
 * guest API (`tauri-plugin-health-api`), declared here so app-core stays
 * web-safe (zero plugin imports). The native shell provides an implementation
 * on mobile via `initRuntime({ health })`; web/desktop leave it undefined and
 * every health surface stays hidden.
 *
 * All timestamps are epoch milliseconds; buckets are device-local.
 */

export type HealthMetric =
	| 'steps'
	| 'distance'
	| 'activeCalories'
	| 'totalCalories'
	| 'heartRate'
	| 'restingHeartRate'
	| 'heartRateVariability'
	| 'workouts'
	| 'sleep';

export type AggregatableHealthMetric = Exclude<HealthMetric, 'workouts' | 'sleep'>;

export interface HealthAvailability {
	available: boolean;
	platform: 'ios' | 'android' | 'unsupported';
	/** Android: 'providerUpdateRequired' | 'providerUnavailable'; iOS: 'healthDataUnavailable'. */
	reason?: string;
}

export interface HealthPermissions {
	granted: HealthMetric[];
	/** 'exact' on Android; 'unknown' on iOS (HealthKit hides read denials). */
	state: 'exact' | 'unknown';
}

export interface HealthBucket {
	start: number;
	end: number;
	value: number;
	unit: 'count' | 'm' | 'kcal' | 'bpm' | 'ms';
	min?: number;
	max?: number;
}

export interface HealthSleepStage {
	stage: string;
	start: number;
	end: number;
}

export interface HealthSleepSession {
	start: number;
	end: number;
	source?: string;
	stages: HealthSleepStage[];
}

export interface HealthWorkout {
	start: number;
	end: number;
	activityType: string;
	rawActivityType: number;
	durationSec: number;
	calories?: number;
	distanceMeters?: number;
	source?: string;
}

export interface HealthBridge {
	isAvailable(): Promise<HealthAvailability>;
	requestPermissions(options: { read: HealthMetric[] }): Promise<HealthPermissions>;
	checkPermissions(): Promise<HealthPermissions>;
	queryAggregated(options: {
		metric: AggregatableHealthMetric;
		start: number;
		end: number;
		bucket: 'day' | 'hour';
	}): Promise<{ buckets: HealthBucket[] }>;
	querySleep(options: { start: number; end: number }): Promise<{ sessions: HealthSleepSession[] }>;
	queryWorkouts(options: { start: number; end: number }): Promise<{ workouts: HealthWorkout[] }>;
	openSettings(): Promise<void>;
}
