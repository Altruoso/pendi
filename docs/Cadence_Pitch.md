CADENCE   ·   Product Pitch

CADENCE

Your day, tuned to you.

An AI day-planning companion that learns your energy, rhythms, and life,
and builds a day actually worth living.

Product Pitch & Concept Brief
Confidential Draft, 2026

Confidential, Page 1

CADENCE   ·   Product Pitch

Contents

1.  The Idea in One Breath

2.  The Problem Worth Solving

3.  How It Works

4.  Signature Behaviors

5.  Product Tiers

6.  Is It Novel? An Honest Read

7.  Where It Lands

8.  AI Unit Economics

9.  Pricing

10.  Business Model & Funnel Math

11.  Go-to-Market & User Acquisition

12.  Competitive Comparison

13.  SWOT Analysis

14.  Feature Implementation Plan

Confidential, Page 2

Abbreviations

CADENCE   ·   Product Pitch

Abbreviation
AI
API
APPI
ARPU
ARR
B2B
CAC
CII
DPDP
GDPR
HR
HRIS
IGDB
IGO
ILO
KDI
K-factor
LLM
LTV
MoSPI
MRR
MVP
OECD
P1 / P2 / P3
PLFS
PPP
SaaS
SDK
SWOT
USD
VR
WHO

Meaning
Artificial Intelligence
Application Programming Interface
Act on the Protection of Personal Information (Japan's privacy law)
Average Revenue Per User
Annual Recurring Revenue
Business-to-Business
Customer Acquisition Cost
Confederation of Indian Industry
Digital Personal Data Protection Act (India)
General Data Protection Regulation (EU)
Human Resources
Human Resources Information System
Internet Game Database
Intergovernmental Organization
International Labour Organization
Korea Development Institute
Viral coefficient (new users generated per existing user)
Large Language Model
Lifetime Value (of a customer)
Ministry of Statistics and Programme Implementation (India)
Monthly Recurring Revenue
Minimum Viable Product
Organisation for Economic Co-operation and Development
Build Phase 1 (Free MVP) / Phase 2 (AI Personal tier) / Phase 3 (Corporate)
Periodic Labour Force Survey (India)
Purchasing Power Parity
Software as a Service
Software Development Kit
Strengths, Weaknesses, Opportunities, Threats
United States Dollar
Virtual Reality
World Health Organization

Confidential, Page 3

CADENCE   ·   Product Pitch

1. The Idea in One Breath

Cadence
Most calendar apps tell you what you have to do. Cadence tells you how to actually live the day, fitting your
work, your friends, your hobbies, your rest, and your energy into a plan your brain can sustain.
It treats a day as a system to be tuned, not a list to be survived.

The modern productivity stack is broken into silos. Your calendar doesn't know you slept badly. Your
fitness app doesn't know it's raining. Your group chat doesn't know you've been meaning to see a friend
for three weeks. Your reading list doesn't know you have a free 40-minute window this evening. Every
tool optimizes one slice of life and ignores the others, so the human becomes the integration layer,
manually stitching it all together and usually failing.

Cadence is the integration layer. It pulls these signals together and uses an AI engine grounded in
circadian rhythm, energy patterns, and habit science to propose a realistic, sustainable plan for the day,
then quietly re-plans when life changes.

2. The Problem Worth Solving

Three failures compound into chronic disorganization, burnout, and quiet loneliness:

•  Fragmentation. Work, health, social life, and hobbies live in separate apps that never talk to each

other.

•  Rigidity. Existing planners assume a static day. One surprise meeting and the whole plan collapses,

with no graceful recovery.

•  Neglect of the human. None of them account for energy, sleep debt, or the fact that a person is
more than a task-completion machine. Friendships and rest are the first things to fall off the list.

This is most acute in high-pressure, work-centric cultures, but the symptoms are universal. People are
busy and still feel like they're falling behind on the things that matter.

The evidence: this is a real, measured problem

Time pressure and overwork are not anecdotal in our target markets. They are documented at scale,
and the trend is worsening.

Market

Japan

What the data shows

The government's 2024 White Paper on Karoshi Prevention (Ministry of Health, Labour and
Welfare) recognized 883 cases of work-related mental-health disorders, the highest on record,

Confidential, Page 4

CADENCE   ·   Product Pitch

Market

What the data shows

South Korea

India

United States

Global

