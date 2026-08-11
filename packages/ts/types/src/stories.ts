// Ephemeral 24h stories and the per-story audience that may see one.

import { z } from "zod";
import { PresignedUpload } from "./media-library.js";
import { PublicUser } from "./social.js";

// ── Stories (ephemeral 24h photo/video, per-story audience ACL) ──────────────
// A photo or short video visible for 24h to an audience the creator picks PER
// POST: all friends, specific circles, and/or specific friends. Media is
// private S3 (presigned upload + presigned GET), and viewing is authorized by
// resolving that audience against the viewer at read time — never by a flag on
// the story. See docs/MESSAGING.md §"Stories".

/** Allowed story media. Images render as <img>, video/mp4 as <video>. */
export const STORY_IMAGE_MIME = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const STORY_VIDEO_MIME = ["video/mp4"] as const;
export const STORY_MIME = [...STORY_IMAGE_MIME, ...STORY_VIDEO_MIME] as const;
export const STORY_MAX_BYTES = 50 * 1024 * 1024; // 50 MB
export const STORY_MAX_VIDEO_SECONDS = 60;
export const STORY_CAPTION_MAX = 280;
/** Stories are visible for 24h after publishing. */
export const STORY_WINDOW_MS = 24 * 60 * 60 * 1000;

export const StoryMime = z.enum([
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
]);
export type StoryMime = z.infer<typeof StoryMime>;

export const StoryKind = z.enum(["image", "video"]);
export type StoryKind = z.infer<typeof StoryKind>;

/** Per-story audience. At least one selector must be set; `circleIds`/`userIds`
 *  are validated server-side against the creator's real circles/friends. */
export const StoryAudience = z
  .object({
    allFriends: z.boolean().default(false),
    circleIds: z.array(z.string()).default([]),
    userIds: z.array(z.string()).default([]),
  })
  .refine(
    (a) => a.allFriends || a.circleIds.length > 0 || a.userIds.length > 0,
    { message: "Choose who can see this story" },
  );
export type StoryAudience = z.infer<typeof StoryAudience>;

/** Request a presigned upload for a story's media. */
export const CreateStoryPresignRequest = z.object({
  contentType: StoryMime,
  size: z.number().int().positive().max(STORY_MAX_BYTES),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type CreateStoryPresignRequest = z.infer<
  typeof CreateStoryPresignRequest
>;

/** Presign response — the upload target plus the draft story id to finalize. */
export const StoryPresignResponse = PresignedUpload.extend({
  storyId: z.string(),
});
export type StoryPresignResponse = z.infer<typeof StoryPresignResponse>;

/** Publish a story after its media uploaded: metadata + caption + audience. */
export const FinalizeStoryRequest = z.object({
  storyId: z.string(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSeconds: z
    .number()
    .positive()
    .max(STORY_MAX_VIDEO_SECONDS)
    .optional(),
  caption: z.string().trim().max(STORY_CAPTION_MAX).optional(),
  audience: StoryAudience,
});
export type FinalizeStoryRequest = z.infer<typeof FinalizeStoryRequest>;

/** One viewable slide — the server mints `mediaUrl` (presigned GET) post-ACL. */
export const StorySlide = z.object({
  id: z.string(),
  kind: StoryKind,
  mediaUrl: z.url(),
  mimeType: StoryMime,
  width: z.number().optional(),
  height: z.number().optional(),
  durationSeconds: z.number().optional(),
  caption: z.string().optional(),
  publishedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  seen: z.boolean(),
});
export type StorySlide = z.infer<typeof StorySlide>;

/** The feed, grouped by author (slides oldest→newest within a group). */
export const StoryGroup = z.object({
  author: PublicUser,
  slides: z.array(StorySlide),
  hasUnseen: z.boolean(),
  latestAt: z.iso.datetime(),
});
export type StoryGroup = z.infer<typeof StoryGroup>;

export const StoryFeed = z.array(StoryGroup);
export type StoryFeed = z.infer<typeof StoryFeed>;

/** Your own active story slides, each with a viewer count. */
export const MyStorySlide = StorySlide.extend({
  viewerCount: z.number().int().nonnegative(),
});
export type MyStorySlide = z.infer<typeof MyStorySlide>;

export const MyStory = z.object({ slides: z.array(MyStorySlide) });
export type MyStory = z.infer<typeof MyStory>;
