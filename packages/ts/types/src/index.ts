import { z } from "zod";

/**
 * Shared Zod schemas for Pendi.
 *
 * These are the single source of truth for data shapes that cross the wire
 * between the API, web, and native clients. Derive TypeScript types from the
 * schemas with `z.infer` rather than declaring them separately.
 */

/** How a client is connected to its planning backend. See docs/ARCHITECTURE.md. */
export const ConnectivityMode = z.enum([
  "hosted", // company-hosted API
  "self-hosted", // user/friend-group-hosted API
  "byok", // standalone, bring-your-own model key
  "on-device", // standalone, local inference
]);
export type ConnectivityMode = z.infer<typeof ConnectivityMode>;

/** A single planned block within a day. */
export const PlanBlock = z.object({
  id: z.string(),
  title: z.string().min(1),
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  energy: z.enum(["low", "medium", "high"]).default("medium"),
  notes: z.string().optional(),
});
export type PlanBlock = z.infer<typeof PlanBlock>;

/** A day's plan, tuned to the user. */
export const DayPlan = z.object({
  id: z.string(),
  userId: z.string(),
  date: z.iso.date(),
  blocks: z.array(PlanBlock).default([]),
});
export type DayPlan = z.infer<typeof DayPlan>;