of which 79 were suicides or attempted suicides, plus 216 brain/heart conditions from
overwork. [1]

OECD data puts Korea among the most overworked advanced economies: 1,872 average annual
hours in 2023 against an OECD average near 1,742. Korea's own KDI confirms the gap persists
even after adjusting for workforce composition. [2] [3]

ILO data shows a large share of India's workforce works 49+ hours per week, among the highest
globally. (Widely-cited burnout figures of ~60% come from industry surveys such as CII–
MediBuddy, not government data, and should be treated as directional.)  [4]

Gallup's State of the Global Workplace 2024 (128,000+ respondents across 160 countries) found
49% of US and Canadian employees experience a lot of stress daily, above the 41% global
average. [5]

A joint WHO/ILO study (Environment International, 2021) attributed 745,000 deaths in 2016 to
stroke and heart disease from working 55+ hours/week, a 29% rise since 2000, establishing long
hours as the largest occupational disease burden. [6]

Across every target market the same pattern holds: people are time-starved, the boundary between
work and life has eroded, and rest and personal goals lose by default. That is precisely the gap Cadence
is built to close.

Sources
[1] Ministry of Health, Labour and Welfare (Japan), 2024 White Paper on Measures to Prevent Karoshi (『Rei wa 6-nen-ban Karōshi-tō Bōshi
Taisaku Hakusho』), published 11 Oct 2024. https://www.mhlw.go.jp/stf/wp/hakusyo/karoushi/24/index.html
[2] OECD, “Average annual hours actually worked per worker” dataset (via Statista compilation).
https://www.statista.com/statistics/263906/annual-working-hours-per-worker-in-oecd-countries
[3] Korea Development Institute (KDI), “OECD Average Annual Hours Worked: Comparative Analysis and Implications” (2024).
https://www.kdi.re.kr/eng/research/focusView?pub_no=18199
[4] International Labour Organization (ILO), via WHO/ILO joint estimates (see [6]). https://www.ilo.org/resource/news/whoilo-almost-2-million-
people-die-work-related-causes-each-year
[5] Gallup, “State of the Global Workplace: 2024 Report”. https://www.gallup.com/workplace/349484/state-of-the-global-workplace.aspx
[6] Pega F. et al., WHO/ILO Joint Estimates, Environment International vol. 154 (2021), 106595; WHO/ILO joint news release, 17 May 2021.
https://www.who.int/news/item/17-05-2021-long-working-hours-increasing-deaths-from-heart-disease-and-stroke-who-ilo

3. How It Works

Cadence ingests a set of signals (with explicit consent for each), builds a private, on-device profile of
how the individual actually functions, and generates a structured daily plan that adapts in real time.

Signals In

Signal

What it contributes

Work & commute

Fixed obligations and travel time anchor the day's skeleton.

Interests & hobbies

Gaming, reading, films, music: the things that make a day feel like yours.

Health data

Social graph

Apple Health / Google Fit, including sleep, steps, heart rate, and activity rings.

Friends' free-time and availability windows for real-world meetups.

Confidential, Page 5

CADENCE   ·   Product Pitch

Signal

What it contributes

Student data

Assignment deadlines, test dates, and exam time windows.

Weather

Live forecast (WeatherKit / Google Weather) to choose indoor vs. outdoor plans.

Amenities owned

VR headset, gym membership, home equipment, nearby venues: the menu of
what's actually possible.

The Engine

An AI planning layer (LLM-based, returning strictly structured data) combines these signals with a
personal model learned over time: when the user has energy, how long things really take them, what
they skip, what they keep. The profile is built and stored locally for privacy. Over days and weeks, the
recommendations get sharper as the system learns the individual's actual rhythms rather than their
stated intentions.

Design principle: structured, not chatty
Every AI output is validated structured data (a plan object: time blocks, activities, durations, rationale), never
free-form prose dropped into a calendar. This makes the output renderable, auditable, schedulable, and cheap
to verify.

4. Signature Behaviors

These are the moments that make Cadence feel different from a to-do list:

Reconnecting friends
"You and Priya haven't met in five weeks. You're both free Saturday 4 to 6pm, and it's forecast to be clear."

Cadence cross-references two social calendars and surfaces a shared window, turning good intentions into an
actual plan.

Right-sized reading
"Chapter 7 is ~24 pages, about 38 minutes at your pace. You have a 45-minute gap after dinner."

