// The hosted collaboration layer over Projects: members, skills, allocation,
// handoffs and invites.

import { z } from "zod";
import { Weekday } from "./core.js";
import { PublicUser } from "./social.js";

// ── Group projects (hosted-only layer over Projects) ─────────────────────────

export const ProjectRole = z.enum(["owner", "member"]);
export type ProjectRole = z.infer<typeof ProjectRole>;

/** A skill a member brings, with self-rated proficiency (1 = learning,
 *  5 = specialized). Proficiency scales assigned effort — the
 *  "user comfort/specialization" input to task division. */
export const ProjectSkill = z.object({
  skill: z.string().min(1).max(40),
  level: z.number().int().min(1).max(5).default(3),
});
export type ProjectSkill = z.infer<typeof ProjectSkill>;

export const ProjectMember = z.object({
  user: PublicUser,
  role: ProjectRole,
  /** Minutes per cycle this member gives the project. */
  dailyCapacityMin: z.number().int().min(15).max(480).default(60),
  workingDays: z.array(Weekday).optional(),
  /** Dates this member is away — allocation schedules around them. */
  timeOff: z.array(z.iso.date()).default([]),
  skills: z.array(ProjectSkill).default([]),
  /** Invite lifecycle: 'invited' = pending (no project access until they
   *  accept — declining is always available); absent/'member' = accepted. */
  status: z.enum(["invited", "member"]).default("member"),
});
export type ProjectMember = z.infer<typeof ProjectMember>;

/** Add existing friends as members (roster mirrors circles). */
export const AddProjectMembersRequest = z.object({
  userIds: z.array(z.string()).min(1).max(20),
});
export type AddProjectMembersRequest = z.infer<typeof AddProjectMembersRequest>;

export const UpdateProjectMemberRequest = z
  .object({
    dailyCapacityMin: z.number().int().min(15).max(480),
    workingDays: z.array(Weekday).nullable(),
    timeOff: z.array(z.iso.date()),
    skills: z.array(ProjectSkill).max(20),
  })
  .partial();
export type UpdateProjectMemberRequest = z.infer<
  typeof UpdateProjectMemberRequest
>;

/** Assign/unassign a step. The user's manual assignment always wins over the
 *  computed division; the schedule recomputes around it. */
export const AssignProjectStepRequest = z.object({
  assignee: z.string().nullable(),
});
export type AssignProjectStepRequest = z.infer<typeof AssignProjectStepRequest>;

/** Deterministic task-division proposal (skill-matched list scheduling,
 *  min-completion-time; MSPSP heuristics — docs/PROJECTS.md). Zero AI — the
 *  engine owns the math; AI may only annotate. */
export const ProjectAllocation = z.object({
  /** stepId → userId proposal (unassigned steps only; explicit picks kept). */
  assignments: z.record(z.string(), z.string()).default({}),
  /** Member-parallel planned windows per step (group projects): when two
   *  independent steps sit with different people they overlap in time —
   *  the timeline view prefers these over the single-resource fill. */
  windows: z
    .record(
      z.string(),
      z.object({
        plannedStart: z.iso.date(),
        plannedFinish: z.iso.date(),
        sessions: z
          .array(
            z.object({
              date: z.iso.date(),
              minutes: z.number().int().min(1),
            }),
          )
          .default([]),
      }),
    )
    .optional(),
  perMember: z
    .array(
      z.object({
        userId: z.string(),
        assignedMin: z.number().default(0),
        projectedFinish: z.iso.date().optional(),
      }),
    )
    .default([]),
  projectedFinish: z.iso.date().optional(),
  notes: z.array(z.string()).default([]),
});
export type ProjectAllocation = z.infer<typeof ProjectAllocation>;

/** A step handed to me that I haven't accepted — my consent to give. */
export const ProjectHandoff = z.object({
  projectId: z.string(),
  projectTitle: z.string(),
  stepId: z.string(),
  stepTitle: z.string(),
});
export type ProjectHandoff = z.infer<typeof ProjectHandoff>;

/** A pending project invite, from the invitee's side — enough to decide. */
export const ProjectInvite = z.object({
  projectId: z.string(),
  title: z.string(),
  owner: PublicUser,
  invitedAt: z.iso.datetime(),
});
export type ProjectInvite = z.infer<typeof ProjectInvite>;

/** A project's group view (hosted): its members and the computed division. */
export const ProjectMembersDetail = z.object({
  members: z.array(ProjectMember).default([]),
  allocation: ProjectAllocation.optional(),
});
export type ProjectMembersDetail = z.infer<typeof ProjectMembersDetail>;
