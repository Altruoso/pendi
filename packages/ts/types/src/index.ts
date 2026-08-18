// Framework-agnostic clock/duration/date formatters, reachable by @pendi/ui
// (which can't depend on app-core). See ./format.ts.
export * from "./format.js";

// Median/MAD statistics — the one answer to "what is typical here, and who is
// far from it", shared by whoever computes a comparison and whoever draws it.
// See ./robust-stats.ts.
export * from "./robust-stats.js";

// One sentence per bound, said in Pendi's voice instead of zod's, living beside
// the rules it voices so both client packages can read it and neither has to
// hand-write a message onto every `.max()`. Installed by the client shells at
// boot (`installFormVoice`); the API leaves it off and keeps zod's precision in
// its logs. See ./form-voice.ts.
export * from "./form-voice.js";

// The shared vocabulary: connectivity, canonical enums, time precision.
export * from "./core.js";

// Accounts and auth, plus the cycle and location a person states.
export * from "./accounts.js";

// The location picker: geocoding suggestions and picked coordinates.
export * from "./places.js";

// The day as declared: commitments, slices, goals, amenities, breaks.
export * from "./time-slices.js";

// A generated day and its readings, plus the board that shows them.
export * from "./plans.js";

// The compact derived health snapshot — never raw samples.
export * from "./health.js";

// Media the user tracks: releases, day cutoffs, and provider search.
export * from "./media-catalog.js";

// The recurring schedule, its per-day overrides, and real clashes.
export * from "./schedule.js";

// Finite, project-based leisure, and the ledger of work that moved.
export * from "./pursuits.js";

// Rhythms — the "pick it back up" tracker.
export * from "./rhythms.js";

// Multi-step, deadline-driven projects and the DTOs that edit them.
export * from "./projects.js";

// Feeds and the in-app reader.
export * from "./feeds.js";

// Chat with Pendi: proposed cards, streamed events, realtime envelopes.
export * from "./chat.js";

// The people layer: public users, friend edges and the window two friends
// are both free in, blocking, reporting.
export * from "./social.js";

// When someone is free: windows, marks, open hours, grants, meetups.
export * from "./availability.js";

// What rides with a message: attachments, embeds, reply snapshots.
export * from "./message-media.js";

// Conversations and the messages in them.
export * from "./messages.js";

// The user's own media: the saved library, the clip picker, uploads.
export * from "./media-library.js";

// The hosted collaboration layer over Projects.
export * from "./group-projects.js";

// Circles: membership, invites, and the hangouts they plan.
export * from "./circles.js";

// Todos, reminders, focus sessions, exam plans, and the journal.
export * from "./todos.js";

// The live pomodoro one person is inside right now, and the pure function that
// says what it means at a given instant.
export * from "./focus.js";

// Linking a chat-platform account to a Pendi account, and the short-lived
// sessions a bot exchanges that link for.
export * from "./integrations.js";

// The catalog of ambient signals a tracker can be fed from.
export * from "./tracker-signals.js";

// A tracker: a shared metric with a dated numeric series.
export * from "./trackers.js";

// Ephemeral 24h stories and who may see one.
export * from "./stories.js";

// Notifications across a person's devices and linked chat accounts: categories,
// the channel switch, and quiet hours.
export * from "./notifications.js";

// Server-published branding: support links, welcome kit, assets.
export * from "./branding.js";

// Billing and entitlement, plus the attribution behind a purchase.
export * from "./billing.js";

// External calendars: sources, imported events, the busy feed.
export * from "./calendar.js";

// One metric watched side by side: members, band, and the DTOs.
export * from "./comparisons.js";

// One TITLE watched together: the same consent vocabulary as above (it imports
// those enums rather than restating them), over a shared playlist item.
export * from "./media-comparisons.js";

// What a person's Pendi looks like — the four `<html>` axes, stored so
// something other than their own browser can draw it.
export * from "./appearance.js";

// A picture Pendi drew, and the unguessable link that reaches it.
export * from "./card-images.js";