The engine looks up chapter length and models the user's own reading speed to slot a finishable chunk into a
real gap.

Games with a finish line
"This level averages ~2 hours. You've got the evening free, so if you clear it, here's what tomorrow's session
could look like."

Confidential, Page 6

CADENCE   ·   Product Pitch

Cadence looks up level/mission length, allocates a guilt-free, bounded block, and maps the next session,
making leisure intentional instead of a time sink.

Studying that sticks
"Your exam is Thursday 10am. Starting today, I'll schedule revision blocks at 10am to train your brain to be
sharp at that hour."

For students, Cadence aligns study blocks to the actual test time and duration, using time-of-day priming to
build familiarity and reduce exam-day friction.

Weather-aware substitution (the standout feature)
"It's raining and your run is off. You own a VR headset with Beat Saber, so a 30-minute session hits today's
cardio goal instead."

This is the feature no competitor offers: the plan knows your goal, your weather, and what equipment you
own, and substitutes intelligently so the goal still gets met.

Graceful re-planning
"A 3pm meeting just landed. I've pushed your gym block to 6:30pm and moved reading to tomorrow morning."

When the unexpected happens, the user logs it and Cadence reflows today, then ripples the change across
subsequent days, instead of leaving a broken plan behind.

5. Product Tiers

Tier

Free

Who it's for

What they get

Anyone; the top of the funnel

Smart to-do list + calendar, manual events,
and the social availability layer (see
friends' free windows). No AI. Designed to
be genuinely useful and inherently social,
so it spreads.

Everything above, plus the adaptive AI
planner: energy-aware scheduling,
weather/amenity substitution,
reading/gaming/study intelligence, and
automatic re-planning. Local profile.

Professional profiles onboarded by the
company. Employees share only chosen
data in personal time; managers see
engagement during work hours only. A
strict, visible wall between work and life.

Personal (AI)

Individuals who want the full engine

Corporate

Employers & teams

Confidential, Page 7

CADENCE   ·   Product Pitch

The corporate tier is the commercial wedge
It is also the most defensible. The hard, explicit boundary between work-visible and life-private data is both an
ethical stance and a selling point: to employees who fear surveillance, and to employers who want
engagement without legal and morale risk. Lead the enterprise pitch with the wall, not the tracking.

6. Is It Novel? An Honest Read

The pieces exist; the synthesis doesn't. AI schedulers (Reclaim, Motion, Sunsama), wellbeing apps (Finch,
Fabulous), and location/social apps (Life360) each own one slice. None combine energy modelling,
weather- and amenity-aware substitution, social free-time matching, and graceful re-planning into a
single humane planner.

The genuinely fresh, defensible ideas:

•  Amenity-aware substitution. "It's raining, you own a VR headset, here's your cardio" is a concrete,

demoable advantage competitors don't have.

•  Whole-life synthesis. Treating friendships, rest, and hobbies as first-class scheduling citizens, not

afterthoughts.

•  Local-first personal model. A privacy-respecting profile of the individual is both a trust feature and

a moat.

•  Work/life data wall in the corporate tier. A clean answer to the surveillance problem every

employee-tracking product has.

Risks worth naming (so you can plan around them)
Scope. This is four hard products in one (planner, health app, social network, enterprise SaaS). Sequence
them; don't build all four at launch.

Data acquisition. Structured metadata for games, books, and amenities needs scrapers and curation. Heavier
than it looks; start with a few high-value verticals.

Framing. "Learns your brain chemistry" will trigger privacy and over-promise skepticism. Say "learns your
rhythms and energy patterns" instead, which is truthful and trust-building.

7. Where It Lands

The original instinct is right: the pain is sharpest in work-centric, high-pressure societies where personal
goals routinely lose to professional obligation. Japan and South Korea are strong beachhead candidates,
since a tool that defends rest and personal time has cultural resonance there. India and the United
States are large secondary markets where the social and hobby features (meetup matching, gaming,
reading) drive viral, consumer-led growth.

Two distinct go-to-market motions:

Confidential, Page 8

CADENCE   ·   Product Pitch

•  Consumer-led (India, US): Free tier spreads through the social layer; Personal tier converts power

users.

•  Enterprise-led (Japan, Korea, then global): Corporate tier sold on wellbeing + the privacy wall,

seeding Personal-tier adoption inside companies.

