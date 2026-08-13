/**
 * The site-level FAQ.
 *
 * Two jobs. On the page it answers the questions that otherwise get answered by
 * a support message or a closed tab. In the markup it backs a FAQPage node,
 * which is how the questions themselves become indexable text rather than
 * something only a human who scrolled would ever see.
 *
 * `HOME_FAQ` is the shortlist rendered on the home page; `FAQ` is the full set
 * on /faq. The home subset is a prefix of the full list so the two never
 * disagree about an answer.
 */
export type FaqItem = { q: string; a: string };

export const FAQ: FaqItem[] = [
	{
		q: 'What is Pendi?',
		a: 'Pendi is an AI day planner that plans the whole day rather than only the work hours. It predicts your alertness across the day from a two-process circadian model, then places demanding work at your peaks, restorative time in your dips, and keeps sleep, meals and wind-down as first-class blocks. It is built for people whose hours nobody else decides: remote workers, freelancers, students, builders and small-business owners.'
	},
	{
		q: 'Is Pendi free?',
		a: 'Yes, free to start, with no trial clock and no card. The entire scheduling engine is deterministic and runs with zero AI keys configured. The optional paid layer adds the AI features: a chat that makes real, visible edits to your day, one-tap suggestions, and a quiet post-edit review. Every AI touch is opt-in.'
	},
	{
		q: 'How does Pendi decide what time a task should happen?',
		a: 'It computes predicted alertness E(t) every 30 minutes as circadian wake drive minus homeostatic sleep pressure, with phase set from your own mid-sleep point. Each goal then scans every 15-minute-aligned start that fits its duration plus a 10-minute transition gap, and scores them by window match (weighted three times), energy-bias fit, closeness to the window centre, an adjacency bonus, and a penalty for high-demand work landing in the post-lunch dip. Most-constrained goals are placed first, and each placement marks its lane busy so nothing double-books.'
	},
	{
		q: 'Does Pendi need AI to work?',
		a: 'No, and this is a product rule rather than a coincidence. No capability sits behind the LLM layer. Every AI tool performs an operation you could perform by hand through a form, prefilled data only ever fills an editable form, and the deterministic engine is complete and useful with no keys configured. AI is an accelerator on top, never the only door.'
	},
	{
		q: 'Does it work if I do not have a nine-to-five?',
		a: 'That is the case it was designed for. There is no Monday-to-Friday or nine-to-five assumption anywhere in the engine. Fixed obligations are typed commitments with their own days and hours, an irregular stretch is a temporary dated schedule version that expires by itself, and a consistent night-shift sleep pattern re-anchors the physiology rather than being told to sleep at work.'
	},
	{
		q: 'Are there streaks?',
		a: 'No, and there never will be. Streaks-as-pressure, guilt and manufactured urgency are explicitly rejected in the product rules. A skipped block becomes a quiet note, and the rest of the day re-predicts from what actually happened.'
	},
	{
		q: 'What research is the scheduling based on?',
		a: 'Twenty-one papers, cited inline on the home page and linked. The core is the two-process model of sleep regulation, with the post-lunch dip coming from the strength of the 12-hour second harmonic in the circadian term. Placement rules cite sleep inertia, meal timing, evening exercise and sleep, the synchrony effect for creative work, and critical-path and critical-chain project literature for the project side.'
	},
	{
		q: 'What happens when my day falls apart?',
		a: 'The day re-resolves rather than staying wrong. Fixed things stay fixed, wind-down moves after a late commitment rather than being dropped, meals shift within 90 minutes and shorten to 20 minutes if cramped, displaced blocks relocate to the nearest free slot within three hours that still respects their pre-sleep bar, and anything that genuinely cannot fit is reported with a note instead of silently vanishing.'
	},
	{
		q: 'Can I talk to it in plain language?',
		a: 'Yes, on the AI layer. Say "my class runs till 11 tonight" and Pendi reads the real day, makes the actual edits, and shows every action it took rather than replying with words. Every change is shown before it lands, and the same edits are available as ordinary forms.'
	},
	{
		q: 'Does Pendi work with Google Calendar or Apple Calendar?',
		a: 'It publishes your standing schedule as a subscribable recurring .ics feed, so any calendar can display the day Pendi planned. It does not read from those calendars yet; fixed obligations are entered in Pendi as commitments.'
	},
	{
		q: 'Is there an Android or iOS app?',
		a: 'Both are in open testing right now. The iOS beta is joinable directly through TestFlight at testflight.apple.com/join/wkyvvvAA, and Android testing access is handed out through the Discord. The web app is live today.'
	},
	{
		q: 'What does Pendi do with my health data?',
		a: 'Device health data is opt-in and read-only. The client reduces raw readings to a compact snapshot (sleep totals and debt, workout times and intensity, resting heart rate and heart-rate variability relative to your own baseline) and never sends raw samples. In hosted mode that snapshot rides the plan request and is request-scoped, never persisted, and it only applies to the day it was captured on.'
	},
	{
		q: 'Can I plan things with other people?',
		a: 'Yes, and it is opt-in per friend. Sharing is free/busy only, for whatever window you choose, from one evening to forever. Pendi spots when everyone is free, proposes a plan, and lands it on calendars only when everyone says yes. Friends never see what you are doing or why. Group projects go further and split steps across people by time and skill.'
	},
	{
		q: 'Does Pendi diagnose or label me?',
		a: 'No. Six opt-in dials describe how you work: activation, disengagement, recharge, load shape, time sense and focus window. They change what the engine does, never what you are called, and there is no category assigned to you anywhere. The energy model is a heuristic estimate built from population-level research, not medical advice.'
	},
	{
		q: 'Who makes Pendi?',
		a: 'Altruoso. Pendi is in early access, and the fastest way to reach the people building it is the Discord.'
	}
];

/** The subset rendered on the home page. Kept as a prefix so answers cannot drift. */
export const HOME_FAQ: FaqItem[] = FAQ.slice(0, 8);
