// The catalog of ambient signals a tracker can be fed from, read by the
// config picker and by server validation.

import type { TrackerRefKind, TrackerSystem } from "./trackers.js";

/** A catalog entry describing an offered ambient signal (shared by the config
 *  picker + server validation). `scope:"server"` signals need social data absent
 *  on a single-user device; `captured` signals are fed by the capture table. */
export interface TrackerSignalDef {
  system: TrackerSystem;
  metric: string;
  label: string;
  unit: string;
  needsRef: boolean;
  refKind?: TrackerRefKind;
  scope: "both" | "server";
  captured?: boolean;
  /** Filter keys the "any of…" option offers (e.g. `["kind","genre"]`). */
  filterFacets?: string[];
}

/** The offered ambient signals. New rows here surface in the picker automatically. */
export const TRACKER_SIGNALS: TrackerSignalDef[] = [
  {
    system: "plan",
    metric: "personalMin",
    label: "You-time",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "movementMin",
    label: "Movement",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "focusMin",
    label: "Focus",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "projectMin",
    label: "Project time",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "connectionMin",
    label: "Connection",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "leisureMin",
    label: "Leisure",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "adherence",
    label: "Plan adherence",
    unit: "pts",
    needsRef: false,
    scope: "both",
  },
  {
    system: "messages",
    metric: "sent",
    label: "Messages sent",
    unit: "messages",
    needsRef: false,
    refKind: "conversation",
    scope: "server",
  },
  {
    system: "messages",
    metric: "conversations",
    label: "People talked to",
    unit: "people",
    needsRef: false,
    refKind: "conversation",
    scope: "server",
  },
  {
    system: "reactions",
    metric: "given",
    label: "Reactions given",
    unit: "reactions",
    needsRef: false,
    scope: "server",
  },
  {
    system: "stories",
    metric: "posted",
    label: "Stories posted",
    unit: "stories",
    needsRef: false,
    scope: "server",
  },
  {
    system: "reader",
    metric: "read",
    label: "Articles read",
    unit: "articles",
    needsRef: false,
    scope: "both",
  },
  {
    system: "library",
    metric: "uploaded",
    label: "Uploads",
    unit: "items",
    needsRef: false,
    refKind: "libraryKind",
    scope: "both",
    filterFacets: ["kind"],
  },
  {
    system: "pursuit",
    metric: "progress",
    label: "Pursuit progress",
    unit: "units",
    needsRef: true,
    refKind: "pursuit",
    scope: "both",
  },
  {
    system: "pursuit",
    metric: "sessions",
    label: "Pursuit sessions",
    unit: "sessions",
    needsRef: true,
    refKind: "pursuit",
    scope: "both",
  },
  {
    system: "project",
    metric: "minutes",
    label: "Project time",
    unit: "min",
    needsRef: true,
    refKind: "project",
    scope: "both",
  },
  {
    system: "media",
    metric: "episodes",
    label: "Episodes watched",
    unit: "episodes",
    needsRef: false,
    refKind: "media",
    scope: "both",
    captured: true,
    filterFacets: ["kind"],
  },
  {
    system: "rhythm",
    metric: "done",
    label: "Rhythm done",
    unit: "times",
    needsRef: true,
    refKind: "rhythm",
    scope: "both",
    captured: true,
  },
  {
    system: "commitment",
    metric: "attended",
    label: "Attended",
    unit: "times",
    needsRef: true,
    refKind: "commitment",
    scope: "both",
    captured: true,
  },
  {
    system: "amenity",
    metric: "used",
    label: "Used",
    unit: "times",
    needsRef: true,
    refKind: "amenity",
    scope: "both",
    captured: true,
  },
];

/** Look up a signal's catalog definition. */
export function trackerSignalDef(
  system: TrackerSystem,
  metric: string,
): TrackerSignalDef | undefined {
  return TRACKER_SIGNALS.find(
    (s) => s.system === system && s.metric === metric,
  );
}