8. AI Unit Economics

The Personal tier's defining cost is LLM inference. A grounded estimate, assuming a Sonnet-class model
returning structured plans, with prompt caching on the stable parts of the profile:

Workload

Tokens (in / out)

Cost / mo

Morning full re-plan (daily)

Intraday adjustments (~3/day)

Weekly deep profile pass

Total AI cost per user / month

6,000 / 1,500

3,500 / 600 each

15,000 / 2,500

~$1.50

~$0.53

~$0.23

—

~$2.27

At a US Personal price of $9.99/month, that leaves roughly $7.20/user gross margin (~72%) after AI and
infra, before optimization. Caching, batching off-peak re-plans, and routing simple adjustments to a
cheaper model push this higher.

9. Pricing

Regional pricing is the right call: anchor to local purchasing power, not a flat USD rate. Indicative
monthly Personal-tier pricing:

Region

Personal

US / Western Europe

$9.99

Annual*

$83.90

Japan / South Korea

¥1,200 / ₩11,900  ~30% off

Notes

Anchor price; ~30% off annual.

Lead with enterprise; premium
tolerated.

India

₹299

₹2,499

Volume play; price for mass adoption.

Rest of world

PPP-indexed

~30% off

Tiered to local purchasing power.

*Annual billed upfront. Free tier remains free everywhere, forever; it's the growth engine.

Corporate

•  Per-seat: $6–$10 / employee / month, billed annually, with volume tiers. Below consumer price

because volume + retention offset it.

•  Platform minimum: a floor (e.g. 50 seats) plus optional onboarding/integration fee for HRIS and

calendar connections.

Confidential, Page 9

CADENCE   ·   Product Pitch

•  Wellbeing positioning: sold from the benefits/HR budget as a retention and burnout-reduction

tool, not a productivity-surveillance tool.

10. Business Model & Funnel Math

Read this as directional, not forecast
Every number below is a working assumption for internal debate, not a projection. The point is to see which
levers actually move the business so we argue about the right things.

Core assumptions

Lever

Blended Personal ARPU

AI + infra cost / paid user

Free→paid conversion

Monthly churn

Corporate seat price

Personal tier at scale

Working assumption

$6.50 / mo (weighted across US, JP, IN regional
pricing, below the $9.99 US sticker)

~$2.77 / mo ($2.27 inference + $0.50 infra)

2–4% (social planner is the funnel)

~5% → ~20-month average lifetime

$7.00 / seat / mo, ~60% gross margin

How the consumer funnel behaves as the free base grows, at 2% and 4% conversion:

Free users

100,000

100,000

1,000,000

1,000,000

Conv.

Paid

MRR

Gross profit

2%

4%

2%

4%

2,000

4,000

20,000

40,000

$13,000

$26,000

$130,000

$260,000

$2,460 (19%)

$9,920 (38%)

$24,600 (19%)

$99,200 (38%)

The margin signal worth arguing about
Personal-tier gross margin is thin (19–38%) because AI cost consumes most of a sub-$7 blended ARPU.
Corporate seats hold a steady ~60%. Conclusion: treat Personal as the growth and funnel engine, and
Corporate as the profit engine. Conversion rate and inference cost are the two levers that decide whether
Personal is viable on its own. A 2% vs 4% swing is the difference between barely-breakeven and healthy.

Unit economics (Personal)

•  Gross margin / user: ~$3.73 / month after AI and infra.

Confidential, Page 10

CADENCE   ·   Product Pitch

•  LTV (gross): ~$75 over a ~20-month lifetime at 5% monthly churn.

•  LTV:CAC: 9.3x at $8 CAC, 5.0x at $15, 3.0x at $25. Payback 2 to 7 months. Viable only if CAC stays

low, which is exactly what the free social tier is for.

Corporate tier at scale

Accounts

5 cos × 80

20 cos × 120

50 cos × 200

Seats

MRR

Gross profit

400

2,400

10,000

$2,800

$16,800

$70,000

$1,692 (60%)

$10,152 (60%)

$42,300 (60%)

Illustrative path to $1M ARR

One plausible blend: ~8,000 paying Personal users plus ~4,000 Corporate seats give ~$80k MRR, or
~$960k ARR. Roughly: a few hundred thousand free users converting at 3 to 4%, plus 20 to 40 corporate
accounts. The mix matters more than the totals, since corporate seats carry the margin while personal
carries the growth story.

