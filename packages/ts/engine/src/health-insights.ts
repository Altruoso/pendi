/**
 * Deterministic health insights — the short, warm lines behind the avatar
 * menu. Rules over the `HealthSnapshot` + profile; the caller passes `nowMs`
 * (nothing here reads the clock). Tone per PRODUCT.md: encourage, never
 * pressure — no streaks, no guilt, no urgency.
 */
import type {
  HealthInsight,
  HealthSnapshot,
  OnboardingProfile,
} from "@pendi/types";
import { parseClock, sleepAnchors } from "./energy-model.js";
import { localDateOf, localMinutesOf } from "./health.js";
import { sleepGuidance } from "./sleep-guidance.js";

const MAX_INSIGHTS = 3;

const fmtH = (h: number) => {
  const r = Math.round(h * 2) / 2;
  return Number.isInteger(r) ? `${r}h` : `${r}h`.replace(".5h", "½h");
};

const fmtClock = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/**
 * Up to three insights, priority-ordered: sleep-debt summary first (always,
 * when nights data exists), then the time-gated coaching lines.
 */
export function healthInsights(
  snapshot: HealthSnapshot,
  profile: OnboardingProfile,
  nowMs: number,
  sunrise?: string,
): HealthInsight[] {
  const out: HealthInsight[] = [];
  const tz = snapshot.tzOffsetMin;
  const today = localDateOf(nowMs, tz);
  const nowMin = localMinutesOf(nowMs, tz);

  // Unfolded frame anchored on the user's RHYTHM (observed pattern when
  // stable, else profile) — wall-clock "evening" means nothing on a shift.
  const anchors = sleepAnchors(profile, snapshot, today);
  const wake = anchors.wakeMin;
  let sleep = anchors.sleepMin;
  if (sleep <= wake) sleep += 1440;
  const nowU = nowMin < wake ? nowMin + 1440 : nowMin;
  const guidance = sleepGuidance(snapshot, profile, nowMs, sunrise);

  // 1 · Sleep debt — the always-on summary line.
  const debt = snapshot.sleepDebt;
  if (debt) {
    let title: string;
    let body: string;
    if (debt.hours < 0.5) {
      title = "Sleep · caught up";
      body =
        "You're all caught up on sleep — lovely. Tonight just keeps it going.";
    } else {
      title = `Sleep debt · ${fmtH(debt.hours)}`;
      body =
        debt.trend === "improving"
          ? `Easing — about ${fmtH(debt.hours)} to go. Keep tonight gentle.`
          : debt.trend === "worsening"
            ? `You're about ${fmtH(debt.hours)} short lately — tonight's wind-down matters extra.`
            : `Carrying about ${fmtH(debt.hours)} — an earlier night would pay some back.`;
    }
    out.push({
      id: "sleep-debt",
      kind: "sleep-debt",
      icon: "moon",
      title,
      body,
    });
  }

  // 1b · Rhythm nudge — the observed pattern is stable but far from the
  // profile clock (the night-shift case). Physiology already follows the
  // pattern; the schedule skeleton needs the user's one tap.
  if (snapshot.pattern?.stable) {
    const drift =
      ((((snapshot.pattern.onsetMin - parseClock(profile.sleep) + 720) % 1440) +
        1440) %
        1440) -
      720;
    if (Math.abs(drift) > 90) {
      const h = Math.round(Math.abs(drift) / 30) / 2;
      const dir = drift > 0 ? "later" : "earlier";
      out.push({
        id: "rhythm",
        kind: "rhythm",
        icon: "moon",
        title: "Your rhythm has shifted",
        body: `You actually sleep ~${h}h ${dir} than your profile says — update wake/sleep in Settings and Pendi plans around your real rhythm.`,
      });
    }
  }

  // 1c · Anchor sleep — the schedule FLIPS between shift nights and days
  // off, so the body clock never settles. The best-evidenced fix is a fixed
  // core sleep block kept every single day (Smith & Eastman).
  if (snapshot.pattern?.flipping && snapshot.pattern.nights >= 5) {
    const onset = snapshot.pattern.onsetMin;
    out.push({
      id: "anchor-sleep",
      kind: "anchor-sleep",
      icon: "moon",
      title: "Anchor your sleep",
      body: `Your sleep flips between work nights and days off — keeping a fixed core block ${fmtClock(onset)}–${fmtClock(onset + 240)} every day, work or off, lets your clock finally settle.`,
    });
  }

  // 2 · Readiness — strained morning vs own baseline.
  const r = snapshot.readiness;
  const hrStrained =
    r?.restingHr != null &&
    r.restingHrBaseline != null &&
    r.restingHr >= r.restingHrBaseline + 4;
  const hrvStrained =
    r?.hrvMs != null &&
    r.hrvBaselineMs != null &&
    r.hrvBaselineMs > 0 &&
    r.hrvMs <= 0.8 * r.hrvBaselineMs;
  if ((hrStrained || hrvStrained) && nowU < wake + 360) {
    out.push({
      id: "readiness",
      kind: "readiness",
      icon: "heart",
      title: "Recovery day",
      body: "Your body's still working through yesterday — a gentler pace today is the smart move.",
    });
  }

  // 3 · Workout boost — a session ended within the last 2 hours.
  const recent = (snapshot.workouts ?? [])
    .filter(
      (w) =>
        localDateOf(w.end, tz) === today &&
        nowMs - w.end >= 0 &&
        nowMs - w.end <= 2 * 3_600_000,
    )
    .sort((a, b) => b.end - a.end)[0];
  if (recent) {
    const name =
      recent.activityType === "other" ? "workout" : recent.activityType;
    out.push({
      id: `workout-${recent.end}`,
      kind: "workout-boost",
      icon: "activity",
      title: `Post-${name} lift`,
      body: `Nice ${name} — ride this lift for the next hour or so.`,
    });
  }

  // 4 · Slow start — within 75 min of (actual, else habitual) wake.
  const wakeEff = snapshot.lastNight?.wakeClock
    ? parseClock(snapshot.lastNight.wakeClock)
    : wake;
  const wakeEffU = wakeEff < wake - 180 ? wakeEff + 1440 : wakeEff;
  if (nowU >= wakeEffU && nowU <= wakeEffU + 75) {
    const short = (snapshot.lastNight?.asleepMin ?? Infinity) < 360;
    out.push({
      id: "slow-start",
      kind: "slow-start",
      icon: "sunrise",
      title: "Slow start is normal",
      body: short
        ? "Short night — give yourself ~45 min before anything demanding."
        : "Easing in is part of the plan — about 30 min to full speed.",
    });
  }

  // 5 · Nap — meaningful debt, 4–8h after THEIR wake (their "early
  // afternoon"), far enough from THEIR bedtime, and only if one hasn't
  // already happened today (the device would know).
  if (
    (debt?.index ?? 0) >= 0.5 &&
    !snapshot.naps?.length &&
    nowU >= wake + 240 &&
    nowU <= wake + 480 &&
    sleep - nowU >= 360
  ) {
    out.push({
      id: "nap",
      kind: "nap",
      icon: "sparkles",
      title: "A nap could help",
      body: "A 20-minute nap in the next while could pay back some of tonight's debt — there's a suggested slot on your timeline.",
    });
  }

  // 6 · Bedtime — the live recommendation, state-aware. Quiet until the
  // melatonin window approaches; honest when the night's already gone.
  const bedU = (() => {
    const b = guidance.bedtimeMin;
    return (b < wake ? b + 1440 : b) as number;
  })();
  if (guidance.state === "next-cycle") {
    out.push({
      id: "bedtime",
      kind: "bedtime",
      icon: "alarm",
      title: `Aim for ${fmtClock(guidance.bedtimeMin)} tonight`,
      body: "The night went by — no forcing sleep now. The pair rolls forward: a steady day, lights out at the regular time tonight, and the wake that follows it.",
    });
  } else if (guidance.state === "sliding") {
    // The wake shifts WITH the slid bedtime — say so, or the user only
    // hears "go to bed later" and still sets the old alarm.
    out.push({
      id: "bedtime",
      kind: "bedtime",
      icon: "alarm",
      title: `Next bedtime ~${fmtClock(guidance.bedtimeMin)}`,
      body: `Past your best window — aim for ${fmtClock(guidance.bedtimeMin)}, and let the alarm slide to ~${fmtClock(guidance.wakeMin)} so the night still adds up.`,
    });
  } else if (nowU >= bedU - 150 && nowU < bedU) {
    out.push({
      id: "bedtime",
      kind: "bedtime",
      icon: "moon",
      title: `Bedtime ~${fmtClock(guidance.bedtimeMin)}`,
      body:
        guidance.paysBackMin && guidance.paysBackMin >= 15
          ? `Melatonin's rising — lights out around ${fmtClock(guidance.bedtimeMin)}, up around ${fmtClock(guidance.wakeMin)}, pays back ~${guidance.paysBackMin} min of debt.`
          : `Melatonin's rising — lights out around ${fmtClock(guidance.bedtimeMin)} sets you up to wake around ${fmtClock(guidance.wakeMin)}.`,
    });
  }

  return out.slice(0, MAX_INSIGHTS);
}