11. Go-to-Market & User Acquisition

Two motions, sequenced. Consumer first to build the social graph and prove retention cheaply;
enterprise second, seeded by the consumer base already inside target companies.

The viral loop (why CAC stays low)

Cadence's free tier is inherently multiplayer: the social availability layer only works if your friends are on
it too. That builds invitation into the core loop rather than bolting it on.

•  A user wants to schedule time with a friend → invites them to compare availability.

•  The friend joins free, gets value from the planner, and invites their own circle.

•  Each new node makes the matching feature more useful for everyone already in, which is a real

network effect, not just referral mechanics.

Beachhead → expansion

Stage

Beachhead

Who & where

Acquisition motion

University students and early-career
knowledge workers in one or two dense
markets (e.g. a few Indian campuses;
Tokyo young professionals).

Tight community seeding: campus
ambassadors, student orgs, niche
subreddits/Discords for productivity,
study, and gaming. Free tier + exam-
priming hook.

Confidential, Page 11

CADENCE   ·   Product Pitch

Stage

Who & where

Acquisition motion

Consumer growth

Friends-of-friends via the social loop;
hobby communities (gaming, reading,
fitness).

Invitation-driven virality; content
marketing around the
energy/substitution angle; app-store
optimization.

Enterprise entry

Companies where employees already use
Cadence personally, in wellbeing-
conscious or high-burnout sectors.

Bottom-up: employee usage →
HR/benefits pilot. Land-and-expand from
one team to org-wide.

Regional scale

Japan & Korea (enterprise-led wellbeing);
India & US (consumer-led social).

Localized pricing and messaging; regional
partnerships (gyms, publishers, VR
platforms).

First-1,000-users plan

•  Pick one campus or one city, not a country. Density beats reach early, because the social loop

needs overlapping circles to fire.

•  Lead with one hook per segment. Students: exam priming. Workers: energy-aware planning.

Gamers: bounded play + the rainy-day substitution demo.

•  Instrument the loop from day one. Track invites sent per user, invite acceptance, and time-to-

second-friend. These predict whether virality is real before spending on paid acquisition.

•  Keep paid acquisition off until organic K-factor is understood. If the loop works, CAC stays in the

$8 band and the LTV:CAC math holds; if it doesn't, no ad budget will save it.

12. Competitive Comparison

The market splits into two camps that each solve part of Cadence's problem: AI schedulers that optimize
the work calendar, and energy/wellbeing tools that optimize sleep and recovery. Cadence's bet is that
the two belong together, alongside social life and leisure. The legend below is deliberately honest, and
rivals earn full marks where they lead.

✓  core shipped feature      ◑  partial / limited      —  absent or marginal

Capability

Cadence

Motion /
Reclaim

Sunsama

Rise

Lifestack

Finch

Life360

Plain cal.

AI auto-scheduling

Energy / sleep-aware
planning

Health-data integration

Graceful re-planning

✓

✓

✓

✓

✓

—

—

✓

◑

—

—

◑

—

✓

✓

—

◑

✓

✓

◑

—

—

◑

—

—

—

—

—

—

—

—

—

Confidential, Page 12

CADENCE   ·   Product Pitch

Capability

Weather-aware
adjustment

Amenity-based
substitution

Hobby intelligence

Social free-time matching

Student / exam priming

Local-first private profile

Corpo tier w/ data wall

Cadence

Motion /
Reclaim

Sunsama

Rise

Lifestack

Finch

Life360

Plain cal.

✓

✓

✓

✓

✓

✓

✓

—

—

—

—

—

—

—

—

—

—

—

—

—

—

—

—

—

—

—

◑

—

—

—

—

—

—

—

—

—

—

—

◑

—

—

—

—

—

—

✓

—

—

—

—

—

—

—

—

✓

—

Reading the table honestly: Motion and Reclaim win on calendar automation, while Rise and Lifestack
are the real threats on the energy axis. Lifestack already builds schedules around biometric energy
windows, and Rise pioneered circadian energy forecasting. Cadence's defensible ground is the bottom
seven rows. No competitor combines energy-aware planning with weather, owned-amenity substitution,
hobby intelligence, social matching, and a work/life data wall in one product. That intersection is the
core of the strategy.

13. SWOT Analysis

Strengths

Weaknesses

•  Whole-life synthesis no single competitor

•  Four hard products in one, so high build

matches.

complexity.

•  Demoable standout moments (weather/amenity

•  Data acquisition (game/book/amenity metadata)

substitution, friend matching).

needs scrapers + curation.

•  Local-first profile is both a trust feature and a

•  Cold-start: the profile is thin until weeks of usage

moat.

accrue.

•  Free social tier built for viral, low-cost growth.
•  Healthy AI margins (~72% at $9.99).

•  Depends on third-party APIs (Apple Health, Google

Fit, WeatherKit).

•  Onboarding friction from many permission

Opportunities

requests.

Threats

•  High-pressure work cultures (Japan, Korea) primed

•  Energy-axis rivals (Rise, Lifestack) already do

for a rest-defending tool.

biometric/circadian planning and could broaden.

•  Corporate wellbeing budgets as a durable B2B

•  Incumbents (Motion, Reclaim, Apple, Google)

revenue line.

could bolt on missing features.

Confidential, Page 13

CADENCE   ·   Product Pitch

•  Consumer virality via social layer in India / US.
•  Partnerships: publishers, game studios, gyms, VR

platforms.

•  Privacy / surveillance perception, especially the

corporate tier.

•  Regulatory exposure around health and employee

•  Falling inference costs widen margins over time.

data (GDPR, etc.).

•  Notification fatigue: users disengage if it nags.

14. Feature Implementation Plan

How each promised capability is actually delivered: the data source, the technical approach, and the
phase it lands in. Phases: P1 = Free MVP, P2 = AI Personal tier, P3 = Corporate / advanced.

Feature

Data source

How we tackle it

Phase

Work & commute blocks

Calendar APIs (Google, Apple,
Outlook); maps for travel
time

Sync events; geocode locations; compute
commute via routing API to anchor fixed
blocks.

Smart to-do + events

User input

Social availability

Mutual opt-in between users

Health & sleep

Apple HealthKit / Google Fit

Weather-aware planning  WeatherKit / Google

Amenity substitution

Reading intelligence

Weather

User-declared inventory +
curated catalog

Book metadata APIs (Google
Books, Open Library) +
scrapers

Native task model with priorities, durations,
and recurring rules; the free planner core.

Privacy-scoped free/busy sharing; overlap
engine finds shared windows.

Read sleep, steps, HR, activity rings via SDKs;
derive a daily energy score.

Pull hourly forecast for user geo; tag outdoor
activities with go/no-go conditions.

Map goals (e.g. cardio) to owned amenities
(e.g. VR Beat Saber); substitute when
primary plan is blocked.

Look up chapter length; model personal
reading speed; fit finishable chunks to gaps.

Gaming intelligence

Game databases (IGDB,
HowLongToBeat) + scrapers

Estimate level/mission length; allocate
bounded sessions; map next-session plan.

Student / exam priming

User input (deadlines, exam
time)

Schedule revision blocks aligned to exam
time-of-day for time-based priming.

Adaptive personal model

All signals, on-device

AI daily planning

Personal model + day's
signals

Local profile learns energy curves, true
durations, and skip patterns; refined by a
weekly LLM pass.

LLM returns validated structured plan (time
blocks, activities, rationale); never free-form
text.

P1

P1

P1

P2

P2

P2

P2

P2

P2

P2

P2

Confidential, Page 14

CADENCE   ·   Product Pitch

Feature

Data source

How we tackle it

Phase

Graceful re-planning

User-logged disruptions

Constraint-based reflow of today + ripple to
following days; LLM proposes, solver
validates.

Feedback loop

Explicit ratings + implicit
(completed/skipped)

Each plan is rated; signals feed the model so
recommendations sharpen over time.

Corporate profiles

Employer onboarding / HRIS

Work/life data wall

Permission architecture

Org-managed professional profiles; work-
hours engagement view for managers only.

Hard partition: personal-time data never
exposed to employer; enforced at the data
layer, shown to users.

P2

P2

P3

P3

Sequencing logic
Ship P1 (the free social planner) to build a user base and the social graph with zero AI cost. Layer P2 (the AI
engine) on top, leading with the two or three behaviors that demo best: weather/amenity substitution, friend
matching, exam priming. Use that traction to fund P3 (corporate), the highest-margin, most defensible tier.

— End of brief —

Confidential, Page 15

