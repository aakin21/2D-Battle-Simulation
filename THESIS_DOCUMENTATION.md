# Thesis Documentation

A running record of the project's process: what was built, which decisions were made and why, what was researched, and what is still open. Each decision gets an ID so it can be referenced in the thesis text.

**Repository:** [2D-Battle-Simulation](https://github.com/aakin21/2D-Battle-Simulation)
**Live demo:** https://aakin21.github.io/2D-Battle-Simulation/

---

## Timeline

| Date | Milestone |
|---|---|
| 2026-02-19 | Repository created |
| 2026-02-27 → 2026-04-29 | Phase 1: baseline simulation built (weeks 1–12) |
| 2026-04-29 | **Checkpoint 1**: baseline simulation complete (`5a96495`) |
| 2026-09-15 | TypeSafe AI releases Jev (System One decision model) |
| 2026-09-30 | Meeting with professor: AI integration proposed (three-layer design, symmetry, Agent vs Agent) |
| 2026-10-01 | Phase 2 begins: feasibility research for AI integration |
| 2026-10-01 | First decisions: Jev for layer 2, Vercel hosting with proxy, Agent SDK for the LLM during development (D6–D11) |
| 2026-10-04 | Phase 2 merged into `main` and deployed to the online demo (tag `v2.0-phase2`): battle mode, Jev and LLM layers, objectives (D30), time limit and rule changes (D33–D36); the demo reaches the AI layers through a tunnel to the author's computer (D37) |
| 2026-10-07 | AI panel and match log (`v2.3`): every AI request, answer and response time can be saved from a match for analysis; pixel-art UI, terrain art, unit animation and sound (`v2.2`–`v2.6`) |
| 2026-10-10 | AI intent (`v2.9`, `v2.9.1`): commanders per side (D38), order reasons (D41), retreat and regroup reworked (D39, D40); first LLM + Jev matches logged by the author |
| 2026-10-12 | `v2.9.2`, `v2.9.3` in `main` and the demo: strays stay (D42), mechanics-only rulebook (D43), models pinned to the 5.5 generation (D44, P8), hero reflex and rest (D45), engagement rule (D46); P6 closed |
| 2026-10-13 | Hero reflex v3 (D47, `v2.9.4`) |
| 2026-10-17 | SubQ Snap as a second tactical layer (D51) and the OpenRouter path for a cross-company LLM comparison (D52), LLM interval 15 s (D50) (`v2.10`); behaviour-preserving refactor merged into `main`; units take up room (D53, `v2.11`) |
| 2026-10-18 | Hero behind its soldiers and the lead order (D48), attack in sight and points-only control (D54–D56), match replays |
| 2026-10-20 | Soldiers rout until safe and fight when cornered (D57), 8-minute control matches with a 3 s capture (D58); behaviour-preserving cleanup (faster engine and rendering) |
| 2026-10-22 | Marching soldiers push each other a tenth as hard (D59), in `main` and the demo |
| 2026-10-22 | The tactical layer's 40-tile view, ways around enemies and short regroups, and the LLM's via places and fallbacks (D60), in `main` and the demo |
| 2026-11-22 | LLMs without a key paid by the project (D61, D63, D64): local models, Connect with OpenRouter in the browser, the AI bridge with Claude, Codex and Gemini as sessions; a fixed simulation time step (D65, P9 resolved); a new front end (title screen, match setup, tour); in `main` and the demo since 2026-11-22 |
| 2026-11-22 | A headless experiment runner and its first trial with Claude (R22; the fixed map favours East, P11); the main menu's single Battle entry with a map preview that is the map played |
| 2026-12-05 | Preparing the experiments: the rulebook's stance without switch conditions (D67), the tactical option list turning with every request (D68), a restated LLM order that leaves the tactical layer's way alone (D69), Snap asked by a versioned id (D70); the side balance of random maps measured (R23) and the experiments' design fixed (D71) |
| 2026-12-24 | Experiment 4 complete: real-time AI timing gives the paused results (R24). Experiment 2 extended with Claude Fable 5.2: it beats the rules as Opus does and is level with Opus (R25) |
| 2026-12-25 | Fable against Sonnet and against Haiku, 23 and 22 of 24 (R25). The Experiments page shows Fable's matches in Experiment 2's table, as its fourth model |
| 2026-12-28 | 72 more matches on new maps for the three pairings without a leader: Fable and Opus stay level (22 to 26 over 48), Haiku leads Sonnet (30 to 18), Sonnet against itself 30 to 42 over 72 (R26) |
| 2026-12-29 | Experiments 1 to 3 written into the log as R27 to R29 (played 2026-12-05 to 2026-12-19) |
| 2026-12-30 | Experiment 5 complete: Gemini's four models and GPT-6 Luna against the Claude models, 96 matches on six maps, each model on its maker's program and a sign-in; Gemini leads Claude 36 to 12, Luna is level with Haiku and behind the larger models (R30) |

---

## Phase 1: Baseline simulation (Checkpoint 1)

**Status:** Complete. Commit `5a96495` marks the end of Phase 1.

### Goal
A browser-based simulation of large-scale battlefield behavior in which crowd behavior emerges from simple per-unit rules: morale (courage), terrain, and proximity to allies, enemies, and the hero.

### Architecture
TypeScript + Vite + HTML5 Canvas, fully client-side, deployed to GitHub Pages via GitHub Actions.

| Component | File | Responsibility |
|---|---|---|
| Simulation Engine | `src/engine/SimulationEngine.ts` | Behavior rules, courage, combat, movement, wave spawning |
| Pathfinder | `src/engine/Pathfinder.ts` | A* with Manhattan heuristic and binary min-heap |
| Spatial Grid | `src/engine/SpatialGrid.ts` | Spatial partitioning for neighbor queries |
| Berserker Pool | `src/engine/BerserkerPool.ts` | Object pooling for spawned units |
| State Manager | `src/state/StateManager.ts` | Battlefield data, unit map, hero cache |
| Renderer / Minimap | `src/rendering/` | Canvas rendering, off-screen culling, minimap |
| UI Controller / Input | `src/ui/` | Menu, config screen, controls, input handling |

### Implemented features (by week)
| Week | Feature |
|---|---|
| 1 | Core engine skeleton: 150×150 grid, procedural terrain (open, forest, swamp, mountain), camera, unit spawning |
| 2 | A* pathfinding, terrain speed modifiers (1.0 / 0.7 / 0.5 / impassable) |
| 3 | Combat: 2-tile range, 1 s attack interval, simultaneous damage, HP bars |
| 4 | Courage system (wounds, ally/enemy ratio in sight, hero proximity); ESLint + Prettier |
| 5 | Flee (courage < 25, 1.5× speed) and rest (HP < 50, regen 10 HP/s) behavior |
| 6 | Hero task point (right-click), charisma radius and courage bonus |
| 7 | Berserker wave spawning and group patrol behavior |
| 8 | UI: controls, minimap, config screen, camera improvements |
| 9 | Performance: spatial grid partitioning, berserker object pool |
| 10 | Performance: O(1) unit lookup (unit map) and hero reference cache |
| 11 | Performance: A* open list replaced with binary min-heap |
| 12 | Deployment workflow, README, terrain-based sight multipliers, 2000 vs 2000 stress test mode |

### Behavior model
Each unit cycles through `IDLE → ATTACK → FLEE → REST → IDLE`, driven by:
- **Courage** = base + wound penalty (−10 per 20% HP lost) + ratio modifier (+15 if allies > 60%, −15 if < 40%, −30 if < 20%) + hero charisma bonus (if within radius), clamped to 0–100.
- **Sight** is reduced by terrain (forest 0.8, swamp 0.7).

### Known limitations at Checkpoint 1
These became relevant once AI integration was proposed:
- **Asymmetric sides.** Warriors follow a single hero and use courage; berserkers have no courage (skipped in `updateCourage`), no hero, and simply spawn in waves and attack the nearest opponent.
- **Small control surface.** The only steerable input is the hero's task point.
- **Non-deterministic runs.** Map generation and spawning use `Math.random` without a seed, so runs cannot be reproduced exactly. Anything else that draws from `Math.random` changes the run too, see P7.
- **No headless mode or metric export.** Results can only be observed visually.

---

## Phase 2: AI integration

### Motivation
Phase 1 shows that emergent crowd behavior can come from simple per-unit rules. The open question is what happens when **AI decision-makers** steer that crowd at higher levels: can AI models make useful tactical and strategic decisions inside a real-time simulation, and how does decision latency affect the outcome?

A key enabler is the release of **Jev** (2026-09-15). Real-time tactical control needs a model that makes decisions in well under a second; conventional LLMs take several seconds per call, which is too slow for a loop that runs every few seconds. Jev returns typed decisions in 70–500 ms, which makes a fast AI layer realistic for the first time. A slower but more capable LLM can then sit above it for strategic decisions.

This mirrors Kahneman's *System 1 / System 2* distinction: a fast, intuitive decision-maker (Jev) and a slow, deliberate one (LLM). This framing can serve as the conceptual backbone of the thesis.

### Proposed design (from the professor meeting, 2026-09-30)

| Layer | Frequency | Scope | Decision-maker |
|---|---|---|---|
| 1. Algorithmic | Every frame | Individual unit: movement, attack, flee, rest | Existing rule-based system (Phase 1) |
| 2. Tactical | Every 3–5 s | Local surroundings of each hero | **Jev** |
| 3. Strategic | Every 15–30 s | Entire map | **LLM** (Claude / ChatGPT) |

Additional requirements:
- **Symmetric sides:** berserkers work like warriors (own hero, courage, charisma).
- **Agent vs Agent mode:** a separate AI agent controls each side.
- **Two latency modes**, selectable at setup:
  - *Paused (synchronous):* the simulation waits for AI decisions. Fair and reproducible.
  - *Real-time (asynchronous):* the simulation keeps running and decisions apply when they arrive. Latency becomes part of the challenge.

---

## Decision log

Status values: **Proposed** (suggested, not yet decided), **Accepted** (explicitly confirmed by the author), **Rejected**, **Superseded by D#**.

D1–D4 are the professor's proposals from the 2026-09-30 meeting; D5 onwards came up during the follow-up discussion and research.

| ID | Date | Decision | Rationale | Status |
|---|---|---|---|---|
| D1 | 2026-09-30 | Use a three-layer decision system (rules / tactical / strategic) | Each layer works at the speed that fits its decision-maker. See record below | Accepted (2026-10-01) |
| D2 | 2026-09-30 | Make the two sides symmetric | Required for User vs Agent and Agent vs Agent. See record below | Accepted (2026-10-01) |
| D3 | 2026-09-30 | Game modes: Manual, User vs Agent, Agent vs Agent (built in this order) | Each mode builds on the previous one. See record below | Accepted (2026-10-01) |
| D4 | 2026-09-30 | Two AI response modes: Paused and Real-time, chosen at setup; record every AI response time | Compares ideal vs realistic AI timing. See record below | Accepted (2026-10-01) |
| D5 | 2026-10-01 | Maps: one fixed map, a random map, and a "save map" option | Lets any map be replayed for experiments. See record below | Accepted (2026-10-01) |
| D6 | 2026-10-01 | Use Jev for layer 2 (tactical decisions) | Fast enough for a 3–5 s loop; outputs map directly to commands. See record below | Accepted (2026-10-01) |
| D7 | 2026-10-01 | Call AI services through a small proxy, not directly from the browser | Jev blocks browser calls; keeps the API key hidden. See record below | Accepted (2026-10-01) |
| D8 | 2026-10-01 | Host the site and the proxy on Vercel | One platform, free, no server to maintain. See record below | Accepted (2026-10-01) |
| D9 | 2026-10-01 | The AI demo is online (public link), but only the author uses it | Must run online; no other users to plan for. See record below | Accepted (2026-10-01) |
| D10 | 2026-10-01 | LLM layer: Claude Agent SDK during development, Claude API for final experiments | Fastest option without extra cost now; API gives real latency later. See record below | Accepted (2026-10-01) |
| D11 | 2026-10-01 | LLM memory: in-match memory + learning across matches | Lets the LLM improve over time; a measurable thesis result. See record below | Accepted in principle: research first, build if feasible. In-match memory is built (the session, D10); learning across matches is dropped (2026-12-08, see D49) |
| D12 | 2026-10-01 | Add objectives: a base for each side + 2–3 control points | Without objectives the only strategy is "group up and attack". See record below | Superseded by D30 (2026-10-03) |
| D13 | 2026-10-01 | AI commands heroes only; each side has 2–3 heroes | Keeps the Phase 1 charisma mechanic; heroes allow the army to split. See record below | Accepted (2026-10-01) |
| D14 | 2026-10-01 | Command set: move, hold, retreat, attack, flank left/right, attack a target, continue LLM order. Commands never change courage | Rich enough for real tactics; courage stays an independent system. See record below | Superseded by D20 (2026-10-02) |
| D15 | 2026-10-01 | LLM and Jev both command heroes (latest command wins); each knows the other's latest decision | Two independent algorithms that do not blindly override each other. See record below. Narrowed by D69: a restated LLM order does not take over an order of the tactical layer's that carries the same LLM order out | Accepted (2026-10-01) |
| D16 | 2026-10-01 | Input scope: LLM reads the whole map, Jev reads only each hero's surroundings | Small input keeps Jev fast. See record below. Jev also sees its side's other heroes (D54) | Accepted (2026-10-01); Jev's surroundings widened to 40 tiles by D60 (2026-10-22) |
| D17 | 2026-10-01 | Locations are given as a sector grid (e.g. 10×10, A1–J10) | Works without fixed landmarks; fits Jev's option limit. See record below | Accepted (2026-10-01) |
| D18 | 2026-10-02 | Heroes move at their group's speed, and have a survival reflex (rule layer) | Stops heroes from running ahead alone and dying, which the AI layers are too slow to prevent. See record below | Accepted (2026-10-02); reflex part superseded by D34 (2026-10-03); reflex conditions and hero rest amended by D45 (2026-10-11); amended by D47 (2026-10-13) |
| D19 | 2026-10-02 | Keep the Phase 1 game as "Classic"; add a symmetric "Battle" mode with equal stats on both sides | Nothing that works is lost; equal stats keep AI comparisons fair. See record below | Accepted (2026-10-02) |
| D20 | 2026-10-02 | Revised command set: move to a sector, hold, retreat, attack, attack an enemy hero, continue the LLM's order; all commands go through one command interface | Flanking has no effect in this simulation (no facing or direction). One entry point for user, Jev and LLM. See record below. Attack narrowed to enemies in the hero's sight (D55) | Accepted (2026-10-02) |
| D21 | 2026-10-02 | Jev layer, first version: what Jev sees, which options it gets, how often it is asked, and what happens on low confidence or errors | See record below | Superseded by D26 (2026-10-03) |
| D22 | 2026-10-02 | LLM layer, first version: report format, reply format, interval, model, and the opponent options (Rules / Jev / LLM / Jev + LLM) | See record below | Superseded by D26 (2026-10-03) |
| D23 | 2026-10-02 | Win condition (Battle mode): the side whose units (heroes and soldiers) all die first loses | Simple and unambiguous; every test match ended. See record below | Accepted (2026-10-02) |
| D24 | 2026-10-02 | Code organization: split the engine into sibling modules, a CLAUDE.md per folder with a root CLAUDE.md for architecture and rules, Prettier and lint clean-up; tests stay outside the repository (the tests moved into the repository on 2026-12-05, D72) | Keeps the code readable and the design rules explicit as the AI layers grow. See record below | Accepted (2026-10-02) |
| D25 | 2026-10-02 | Unit sprites come from the Ninja Adventure asset pack (CC0) | Free for a public repo, top-down 16×16 with walk and attack animations. See record below and R4 | Accepted (2026-10-02) |
| D26 | 2026-10-03 | AI inputs v2: complete rulebook for both layers built from the engine's constants, computed summaries instead of raw data, stance and plan memory for the LLM, sub-sector targets, Jev assessments reported to the LLM | Applies R5; fixes the missing rules and repeated decisions seen in the first LLM vs LLM match. See record below | Accepted (2026-10-03) |
| D27 | 2026-10-03 | Fighting and breaking off: heroes fight what they meet on a move; a different order during a fight breaks off until clear of enemies; repeated orders change nothing | Orders like retreat were ignored while a hero was fighting. See record below | Accepted (2026-10-03) |
| D28 | 2026-10-03 | Stray soldiers walk back to their side's nearest hero (attack if no heroes are left); new `regroup` order; strays reported to both AI layers as clusters. No time limit: objectives (D12) will create the pressure to act | Leaderless soldiers stood still forever and some matches never ended; the AI had no way to gather scattered soldiers. See record below | Accepted (2026-10-03); walking back superseded by D35, "no time limit" superseded by D33 (2026-10-03) |
| D29 | 2026-10-03 | LLM model selectable per side in the Battle menu: Haiku / Sonnet / Opus | Testing and a possible model comparison in the thesis. See record below | Accepted (2026-10-03); the models are pinned to one generation by D44 (2026-10-10) |
| D30 | 2026-10-03 | Battle objectives as selectable modes: Elimination, Control A-B (majority near a point scores 1 point/s, 300 s match), Base (passive base with 3000 HP); new orders move A/B and attack_base; rulebook and reports per mode | Gives the AI a reason to act instead of waiting (see D28). See record below. Control: equal points are a draw, HP no longer breaks a tie (D55). Control: 8-minute match, a point taken after 3 s of majority (D58) | Accepted (2026-10-03) |
| D31 | 2026-10-03 | Speed up neighbor queries with an algorithm that gives exactly the same results (finer grid, per-cell faction counts, ring search for the nearest enemy) | Fixes the FPS collapse in dense clusters (P2, R6) without changing any rule; update frequency and approximations were rejected because they change the model. See record below | Accepted (2026-10-03). Numbered D27 on branch `perf/neighbor-queries` until 2026-10-03; renumbered because `phase2/symmetry` uses D27 for another decision |
| D32 | 2026-10-03 | Pathfinding skips A* when the target lies in a different walkable region than the start (regions labeled once per map) | Fixes the stress-mode drop to ~1 FPS (P3, R8). A* returns "no path" in that case anyway, so results are identical. See record below | Accepted (2026-10-03) |
| D33 | 2026-10-03 | Elimination and Base matches end after 500 s; the side with more total HP left wins (Control keeps 300 s and points). Time left is shown to both AI layers | 8 of 10 rule-vs-rule elimination matches never ended (both sides idle); experiments need every match to end. See record below | Accepted (2026-10-03) |
| D34 | 2026-10-03 | Hero survival reflex v2: the hero flees straight away from enemies (not home) until none is in sight; a different order from the user, Jev or the LLM ends the flight; rule-based heroes rest after a flight until their HP is full | Heroes ran back almost to their start position; the AI could not stop a flight. Fewest hero deaths of the variants tested (R9). See record below | Accepted (2026-10-03); when a hurt hero flees and hero rest amended by D45 (2026-10-11); amended by D47 (2026-10-13) |
| D35 | 2026-10-03 | Stray soldiers stay where they are (and fight enemies in their sight) until a hero collects them with `regroup`; only a side with no heroes left attacks the nearest enemy | Soldiers walking after their hero on their own broke the rule that soldiers follow a hero only within its sight. See record below | Accepted (2026-10-03); "a side with no heroes left attacks the nearest enemy" superseded by D42 (2026-10-10) |
| D36 | 2026-10-03 | Battle mode: soldiers spawn at random tiles in their side's area (within 20 columns of the heroes' column, full map height) instead of around the heroes | Collecting soldiers becomes part of the game for the heroes and the AI (D35). See record below | Accepted (2026-10-03) |
| D37 | 2026-10-04 | For now, the online demo reaches both AI layers through a tunnel (ngrok or Cloudflare Tunnel) to the author's computer running `npm run dev`: Jev through the local proxy, the LLM through the Agent SDK on the author's subscription. Claude API on Vercel stays the plan for final experiments | No API key or extra hosting needed yet; the static demo (GitHub Pages) cannot run server code. See record below | Accepted (2026-10-04) |
| D38 | 2026-10-10 | Battle sides are commanded by the user/rules, the LLM alone, or the LLM with Jev as its tactical layer; Jev alone is no longer offered | Jev sees only each hero's surroundings (D16), so it cannot plan for a side by itself; the experiment conditions become Rules / LLM / LLM + Jev | Accepted (2026-10-10) |
| D39 | 2026-10-10 | A retreat order falls back away from the enemies near the hero (scan 20 tiles) as far as the hero walks until Jev's next decision is in effect (`RETREAT_SECONDS` = 5 s: one 4 s interval plus about 1 s for Jev's answer; about 10 tiles), worked out when the order is given, instead of walking to the start position. A retreat repeated once the hero has reached its point falls back further (before, a repeated retreat changed nothing and the hero stood at its point while the enemies came; seen live). First accepted as 12 tiles, then 4 s (8 tiles); amended the same day | The start position is often more than 100 tiles away, so a retreat took the hero out of the battle for a long time when a short step back was enough. 12 tiles took about 6 s: the enemies followed and the fight resumed before Jev's next decision (author's observation), so the retreat now ends when Jev's next decision takes effect (the author added Jev's answer time to the interval); the rulebook tells the LLM to give retreat again to fall back further. Rule heroes do not use retreat, so rule-only battles are unchanged | Accepted (2026-10-10), amended (2026-10-10) |
| D40 | 2026-10-10 | The regroup order is described to both layers as collecting stray groups one after another until none is left | It already did so (the target is re-evaluated as groups join, checked: 15 → 10 → 5 → 0 strays with one order); the texts said "the nearest group" | Accepted (2026-10-10) |
| D41 | 2026-10-10 | Every LLM order carries a short reason (what it is for, what would make it pointless). The reason travels with the order to Jev (state, "continue the commander's order" option, "does the order still fit" question), whose role is now to follow an order while its reason holds and to choose otherwise when it does not; it is logged with the decision and shown per hero in the side AI panel with the hero's current order and its source (first on the hero card, moved the same day: too narrow) | Jev saw only the order, not its purpose, so it could break a plan (e.g. stop to fight on a run to the base). Extends D15 | Accepted (2026-10-10); reason example changed and an optional fallback added by D60 (2026-10-22) |
| D42 | 2026-10-10 | Soldiers of a side with no heroes left stay where they are like any stray (and fight enemies in their sight) instead of all walking to the nearest enemy; the time limit ends the match (D33) | In a 572 vs 572 LLM match (2026-10-10) the west lost its three heroes at 3:54 and hundreds of idle strays across the map started walking one by one toward the enemy, reaching the fight in a trickle (about 5 deaths per second, one at a time). The march was added (D28, D35) so that matches could end; D33's time limit now does that. Rulebook updated | Accepted (2026-10-10) |
| D43 | 2026-10-10 | The rulebook gives the AI layers only the game's mechanics, never strategy advice (e.g. no "collect your soldiers and attack together"); the AI has to draw such conclusions itself | The experiments measure the AI's own tactical judgement; advice from us would measure our tactics instead. Discussed after the strays analysis (D42); applied again in D56 and in D67 (the stance's switch conditions, left from D26, removed on 2026-12-05) | Accepted (2026-10-10) |
| D44 | 2026-10-10 | The menu's Haiku / Sonnet / Opus run pinned model ids of one generation: `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5` (`MODEL_IDS` in `server/llmPlugin.ts`, since 2026-11-21 `server/claudeSession.ts`), not the Claude CLI's aliases | The CLI's "haiku" ran Haiku 4.5, an older generation, 35–70 s per answer (P8); a model comparison (D29, Q11) must compare sizes of one generation, and an alias can change without notice, so a run would not be reproducible | Accepted (2026-10-10) |
| D45 | 2026-10-11 | Battle mode: (1) a hurt hero (HP below 50%) flees only when more enemies than allies are in its sight; hurt alone no longer triggers the survival reflex (the 2:1 rule with at least 5 enemies stays). (2) A hero below 100 HP (half its HP) rests whenever it stands still with no enemy in sight, and a hero of the user, Jev or the LLM stops resting as soon as an order sends it somewhere, so orders never wait for a rest (soldiers and classic mode unchanged). Rulebook updated | In the author's live control match of 2026-10-10 a hero at 30% HP fled from 1 enemy with 6 allies around it (and from 4 enemies with 14 allies), and a hero hit down to 40% never healed (rest started below 50 HP, a quarter of a hero's HP), so for the last 4 minutes it ran from every enemy it saw: twice it left point B, and in one 30 s stretch the enemy held both points (+47 points against +3; the match was lost by 8). Amends D18/D34 | Accepted (2026-10-11); amended by D47 (2026-10-13) |
| D46 | 2026-10-11 | The rulebook tells both AI layers how units engage: soldiers leave their hero's way to fight any enemy within their sight and follow the hero again when none is left; a hero keeps walking to its target whatever its order and fights only enemies within 2 tiles, so it can walk past its fighting soldiers into the enemy | A mechanic that changes the battle a lot and was not stated (D43: mechanics, not advice); found while analysing heroes that ended up in the middle of fights | Accepted (2026-10-11) |
| D47 | 2026-10-13 | Hero survival reflex v3 (battle mode): (1) below 25% HP a hero flees whenever an enemy is in its sight, whatever the number of allies, and no order ends that flight; (2) an order that ends a flight turns the reflex off for at most one Jev interval plus its answer time (5 s), not until no enemy is in sight | Heroes died where they should have fled (author's live tests). Probe `tests/smoke/out/probe-nofllee.ts` (outside the repository): at 60 and 30 HP with as many allies as enemies the hero did not flee and died in 0.6 and 0.1 s (D45 needs more enemies than allies); a 200 HP hero outnumbered 6 to 2 survived by fleeing, but with a Jev order every 4 s the reflex stayed off and it died at 14.8 s (D18: off until the sight is clear, which never happens in a fight). Standard fix for flee/resume switching: hysteresis and a minimum dwell (see R12). Amends D18, D34, D45 | Accepted (2026-10-13) |
| D48 | 2026-10-13 | Heroes stay behind their soldiers when enemies are near, so the soldiers go in front: carried out by the rule layer. Settled 2026-10-17: with enemies in its sight and any order except attack, attack_hero, attack_base and retreat, a hero stands 3.5 tiles behind the middle of its soldiers on the side away from the enemies' middle (it keeps there 3 s after the last enemy left its sight; not with fewer than 3 soldiers near), while its soldiers go on to the order's place; a new order "lead" sends the soldiers at the nearest enemy with the hero behind, and "attack" keeps the hero in front. The AI layers choose lead or attack; rule heroes keep attack | Soldiers leave their hero's way to fight (D46) while the hero walked on into the enemy and died in seconds in big battles. RTS bots and game squad AI leave unit control to scripts (R13); the hero "hides" behind its own army (Reynolds' hide behaviour) and the group follows the order's point like the "virtual leader" of squad formations (R18). Measured: 40 soldiers against 90, the hero lost no HP with lead and died with attack (`tests/smoke/lead.ts`); rule heroes, classic and stress unchanged. The choice between lead and attack is the AI's, so experiments can measure whether it commits its hero when a small fight can be won. The author's idea of teaching the LLM this as a strategy conflicts with D43, so it is an order, not advice | Accepted (2026-10-17) |
| D49 | 2026-10-13 | Cross-match memory for the LLM (builds D11): after each match the LLM gets a short summary of the match and rewrites its own lessons file, one per model (and per objective), at most ~10 items; the file is added to its next match's prompt, its version is written to the match log, and memory can be switched off, giving the experiment conditions "LLM with memory" and "LLM without memory" | Cheapest form of learning: no training, one extra LLM call per match; lessons come from the LLM, not from us, so D43 holds; same idea as Reflexion, Voyager's skill library and SEMA's cross-episode analysis (R13). Risks: lessons tied to one map or opponent (Q15), prompt growth. Needs the headless experiment runner (Q11) to measure | Rejected (2026-12-08, the author: there is no time left for it; never built) |
| D50 | 2026-10-13 | LLM report interval 15 s instead of 20 s | Fresher strategic orders. Measured answer times in the author's logs of 2026-10-10 (real time): Sonnet mean 3.3–3.9 s, Opus 8.9–10.3 s (longest 22.8 s; 4 skipped requests in one match at 20 s); Haiku 5.5 not measured yet (author: about 12 s). Cost: about 33% more LLM requests, and more skipped requests when an answer takes over 15 s (Q7). Changes the interval of D1/D26 | Accepted (2026-10-16) |
| D51 | 2026-10-14 | Race two decision models as the tactical layer: Jev (TypeSafe) and SubQ Snap (Subquadratic) become two experiment conditions, "LLM + Jev" and "LLM + Snap". First a shadow comparison: the Jev requests saved in match logs are sent unchanged to Snap and the two models' choices, agreement, probabilities and latency are compared (no effect on any match); then a menu choice of the tactical model. Both get the same option names and descriptions | Snap claims to beat Jev on its own benchmarks, while Jev leads an independent comparison of 23 decision models; only our own task can settle it, and comparing decision models in a real-time game is a thesis contribution (R14). Snap's API has Jev's request format (same `/v1/systemone` path, `state`, `questions`, `noul`/`choice`/`score`), so the work is small: options' what/not_for become one text, at most 16 questions per request. Not replacing Jev (no evidence for our task, it would change a condition mid-thesis); not asking both on every decision (latency of the slower one, unclear who decided) | Accepted (2026-10-14) |
| D52 | 2026-10-14 | The thesis will also compare LLMs of different companies (e.g. Gemini, Claude, GPT) as the strategic layer, through OpenRouter: one key and one API for every model, and in that experiment every compared model, Claude included, goes through the same OpenRouter path. The main experiments stay on Claude through the Agent SDK and the author's subscription (D44); Jev and SubQ Snap keep their own accounts (D51) | One harness for all models keeps the comparison fair (prompts and harness change results strongly, R13); one key instead of an account per company. Cost: OpenRouter bills per token (author's logs at API prices: Sonnet about $0.75–0.80 and Opus $1.0–2.5 per side per match of 10–21 answers; a full 500 s match is about 25 answers), so the experiment needs a budget (models, number of matches) before it runs. The API is stateless, unlike the persistent Agent SDK session: the history must be resent or summarised (Q16). See R15 | Accepted (2026-10-14) |
| D53 | 2026-10-17 | Battle mode: units take up room. Units closer than 0.9 tiles push each other apart (at most 2 tiles/s, a soldier's walking speed), never into a mountain buffer or another walkable region; a hero is not pushed by its own soldiers, which give way; soldiers stop around a standing hero within a radius that grows with the group. A cap on attackers per target ("attack slots") and a shorter combat range stay as alternatives if heroes still die too fast | Units stacked on one tile and nearly a whole army could hit one unit, so melee followed a law steeper than Lanchester's square law: 700 soldiers beat 500 losing 79 (square law: 210; linear law of melee: 500). With separation: 340 lost, at most 26–28 attackers on one unit, 2.5 ms per engine step at 1000 vs 1000 (`tests/smoke/CASES.md` 14.x). A physical rule (units take up room) was preferred to an abstract cap. See R17. Extended by D59 (a weaker push while marching) | Accepted (2026-10-17) |
| D54 | 2026-10-18 | Jev and SubQ Snap see the other heroes of their side (distance, direction, sub-sector, HP, soldiers, enemies within 15 tiles of each) and get an option per ally more than 8 tiles away: step about 10 tiles toward it along its path (`approach_hero_<n>`), not offered when it cannot be reached. The LLM gets no "join" order: when it wants heroes together it gives a move with that reason, and the tactical layer carries it out step by step | In the author's tests the LLM sent a hero to support another as a fixed sector; the other hero moved and the first waited far away, and Jev could not help because it did not know where its allies were. A short step with a look at the surroundings every 4 s is safer than one long walk, and at 2 tiles/s a 10-tile step lasts longer than one Jev interval, so the hero moves without stopping. An LLM "join" order was left out so the AI is not made to merge its armies by an easier order. Extends D16 (Jev sees what its decision needs). Probes and `tests/smoke/approach.ts` | Accepted (2026-10-18) |
| D55 | 2026-10-18 | (1) attack and lead go for the nearest enemy within the hero's sight (15 tiles, less in forest and swamp), no longer the nearest enemy anywhere on the map; once a hero has gone for an enemy it keeps after it until it dies or is more than 30 tiles away (also out of sight: behind its soldiers, in a forest, around a mountain); with no such enemy the hero stays. (2) Control mode is decided on whole points alone at the time limit; equal points are a draw and HP no longer breaks a tie | (1) The LLM used attack to take a point and its hero chased retreating enemies away from it; a hero cannot see enemies 80 tiles away, and moving to a far place is what move is for. The lock came from edge-case probes: without it a lead hero lost its target as it stepped behind its soldiers, and a hero at a forest edge stopped (`tests/smoke/sight.ts`, 48 checks). (2) In two of the author's matches (2026-10-18) the losing LLM stopped trying and gave "HP tie-break" or "widen the HP lead" as its reason although the points were far apart; a points-only rule leaves no such goal. Scores are compared as the whole points shown, so a match is never won by a fraction the scoreboard does not show. Changes D20's attack and D30's control result | Accepted (2026-10-18) |
| D56 | 2026-10-18 | The rulebook states two more facts in every mode: only the result counts (a loss by a small margin is the same loss as one by a large margin), and a bigger force does not always win a fight (soldiers whose courage falls flee, so wounds, being outnumbered where they stand and losing their hero's charisma can break a larger group). A sentence telling a losing side to take risks was rejected | In a match of 2026-10-18 the LLM 50 points behind with 75 s left chose to "limit the loss" and retake the empty point B, which kept the gap fixed and made the loss certain, instead of attacking A (292 against 301 units), its only way to win; the points-only rule (D55) was already in its rulebook. Both sentences describe the game; "take risks" would be strategy advice, which D43 excludes, and the experiments would then measure our advice | Accepted (2026-10-18) |
| D57 | 2026-10-18 | Battle mode, soldiers' flight: (1) a rout: a fleeing soldier keeps fleeing until no enemy is in its sight, and turns back earlier only when one of its heroes is within its charisma radius (10 tiles) and its courage is back to 40 (it used to stop as soon as courage rose above 25); (2) a fleeing soldier whose way straight away from the nearest enemy is blocked by a mountain or the map's edge, even turning up to 45 degrees, fights the nearest enemy instead. The courage formula and the flee threshold (25) are unchanged; classic mode keeps the Phase 1 rule (D19) | Soldiers flipped between fleeing and fighting many times a second at the threshold: one step back into their own ranks raised courage above 25, they turned back and fled again (35 flee entries per fleeing soldier, 97% within 3 s of the last, 0.2 s flights), so they never rested. Hysteresis 25/40 with a 3 s minimum, a stepless formula and distance-weighted counts were measured too; the rout gave the fewest flips (3–6.6 per soldier, 1.4–1.8 s flights, resting 36 → 264 unit-s in a big battle) and turns back at once when a hero comes (the 3 s minimum delayed it up to 1.9 s). Cornered soldiers stood and were cut down; with (2) 6–9 of 30 died fleeing instead of 25–29. Outcome changes over 320 seeded matches were within the simulation's chaos (R19). Turning 90 degrees was not kept as a flight: it does not get the soldier away from the enemy | Accepted (2026-10-20) |
| D58 | 2026-10-18 | Control mode: a match lasts 8 minutes (480 s, was 300 s), and a side takes a point only after it has had the majority near it for 3 seconds in a row; it then scores while it keeps the majority, and a tie or the other side's majority ends the hold at once. The AI layers are told when a point is being taken | The author's choice after test matches: 5 minutes left too little time for strategies to play out, and a point changed hands with every unit that stepped in or out. The rulebook takes both numbers from the constants (D26). Changes D30 | Accepted (2026-10-20) |
| D59 | 2026-10-22 | Battle mode: a unit walking with no enemy within 20 tiles pushes and is pushed by its own side at a tenth of the usual strength (extends D53); standing units, and units with an enemy within 20 tiles, push as before. The rulebook no longer says that units take up room | In a test of 3 heroes with 600 soldiers marching through a gap in a rough mountain wall spanning the map (8-tile gap, 4-tile gap, 30-tile canyon), 281–350 soldiers got through in 3 minutes: the rest jammed in front of the gap and stopped as strays once their hero was out of sight. With a tenth of the push 592–595 got through, with a fifth 548–594, with half 360–486; with no push at all up to 250 soldiers stood on one tile while marching. Battles that start from a march lose the same (700 vs 500: 343–352 lost, 349 before). The sentence about room gave the AI nothing to decide with. Soldiers walking on to their order's point with no hero in sight was measured and rejected by the author as too big a change; armies splitting around a mountain are left to the AI's judgement (`tests/smoke/CASES.md` 19.x) | Accepted (2026-10-22) |
| D60 | 2026-10-22 | The tactical layer (Jev and SubQ Snap) gets a wider view and options for the LLM's plan, and the LLM richer orders: (1) Jev/Snap see, besides the fight within 15 tiles, the enemy groups within 40 tiles (heroes standing within 8 tiles of each other counted as one army, with force ratio against the hero's army and movement since the last decision, never the enemy's orders), the way ahead to the hero's point and the enemy groups near it, and our strays up to 40 tiles (was 25), as computed lines, not a bigger map; (2) move orders can carry via points, walked in order by the hero and so by its soldiers (they follow its task point); (3) new tactical options `continue_around` (the LLM's move by a way that keeps 12 tiles from enemy units, computed by code with a pathfinder cost near enemies, offered only when it at least halves the part of the next 40 tiles near enemies) and `regroup_short` (collect one stray group, then follow the LLM's order again); (4) the LLM may give a move up to 3 `via` places and any order a `fallback` {when, do: retreat / regroup / hold}, a hint the tactical layer reads and judges, never run by code; a bad one refuses the order. The rulebook's reason example no longer says "pointless if A is already ours" | Jev chose `continue_llm` in 81% of 1,344 decisions in the author's control matches of 2026-10-18 and did little tactical work: it saw only 15 tiles (3% of the map, about one decision before a fight), not the way its hero walks (the pathfinder ignores enemies) and had no option to go around enemies or to collect one group and return. Conditional orders run by code (the author's first idea) were rejected by the author: the LLM would add "flee if a bigger army comes" everywhere and break the simulation; that judgement belongs to the tactical layer (D1). 40 tiles: armies close in at about 4 tiles/s, so a group seen at 40 tiles is about two 4-s decisions from a fight; lists instead of a bigger map because language models read relations better than grids (R11). Orders of the enemy are not given (D16, fairness in Agent vs Agent). Measured (fake AIs only, `tests/smoke/CASES.md` 20.x): against a 48-soldier block on the way, 60 of 60 soldiers arrived with their hero around it, against 45 alive and 17 with the hero on the direct way; a via point lets an army take a farther gap in a wall; one stray group collected in 6 s, then the LLM's order; Jev/Snap requests +3% (22.7 to 23.3 KB), built in 2–7 ms at 1,000 per side; whole matches against random and broken answers ran without errors; simulation results identical (`same.ts`). The LLM's reports are unchanged; whether Jev and Snap use the new options well is not measured yet (live tests by the author) | Accepted (2026-10-22) |
| D61 | 2026-11-21 | Strategic-layer LLMs are reached through the user's own computer instead of an API key paid by the project: a local bridge (today the dev server's `/api/llm`) with one adapter for any OpenAI-compatible chat server (a model `local:<name>`: Ollama, LM Studio, llama.cpp, or a hosted API with the user's own key) and, planned, one for subscription command-line tools (Claude Code as today, Codex CLI, Gemini CLI). The public demo would then be usable by anyone who connects their own model; the tactical layer (Jev, SubQ Snap) would be offered through a rate-limited proxy with the author's key. The OpenRouter path (D52) stays in the code | Paying per token for every visitor and for a cross-company comparison is not affordable: about $0.87 per side per 5-minute match for Sonnet at API prices (measured), an estimated $5–15 per side for an 8-minute match through OpenRouter as it sends the history today, while Jev and Snap together cost about $0.20 over 300–400 matches (R20). Rejected: a hosted key paid by the author (cost), OpenRouter for all experiments (cost, D52), MCP (the model would call the game when it chooses, while the game must ask every 15 s, D50), the tunnel alone (D37: only the author's computer). Consequences: a comparison across tools measures model plus harness (R13), and local open models are weaker than frontier models. The layer does not depend on the provider, so a paid public version with a hosted key would be a configuration change, not a redesign (future work). Built so far (branch `feature/local-llm`, fake servers only): the OpenAI-compatible adapter; not yet run against a real local model, and no command-line tool besides Claude Code has been tried, so whether answers fit the 15 s interval is unmeasured | Accepted (2026-11-22); made concrete by D63 and D64 |
| D62 | 2026-11-22 | The user as the supreme commander above the heroes: instead of ordering heroes by hand, the user writes directives in plain language (e.g. "play only for point B", "attack B once 300 soldiers are gathered") that are added to the LLM's next reports, and the LLM turns them into orders | Considered by the author and dropped: outside the thesis's scope (a new control mode and a new experimental condition next to "user orders heroes" and "LLM alone"), and the LLM may hallucinate or not follow a directive, e.g. miscount a condition such as "300 soldiers". It would have fitted the architecture (the directive in the report, orders still through the command interface, D20; an empty directive leaving the prompts unchanged, D43). Not built | Rejected (2026-11-22) |
| D63 | 2026-11-22 | How a visitor of the published site gets an LLM, in two ways. The main one: "Connect with OpenRouter" (OAuth PKCE in the browser): the visitor allows a key of their own OpenRouter account and the browser asks OpenRouter directly, sending the rulebook and the last 3 turns; the key lives in the page's memory only and is gone after a reload. The second one, for people with models or tools on their own computer: the AI bridge, a small program started with one command (`npx <site>/ai-bridge.tgz`) that serves the LLM endpoint on 127.0.0.1, opens the published site connected to it and answers only that site. A paid plan on the project's own account is not built (R20) | The project pays nothing and a visitor installs nothing for the main way; one command covers the rest (D61). The visitor's own key in their own browser is an exception to D7, which is about the project's keys: those still never reach the browser. Rejected on the way: serving the game from the bridge on localhost (the author: it feels like running a clone, not like connecting to the site), the author's second computer as a public server (capacity, uptime, and his subscription may not serve other people), a relay server to avoid the browser's permission question (all traffic through us for one click). Chrome asks once whether the site may reach the computer (Local Network Access); that cannot be avoided for an https page calling a local program. Tested with fake services only: no real OpenRouter sign-in, bridge round or permission prompt has been run yet | Accepted (2026-11-22) |
| D64 | 2026-11-22 | The form in which each provider's model is asked: a session where the provider has one, a request per decision otherwise. Claude: the Agent SDK session (as since D10; on the bridge with the Claude Code sign-in of the person running it, or an API key). OpenAI: Codex as a session, one thread per side and match. Google: the Gemini API's Interactions API, the conversation kept on Google's servers, with an API key. Local models (Ollama and other OpenAI-compatible servers) and the browser's OpenRouter path: a request per decision carrying the rulebook, the last 3 turns and the new report. A command of the user's own (`cli:<name>`) likewise | The author's decision after R21: use each company's own session tool as Claude's is used, and keep local models within their small context windows. Consequences: the providers are not asked in the same form, so a comparison across companies measures model plus the provider's session tool (R13, R21), and a fair comparison would need one form for all (Q18 stays open for the experiments). `claude -p`, Gemini CLI and Codex's SDK package were considered and not used: Claude already has the SDK session; Gemini CLI's terms restrict third-party use and it stopped serving personal accounts; the SDK package downloads its own copy of Codex. Anthropic's documentation says third-party developers may not offer claude.ai sign-in for their products without approval: the bridge uses the sign-in of the person running it on their own computer, noted in the README as their own judgement. Codex and Gemini were tested against fakes only (the author has no accounts) | Accepted (2026-11-22) |
| D65 | 2026-11-22 | A fixed simulation time step in both modes: the simulation always advances by 1/60 s; real frame time (at most 0.1 s per frame) times the speed setting goes into an accumulator and whole steps are taken from it, at most 12 per frame, time owed beyond that dropped. The speed setting changes how many steps a frame runs, never their size. The match end is judged at the end of the step, so a match ends exactly at its time limit. Headless tests take the same steps as the browser | Resolves P9: with the variable step the same seed played a different match at another speed or frame rate (6 rule matches: 529 losses at 1x, 925 at 4x, 703 at 4x with slow frames; a 60 s duel 60 / 57 / 50 hits). After: 529 at every speed and frame rate, seed by seed, and 60 hits everywhere (`tests/smoke/timestep.ts`, CASES 34). The standard game-loop practice (Fiedler, "Fix Your Timestep"). Classic mode (D19) now means Phase 1's rules at a fixed 1/60 s step, which is what Phase 1 did on a 60 Hz screen at 1x; no classic rule changed (see P10). The test bases for the battlefield hash and the drawing log were renewed once; with the old test step the new code still reproduces the old ones except the end time of two matches. Not built: drawing between steps (interpolation), so a 120/144 Hz screen may show uneven motion. A browser match is still not reproducible by seed (the browser's random generator cannot be seeded; real-time AI answers arrive at different times): that is for the experiment runner | Accepted (2026-11-22) |
| D66 | 2026-11-22 | Out of the thesis scope, an exploratory side interest: a model of our own, trained by reinforcement learning, that sits directly on the rule layer and takes both the tactical role (Jev / SubQ Snap) and the strategic role (the LLM) for a side. One policy network orders all the side's heroes through the command interface (D20) with the same command set those two layers have. It is given what they are given and nothing more, as numbers instead of text, at their rhythm: a hero's surroundings every ~4 s, the whole-map report every ~15 s (D50), the last report kept in between; the rulebook's text is not given (the model learns the rules by playing). Training: headless matches against the rule heroes, then against its own earlier versions (self-play), sides alternated (P11); SubQ Snap and Claude Opus only as opponents in the final comparison, not in training | The user's curiosity with the project near its end and time left over; not a planned thesis deliverable and nothing in the thesis depends on it. **Built and closed as it stands (2026-12-05, the author: accept it as it is, no further training).** Built as two networks that learn together with the division of work of the two layers: a planner that gives each hero a plan after every report (15 s) and a tactician that chooses each hero's order every 4 s, "follow the plan" or another order; PPO, the first updates as lessons from a hand-written commander, random maps, 12 battles at once on one computer (`ml/`, `src/ai/trained/`; Match setup's Trained, the experiment runner's `"commander": "trained"`). Trained against the rule heroes only. Control: 8,436 matches (703 updates, 100 min), 99% of the last 200 training matches won; base: 16,120 matches (650 updates, 169 min), 93% at the copy kept and 82–93% over the run. Against the rule heroes in the experiment runner (random maps, sides swapped): control 38 of 40, base 38 of 40. Elimination: no model; the first run fell to ~4%, later ones stayed at 57–62%. Further training brought no gain over these two models on 80 held-out matches each (40 maps, both sides): more of the same, self-play against a pool of its own earlier copies, bolder learning settings, a small helper reward for gathering soldiers; the bolder runs were worse (control 68–71 of 80 against the rules, 25–55 and 27–53 against the kept model). Seen by the author in its play: it repeats a move that ends in the automatic retreat, does not go around, and does not gather soldiers after a lost fight. Not done: a match against Snap or Opus with the real models (a trained side and an AI side together was played against a fake AI server only), so nothing is known about how it compares with the LLM layers. A reading, not measured: tens of thousands of matches on one computer are a small scale for this method. Known from the first discussion, unverified: playing matches trains none of the existing models (their weights are fixed), so the learner is a new one; reinforcement learning needs far more matches than 1,000 (tens of thousands or more, an estimate), which only the rule heroes and self-play can supply at no cost; no result against Snap or Opus is promised. Courage stays the engine's (D14); the model sees the whole map because it also holds the strategic role (D16) | Accepted as an exploration, closed (2026-12-05) |
| D67 | 2026-12-05 | The rulebook's STANCE block no longer says when to change stance or what a stance should do. Until now it read: aggressive, switch to defensive when the army's total HP falls below 70% of the enemy's; defensive, switch to aggressive above 120% or after 60 s of enemy passivity; regroup after heavy losses. It is now one sentence: the stance (aggressive, defensive or regroup) is the LLM's own name for what its plan does; it changes nothing in the game, is logged, and is shown back to the LLM in its next report | The switch conditions and the descriptions ("seek battle", "hold good ground") were strategy advice left from D26 and contradicted D43 and D56: with them a good result could be our thresholds, not the model's judgement. The engine never read the stance. The author had taken the logged stance for the LLM's own decision and did not know the conditions existed. Options: (a) keep the block and record it as a deliberate exception to D43: rejected, the experiments are meant to measure the model's own judgement; (b) remove the stance from the reply altogether: not chosen, the reply's order situation → change → stance → plan → orders (R5, D26) and the report's "your previous decision" use it, and as a label it advises nothing; (c) keep the label, remove every condition and description: chosen. Done before any experiment match: every AI match before 2026-12-05 was played with the old rulebook and counts as development data, not as a result | Accepted (2026-12-05) |
| D68 | 2026-12-05 | The option list the tactical layer (Jev or Snap) gets for a hero starts one option later with every request and every hero, the first options moved to the end; each decision records where its choice stood and how many options there were. The turn is a count (requests so far plus the hero's number), not a random draw | Decision models lean toward the option listed first (the vendor's own note, R11; R12), and "keep following the commander's order" was always first when the LLM had given an order. So the share of decisions in which the tactical layer followed the LLM (D60's analysis of the October logs) could not be told from that lean, and Experiment 1 (D71) measures exactly what the tactical layer adds. Options: (a) leave it and state the confound: rejected, it is the experiment's main measurement; (b) move "follow the commander's order" to a fixed place that is not the first: rejected, the lean then favours whatever stands first instead; (c) remove that option: rejected, every tactical answer would then replace the LLM's order; (d) turn the list: chosen. Over a match each option stands in each place about equally often, and the logged position lets the lean be measured afterwards (R12's proposal). A count instead of a random draw keeps a paused match reproducible from its answers (D65, R22) and keeps the AI layers off the simulation's random numbers | Accepted (2026-12-05) |
| D69 | 2026-12-05 | The LLM restating its order no longer takes a hero off the tactical layer's way of carrying that same order out: the way around enemies to the order's point (`continue_around`) and one stray group collected before going on with the order (`regroup_short`), both from D60. The restatement then changes only the order's reason and fallback. A restatement while the tactical layer runs an order of its own (hold, retreat, attack, a step) still takes over, and so does every changed LLM order (D15) | The LLM restates its orders with every report (every 15 s, D50). Under "latest command wins" (D15) each restatement put the hero back on the direct way until the tactical layer's next answer, and made a fighting hero break off (D27): in the probes 241 of 299 re-offers of the way around came after such a restatement (`tests/smoke/CASES.md` 23.2). D60's options were built and then undone by the layer they serve, which would have made the tactical layer look weaker than it is in the experiments. Options: (a) leave it: rejected for that reason; (b) a restated order never takes over from the tactical layer, only a changed one does: not chosen, the LLM's report shows the hero's order and situation, so restating its order over the tactical layer's own retreat or hold can be a decision, and D15 stays as it is there; (c) only where the tactical order is the LLM's order done another way: chosen. Rule heroes are not affected (the seeded battles are identical) | Accepted (2026-12-05) |
| D70 | 2026-12-05 | SubQ Snap is asked by the versioned id `subq-snap-1.3`. Jev is still asked as `jev-latest`; the version that answered is recorded with every decision | `subq-snap-preview`, which the code asked for since D51, was shut down on 2026-11-11 and `subq-snap-1.3` is its replacement (SubQ's model list, read 2026-12-05): a Snap match would have failed at its first request. The versioned id instead of the alias `subq-snap-latest` for D44's reason: an alias moves to each new version, so a run could not be tied to one. Consequences: what was seen of Snap in October was the preview model and says nothing certain about 1.3; the comparison of Jev and Snap (D51) is of the versions on the run's dates. Not yet asked against the real service with the new id when this was written | Accepted (2026-12-05) |
| D71 | 2026-12-05 | The design of the experiments. Common to all: control objective (480 s), 150 soldiers a side, random maps, every match played with both side assignments, the code of one tagged commit, paused AI timing except where latency is the question. Seeds are chosen before any AI match from rules against rules (R23): the first two balanced seeds (the rules' margin below 100 points), the first two medium ones and the first two lopsided ones (above 300) from seed 1000 on: 1009, 1024; 1000, 1003; 1001, 1002. Every result is also reported by where the rules stood on that seed and side (behind, even, ahead). **Experiment 1, the layers** (`experiments/plans/experiment-1-layers.json`, one LLM, Sonnet): the LLM alone, with Jev and with Snap, each against the rule heroes and against each other, and the LLM against itself as the measure of noise; rules against rules as each seed's baseline; 96 matches, 84 with an LLM. Then: real-time timing for the LLM alone and with Jev against the rules, and a small model against a large one (the latency question of D4); the Claude models of D44 with Jev, against the rules, against each other and each against itself without Jev; last, the LLMs of other companies (D52, D64), once their paths have run against the real services. The numbers of seeds of the later experiments are set after Experiment 1 shows what the subscription's usage limit allows | Settled with the author on 2026-12-05 from R23 and the reviews of that day. Weighed and rejected: (a) an empty map: no terrain to use, and the result would hold for a flat field only; (b) only balanced maps: the author's point, a map on which one commander loses and another wins is data, and whether a commander recovers a bad start is part of the question; the strata keep both kinds on purpose; (c) seeds as they come, without strata: with six seeds chance would decide how many are lopsided; (d) only matches against the rules: says whether a layer beats the rules, not what it adds, which the head-to-head matches measure directly; (e) every pairing with itself: only the LLM against itself is kept, as the noise measure; (f) a commander giving random orders as a floor: dropped, on control a random point cannot hold A or B, so its result is known beforehand; (g) rule heroes that judge strength and gather soldiers: rejected, the rules are the fixed yardstick, and what we would write into them is our strategy; (h) rule heroes' orders through the engine's entry with break-off (D27): tried, the seeded battles are identical (a rule hero never gives a movement order while it fights), left as it is. No spend cap: the LLM runs on the author's subscription, where the reported cost is an estimate at API prices and the real limit is the plan's usage. Paused matches are not recorded as replays: the match log and the seed re-make them (R22). A single match is an anecdote in this simulation (R19); with six seeds only large differences will show, and the results are to be reported with their intervals | Accepted (2026-12-05) |
| D72 | 2026-12-05 | The smoke tests are part of the repository (`tests/smoke/`), brought in through their own pull request; this changes D24's "tests stay outside the repository". Brought: every suite `run-all.sh` runs (61 suites), the helpers they import, the record of cases (`CASES.md`) and the three identity bases; not brought: build outputs and the one-off probes and bug hunts of earlier rounds | The tests had no version history: the suites and their record of cases lived in one folder on the author's computer, with no way to tell which version of a test went with which commit, and no backup. The thesis's claims about the code (a change leaves the simulation, the prompts or the drawing identical; the experiment runner plays the browser's battle) rest on these suites, so a reader of the repository must be able to run them. Options: (a) keep them outside (D24: the repository stays the app only) — not chosen, for the reasons above; (b) a second repository — not chosen: the tests import the code by relative path and change with it in the same commit, two repositories would drift; (c) the same repository, chosen. Checked before the move: no key, password or personal path in the files (the repository is public; the matches are the tests' fake keys and addresses). Checked after: the whole suite passes from the new place (2026-12-05), the three identity outputs equal to their bases | Accepted (2026-12-05) |

### Decision records

Each record lists the options we considered, what we chose, and why.

#### D1: Three-layer decision system
- **Options:** (a) keep one rule-based loop, (b) one AI controls everything, (c) three layers working at different speeds.
- **Chosen:** Three layers: rules every frame (each unit), Jev every 3–5 s (around each hero), LLM every 15–30 s (whole map).
- **Why:**
  - Each decision-maker is used at the speed it can handle. Rules are instant, Jev is fast, the LLM is slow but sees the big picture.
  - It matches the "fast and slow thinking" idea (Kahneman's System 1 / System 2), which gives the thesis a clear framework.
  - The existing rule-based system (Phase 1) stays as the base layer, so no work is lost.
- **Note:** This is the largest and most complex part of Phase 2.

#### D2: Symmetric sides
- **Options:** (a) keep the current setup (warriors with a hero vs berserker waves), (b) give both sides the same structure.
- **Chosen:** Same structure for both sides: each has a hero, courage and charisma, and accepts the same commands.
- **Why:**
  - User vs Agent needs an opponent that can be commanded like the user's side.
  - Agent vs Agent is only fair if both sides have the same abilities.
  - It is the first thing to build, before any AI work.

#### D3: Game modes
- **Options:** (a) only AI modes, (b) Manual + Agent vs Agent, (c) Manual, User vs Agent, Agent vs Agent.
- **Chosen:** (c), built in this order.
- **Why:**
  - **Manual** (user controls the hero, no AI) is the current Phase 1 game. It always works, even without AI or internet.
  - **User vs Agent** comes next: the user controls one side, the AI the other.
  - **Agent vs Agent** comes last: the same agent is simply placed on the user's side as well. It reuses everything from User vs Agent.
  - A user's click and an AI decision go through the same command interface, so modes only differ in who gives the orders.
- **Implementation (2026-10-02):** the Battle menu chooses who commands each side: West = You / Jev / LLM / Jev + LLM, East = Rules / Jev / LLM / Jev + LLM. Any pairing is possible, e.g. LLM vs Jev + LLM. Each side gets its own AI controllers and its own LLM session; the user can only command heroes they control.
- **First Agent vs Agent match (LLM vs LLM, Sonnet, fixed map, real time):** both sides made 12 decisions with no invalid orders (average response 2.2 s west, 2.8 s east). Both first formed a defensive line and waited, then both advanced at t = 60 s; east massed a counter-attack, broke the west army by t = 140 s, pulled its wounded heroes back under its soldiers and then hunted the lone west heroes. **East won at 233 s with 135 units left.** The plans are readable and explain each decision, which is useful material for the thesis.
  - This match ran with the courage bug (P4): east soldiers started from courage 100 instead of 70, which favoured east. To be re-run by the author.

#### D4: AI response modes (Paused and Real-time)
- **Options:**
  - (a) Paused only
  - (b) Real-time only
  - (c) both, chosen at setup
  - (d) a simulated, fixed delay (considered, dropped as unnecessary complexity)
- **Chosen:** (c).
- **How it works:**
  - **Paused:** when an AI decision is requested, the game stops until the answer arrives, then continues. In Agent vs Agent it waits for both sides; in User vs Agent it waits for the agent. When Jev and the LLM are asked at the same moment, it waits for both.
  - **Real-time:** the game never stops. Each answer is applied when it arrives. Jev and the LLM work independently.
- **Why:**
  - Paused mode shows the AI's "ideal" performance: its speed does not matter.
  - Real-time mode is realistic: slow answers arrive late, when the battle may have changed.
  - Comparing the two shows how much AI response time affects the outcome.
  - We do not set the delay ourselves. We record how long every AI answer takes, so the thesis can report real response times for Jev and the LLM.
  - The game speed setting stays. Note: in Real-time mode, a higher game speed means more game time passes before an answer arrives.
- **Implementation (2026-10-02):** Battle menu option "AI timing: Real-time / Paused". In Paused mode the simulation does not advance while any AI request (Jev or LLM) is open; rendering continues and the control bar shows "waiting for AI…". Tested with slow fake AIs (Jev 0.5 s, LLM 1.5 s asked at the same moment): over 6 s of real time, Real-time advanced 5.7 s of battle and never waited; Paused advanced 4.1 s and froze ~1.7 s until both answers had arrived. Every AI answer is logged with its response time.

#### D5: Maps
- **Options:** (a) a fixed map only, (b) random maps only, (c) fixed map + random map + save option.
- **Chosen:** (c).
- **Why:**
  - A fixed map makes matches comparable.
  - Random maps test whether a strategy works in general and not just on one map.
  - "Save map" lets any map (including a random one) be loaded again, so the same map can be used for many matches in an experiment.
- **Implementation:** the menu has a Map option (Random / Fixed / Saved) and the control bar a "Save Map" button. The fixed map was generated once with the normal terrain preset and is stored in the code, so it never changes. Saved maps are kept in the browser's local storage as compact text (~7 KB per map). Restart keeps the chosen map. Note: only the terrain is fixed; unit start positions are still random.

#### D6: Jev for layer 2 (tactical decisions)
- **Options:** (a) keep layer 2 rule-based, (b) a conventional LLM, (c) Jev.
- **Chosen:** Jev.
- **Why:**
  - Layer 2 decides every 3–5 s. LLMs take several seconds per call, which is too slow. Jev answers in 70–500 ms (vendor claim) plus ~0.2 s network (R1).
  - Jev can only return options we define. It cannot produce an invalid command, so no parsing errors.
  - Every answer has a confidence value. Low-confidence decisions can be ignored.
  - Very cheap: about $0.02 per match (R3).
  - It was released for exactly this kind of real-time loop (games, simulations). Its release is what made this design possible.

#### D7: Proxy for AI calls
- **Options:** (a) call the AI services directly from the browser, (b) go through a small proxy.
- **Chosen:** Proxy.
- **Why:**
  - Jev's API rejects requests from browsers (CORS). Only server-side calls work (P1).
  - Calling from the browser would put the API key in the page, visible to anyone who opens the demo.
  - A proxy adds almost no delay. Most of the time is the distance to TypeSafe's servers (R1).

#### D8: Vercel for hosting
- **Options:**
  - (a) a full backend server (e.g. Express)
  - (b) a rented server (VPS)
  - (c) run the proxy on the author's own computer
  - (d) keep GitHub Pages and add a separate proxy service (e.g. Cloudflare Worker)
  - (e) local Vite dev proxy only
  - (f) move to Vercel: site and proxy function together
- **Chosen:** Vercel.
- **Why:**
  - GitHub Pages only serves files. It cannot run the proxy code.
  - A full backend or a rented server is too much for a 20–30 line proxy: we would have to maintain an always-on server (updates, HTTPS, crashes).
  - The author's computer is not always on, so the online demo would stop working.
  - GitHub Pages plus a separate proxy means two platforms to manage, and we would have to configure CORS ourselves.
  - A local Vite proxy does not work for the online demo (D9).
  - Vercel keeps the site and the proxy in one project with one deploy. The API key stays in Vercel's settings. Site and proxy share the same address, so there is no CORS problem.
  - The free plan is more than enough (R3).
- **Risk:** The first request after a quiet period can take ~100–300 ms longer (cold start). To be measured (Q14).

#### D9: Online demo, used only by the author
- **Options:** (a) run only locally, (b) online demo open to everyone, (c) online demo used only by the author.
- **Chosen:** (c).
- **Why:**
  - The project must be reachable online, not only on one computer.
  - Nobody else will use it, so we do not need visitor limits or cost protection.
  - This also allows the LLM layer to use the author's personal subscription during development (D10).

#### D10: How to call the LLM (layer 3)
- **Options:** (a) Claude API, (b) `claude -p` (Claude Code command line), (c) Claude Agent SDK with a persistent session.
- **Chosen:** Agent SDK during development, Claude API for final experiments.
- **Why:**
  - `claude -p` takes ~6–7 s per call because it starts Claude Code from zero every time (R2).
  - The Agent SDK can keep one session open. With a lean setup, a decision takes ~1.3–2.3 s (R2). That easily fits the 15–30 s interval.
  - The Agent SDK runs on the author's subscription, so development costs nothing extra. The API costs about $0.12–0.24 per match (R2).
  - The lean setup is also needed for correct answers: with the default setup, the model behaved like a coding assistant (R2).
  - The final latency experiments need the API, because the Agent SDK adds its own delay and would distort the results.
  - All LLM calls go through one function, so switching to the API is a small change.
- **Architecture by phase:**

| Phase | Layer 2 (Jev) | Layer 3 (LLM) |
|---|---|---|
| Development | Vercel function | Local, Agent SDK (subscription) |
| Final experiments | Vercel function | Vercel function, Claude API |

Online demo until the final experiments: both layers through a tunnel to the author's computer (D37, 2026-10-04).

#### D11: LLM memory and learning
- **Options:** (a) no memory, (b) memory within a match only, (c) memory within a match + learning across matches.
- **Chosen:** (c), if feasible. Research comes first (Q15).
- **Why:**
  - Memory within a match lets the LLM follow a consistent strategy instead of deciding from scratch each time.
  - Learning across matches: after each match, the LLM writes short "lessons learned". These are added to its prompt in later matches. The model itself does not change. This follows the Reflexion approach (Shinn et al., 2023).
  - It gives a clear, measurable thesis result: does the win rate improve over many matches?
  - It will be built as a switch on top of a no-memory baseline, so (a), (b) and (c) can be compared.
- **Risks to research:**
  - With learning on, matches are no longer independent, so other experiments must run with learning off.
  - On a fixed map, the LLM may learn map-specific tricks instead of general strategy.
  - The lesson list can grow too large or contradict itself.
  - If only one side learns, Agent vs Agent is not fair.

#### D12: Objectives (base + control points), idea for later
- **Options:**
  - (a) keep elimination as the only goal
  - (b) base destruction
  - (c) capture the flag
  - (d) control points
  - (e) base + control points
- **Proposed:** (e).
- **Why:**
  - With elimination as the only goal, the best strategy is always "group up and attack". The LLM has no real strategic choices to make.
  - Objectives create trade-offs: attack or defend, split the army or not, which point to take first.
  - **Base:** each side has a base. Reinforcements come from it, and losing it means losing the match. This replaces the current wave system with symmetric reinforcements (Q10).
  - **Control points:** 2–3 points on the map. Holding them gives an advantage (e.g. faster reinforcements or a courage bonus). This forces the sides to split forces and makes terrain matter.
  - Capture the flag was not chosen: one unit carrying a flag does not fit a crowd simulation well.
  - It fits the layers: the LLM decides which points to take and how many units defend the base; Jev decides whether to hold, push or retreat at a point.
  - Gives a clear win condition (destroy the enemy base, or hold more points when time runs out), which also defines the metrics (Q11).
- **Scope:** adds work. Start with the base only, add control points after.

#### D13: Who receives AI commands
- **Options:** (a) only one hero per side, (b) 2–3 heroes per side, (c) heroes + direct commands to unit groups.
- **Chosen:** (b). The AI commands heroes only. Units follow heroes through charisma, as in Phase 1.
- **Why:**
  - Keeps the existing charisma mechanic: heroes lead, units follow.
  - Several heroes let a side split its army (e.g. one group attacks, another defends).
  - Direct commands to units would bypass the crowd behavior the project is built on, and add much complexity.

#### D14: Command set
- **Options:** (a) basic: move, hold, retreat; (b) basic + stance (aggressive / defensive); (c) wide set.
- **Chosen:** Wide set, without stance:
  - move to a sector
  - hold position
  - retreat
  - attack
  - flank left / flank right
  - attack a specific target
  - continue the LLM's order (Jev only, see D15)
- **Why:**
  - A wide set gives the AI real tactical choices.
  - **Courage is a separate, independent algorithm. No command can change it.** If Jev orders an attack, the hero attacks and units follow. A unit whose courage is low and is fleeing cannot be forced to attack. The unit's own behavior (flee, rest) always comes first, as in Phase 1.
  - Stance was dropped because it would change courage thresholds from outside.
- **To define later:** what "flank left/right" is relative to (likely the nearest enemy group), and which targets "attack a target" can choose from (Jev can only pick from a predefined list, e.g. enemy hero 1/2/3 or the nearest enemy group).

#### D20: Revised command set and the command interface
- **Replaces:** D14's command set.
- **Options:** (a) keep D14 (including flank left/right), (b) drop flanking.
- **Chosen:** (b). The commands are:

| Command | What the hero does |
|---|---|
| Move (sector) | Goes to the given sector (e.g. D4) |
| Hold | Stays where it is and defends |
| Retreat | Falls back toward its own side |
| Attack | Moves to the nearest enemy |
| Attack hero (1–3) | Moves to a specific enemy hero |
| Continue LLM order | Jev only (D15): keep following the LLM's latest command |

- **Why:**
  - Flanking only makes sense if attacking from the side is better than from the front. Units in this simulation have no facing, so damage is the same from every direction and a flank would just be a longer walk. It can come back if a direction system is added later.
  - "Attack hero" stays: a hero's death removes its charisma bonus, so its soldiers lose courage and may flee. Targeting a hero is a real tactical choice.
  - D14's rule still holds: no command can change courage.
- **Command interface:** user right-clicks, Jev and the LLM all give orders through one function (`issueCommand`). The hero behaves the same whoever gave the order, and the hero remembers who gave the last command and the LLM's latest command (needed for D15).
- **Implementation:** each frame a hero's command is turned into a destination (moving targets such as "nearest enemy" are re-evaluated). Sectors: 10×10, A–J left to right, 1–10 top to bottom, 15×15 tiles each. Move targets that cannot be reached (inside mountains or in pockets enclosed by mountains) are moved to the closest reachable tile. Headless tests pass for every command, including Jev overriding the LLM and then resuming it with "continue LLM order".

#### D21: Jev layer, first version (proposed)
- **Status:** Proposed. Implemented so it can be tested; details to be confirmed or changed after trying it with a real API key.
- **How it works:** in Battle mode the enemy side can be set to "Jev" in the menu. Every 4 s, one request is sent for all of that side's heroes. Each hero gets one Choice question; the answer is applied through the command interface (D20) with source "jev".
- **What Jev sees per hero (D16, Q3):**
  - HP, status (standing / moving / fighting / retreating / resting), sector
  - current order and who gave it, the LLM's latest order
  - allies and enemies within 15 tiles: counts, how many are fleeing, average ally courage
  - nearest enemy (distance and direction), visible enemy heroes
  - a 15×15 text map centred on the hero (each character = 2×2 tiles: hero, enemies, allies, terrain)
  - Size: about 1,400 tokens for three heroes.
- **Options per hero (D20):** hold, retreat, attack, attack enemy hero N (living ones), continue LLM order (only when the LLM has given one), and move to the hero's own sector or one of the 8 neighbouring sectors.
  - Moves are limited to neighbouring sectors because Jev decides locally; map-wide moves are the LLM's job.
- **Confidence gate:** answers with confidence below 0.4 are ignored and the hero keeps its current order.
- **Overlapping requests (Q7):** if a new request is due while the previous one is still open, it is skipped and counted.
- **Errors:** if Jev cannot be reached (no key, network error), the enemy heroes switch to rule-based control and the game continues.
- **Logging:** every decision is recorded with time, hero, choice, confidence, whether it was applied, and response time (for Q13 and the latency experiments).
- **Tested so far:** with a fake Jev (request shape, decisions applied, low confidence ignored, overlap skipping, fallback). The proxy reaches TypeSafe's API and gets "API key required", so it only needs a key.

#### D22: LLM layer, first version (proposed)
- **Status:** Proposed. Implemented and tested end-to-end; details open for discussion.
- **Where it runs (D10):** inside the Vite dev server as a small plugin (`/api/llm`) that uses the Claude Agent SDK with the developer's Claude login. One persistent, lean session per side (custom system prompt, no tools, no project settings). A new match starts a new session, so the LLM remembers decisions within a match only (in-match memory, D11 option b).
- **How often:** every 20 s, first decision at the start of the match.
- **What the LLM sees (D16, Q4):** time; its heroes (sector, HP, status, current order and who gave it, Jev's last decisions for that hero); enemy heroes; army totals with fleeing counts and average courage; soldiers per sector for both sides; dominant terrain per sector as a 10×10 text grid. About 380 tokens.
- **What it answers:** one JSON object, `{"plan": "...", "orders": [{"hero": 1, "command": "move", "sector": "D4"}, ...]}`. Commands: move (any sector), hold, retreat, attack, attack_hero. Every order is checked (hero exists, sector valid, target alive) before it is applied through the command interface (D20) with source "llm". Invalid orders are logged and skipped.
- **Model:** Sonnet by default (fastest in R2), changeable with the `LLM_MODEL` environment variable.
- **Opponent options in the menu:** Rules, Jev, LLM, Jev + LLM. Offering every combination makes it possible to compare the layers on their own and together (ablation for the thesis). With both layers, Jev also sees the LLM's latest order and the LLM sees Jev's recent decisions (D15).
- **Errors:** if the LLM cannot be reached, it stops; if it was the only AI layer, the heroes switch to rule-based control.
- **End-to-end test (2026-10-02):** headless battle, enemy side commanded by the LLM, real dev server, Sonnet:

| Time | Latency | Plan (from the LLM) | Orders |
|---|---|---|---|
| 0 s | 6.50 s (session start) | Concentrate heroes centrally in I6 to fight together | move I5 / I6 / I7 |
| 20 s | 1.72 s | Hold a tight defensive line and let the enemy come | hold ×3 |
| 40 s | 1.60 s | Keep holding the line together | hold ×3 |
| 60 s | 2.08 s | Enemy hero 2 has pushed ahead of its allies, converge to kill it | attack_hero 2 ×3 |

  - 0 invalid orders. Latency after the first call matches R2 (~1.3–2.3 s). The first call includes starting the session; it could be started before the match begins.
  - The plans are coherent and react to the situation (e.g. targeting an isolated enemy hero).

#### D23: Win condition
- **Chosen:** in Battle mode, the side that loses all its units (heroes and soldiers) first loses. If both die in the same step it is a draw. The simulation then stops and shows the winner, the time and the units left.
- **Why:** simple and unambiguous, and needed before any experiment can be run. Objectives (D12) can change this later.
- **Spawning and patrol with AI:** Battle mode has no waves. Random patrol is only used by the rule-based opponent; heroes commanded by Jev or the LLM only move on AI orders (they fall back to rules only if the AI cannot be reached).
- **Test (headless, fixed map, 8 matches, west heroes ordered to "attack", east rule-based):** every match ended, after 130–286 s. Hunting down the last few fleeing units took at most ~1 minute. West won 8 of 8: the rule-based opponent (random patrol, charge when an enemy is seen) is a weak baseline.
- **Re-measured (2026-10-06, P4, R10):** this test ran with the courage bug. Seeded, on the code of that time: 6 of 8 matches ended with the bug and 3 of 8 with the fix; the others stalled with idle units on both sides (the problem found in D28 and solved by the time limit, D33). West won every finished match with the fix.

#### D24: Code organization
- **Context:** after the AI layers were added, `SimulationEngine.ts` had grown to ~980 lines mixing rules, commands, rule heroes, the reflex and match end, and the design rules (D14, D19, D20) lived only in this document.
- **Options considered:** (a) leave as is; (b) split the engine into sibling modules; (c) also move the headless tests into the repository; (d) document conventions in one root `CLAUDE.md` or in one per folder.
- **Chosen:**
  - **Engine split (b):** `SimulationEngine` stays the owner of the loop; parts move to sibling files in `src/engine/`: `HeroCommands` (command interface, D20), `RuleHeroes`, `HeroReflex` (D18), `GroupPatrol`, `UnitHelpers`. The engine went from ~980 to ~710 lines. Behavior is unchanged: all headless checks were re-run after the split and pass.
  - **Conventions:** a root `CLAUDE.md` with the architecture, the rules that must not be broken (all orders through `issueCommand`, courage only computed by the engine, reflexes first, Classic keeps Phase 1 behavior, scoped AI inputs, no API keys in the browser) and how to run the project; plus a short `CLAUDE.md` in each folder (`src/engine`, `src/ai`, `src/state`, `src/rendering`, `src/ui`, `server`).
  - **Formatting:** Prettier and ESLint run on the non-UI code (0 lint warnings). UI files that are being changed in parallel on `main` were left untouched to avoid merge conflicts.
  - **Tests (c) not chosen:** the headless checks stay outside the repository, by the author's decision. (Changed on 2026-12-05: D72.)

#### D26: AI inputs, version 2 (replaces D21 and D22)
- **Why:** the first LLM vs LLM match showed similar, repeated decisions, and the LLM prompt missed key rules (no win condition, courage only described in words, charisma not stated as a courage bonus, nothing about the 15-tile follow range or the hero reflex). R5 shows that game AIs and successful LLM agents get computed summaries, not raw data.
- **Rulebook (`src/ai/GameRules.ts`):** built from the engine's own constants (`src/engine/Rules.ts`), so the text always matches the simulation. Contents: goal (win condition), map and sectors, unit stats, the follow range (15 tiles), the full courage formula, charisma as +20 **courage** (not damage) within 10 tiles, rest, the hero survival reflex, terrain, and the exact meaning of each order.
  - The LLM gets it once per match as its system prompt; the Jev paragraph is included only when Jev runs on the same side.
  - Jev has no memory, so it gets the relevant part (no goal or stance) as `game_rules` inside every request's state, as Jev's documentation recommends for domain rules.
- **Locations:** each sector is split 3×3 into 5×5-tile sub-sectors (`D4-NE`), so the LLM can aim at a 5-tile area instead of a 15-tile sector.
- **Orders:** `attack_hero` kept, with a precise definition (follows the enemy hero; hero and soldiers still fight everything on the way). Flanking stays removed (D20).
- **LLM report (every 20 s), computed by code:** its previous stance, plan and their age; per own hero group: sub-sector, hero HP and status, current order and source, soldiers following, change since last report, average HP and courage, fleeing, local force ratio, and Jev's assessment when Jev runs; the same group stats for enemy heroes; army totals with losses since the last report and the force ratio (total HP) now and at the last report; events (heroes killed, reflex retreats); occupied sectors with per-side counts, average HP and courage and who controls them; terrain per sector.
- **LLM reply:** situation → change → stance → plan → orders (structured reasoning order, R5). Stances: aggressive / defensive / regroup, each with an explicit switch condition (MASMP-style state machine, R5): defensive below 70% of the enemy's total HP, aggressive above 120% or after 60 s of enemy passivity, regroup after heavy losses.
- **Jev request (every 4 s):** `game_rules`; per hero: HP, status, sub-sector, current order, the LLM's order and its age, its own previous decision, group stats, nearby allies and enemies, local force ratio and its value 4 s earlier, nearest enemy, enemy heroes within 30 tiles, 15×15 local text map. Options, each with "what" and "not for": continue LLM order (only when one exists), hold, retreat, attack, attack enemy hero N (within 30 tiles), and 8 short steps of ~10 tiles. Plus three assessment questions per hero: surrounded (yes/no probability), threat level (0–3), and whether the LLM's order still fits (only when one exists). The assessments do not change Jev's choice; they are logged and sent up to the LLM (R5: lower layers report up). Size ≈ 3,200 tokens per request for three heroes (≈ $0.01 per match).
- **Tested** with a fake Jev and a fake LLM (request contents, parsing, sub-sector moves, stance memory, assessments reported up). A real LLM vs LLM comparison with v1 is still to be run.

#### D27: Fighting and breaking off (battle mode)
- **Problem:** a hero with an enemy within 2 tiles switched to attack and never moved until the fight ended. A "retreat" or "move" order from the user, Jev or the LLM had no effect during a fight; only the survival reflex could pull the hero out.
- **Options considered:**
  - (a) movement orders always ignore enemies (pure "move" as in RTS games): the hero would march straight into the next enemy group and die.
  - (b) attack while walking: no cost to leaving a fight; rejected.
  - (c) a separate "disengage" order: a bigger order set for the AI to learn.
  - (d) context rule, adapted from RTS move / attack-move.
- **Chosen:** (d):
  - A move order given while **not** fighting: the hero advances, fights enemies it meets on the way (with its soldiers), then continues to its target.
  - A **different** movement order given **while fighting**: the hero breaks off and ignores enemies **only until none is within 6 tiles**, then behaves normally again, so it does not march into the next enemy group.
  - Retreat always breaks off.
  - **A repeated order is not a new order:** the LLM restates its orders every 20 s, and without this rule every restatement would pull heroes out of their fights. Identical orders are ignored by the command interface.
  - The survival reflex (D18) still comes first; an order received during the reflex is kept and carried out afterwards.
  - Soldiers do not break off with the hero; they keep fighting by their own rules (D14). Leaving them costs their charisma bonus (beyond 10 tiles) and their following (beyond 15 tiles): a real trade-off for the AI.
  - Classic mode keeps Phase 1 behavior (D19).
- **Rulebook:** both layers are told this rule in about 80 tokens (built from `DISENGAGE_CLEAR_RADIUS` in `Rules.ts`).
- **Research basis:** RTS games separate "move" (ignore enemies, used to escape) from "attack-move" (engage on the way); breaking off is meant to be temporary; the tactical layer (Jev, every 4 s) is what avoids walking into enemy groups, as squads do in Killzone 3 (R5). Threat-aware pathfinding (avoiding enemy-dense areas in A*) was noted as a possible later addition.
- **Tested (headless):** a repeated order keeps the hero fighting; a different move order breaks it off, it never attacks while breaking off, and it returns to normal after 3.5 s once clear; retreat always breaks off; Classic is unaffected.

#### D28: Stray soldiers and the regroup order
- **Problem:** a soldier with no hero of its side within 15 tiles followed nobody and stood still until an enemy came into sight. After a hero died, its soldiers could wait forever, and some matches never ended (3 of 8 headless matches were still running after 15 minutes). The AI also had no way to gather scattered soldiers: the LLM's "regroup" stance had no matching order and the report did not show where stray soldiers were.
- **Options considered for ending stalled matches:** (a) leaderless soldiers attack the nearest enemy; (b) a time limit with the winner decided by remaining HP; (c) a side with only fleeing units left loses; (d) leaderless soldiers walk back to their heroes.
- **Chosen:**
  - **Stray soldiers walk back toward the nearest hero of their side** (replaced by D35 on 2026-10-03: strays now wait to be collected) and follow it again once within 15 tiles. Only when a side has **no heroes left** do its soldiers attack the nearest enemy, so a battle always moves toward an end. (Option (a) alone was rejected because soldiers marching off to attack cannot be regrouped.)
  - **New order `regroup`:** the hero walks to the nearest group of its side's stray soldiers (bigger groups preferred); they follow it again and regain the charisma bonus. Available to the LLM and, when strays are within 25 tiles, to Jev.
  - **Strays are reported as clusters, not unit by unit (R5):** code groups strays closer than 6 tiles; the LLM gets the 5 largest clusters per side (place, size, average HP and courage, fleeing) and a count of the rest; Jev gets the clusters within 25 tiles of each hero (size, distance, direction, courage).
  - **No time limit (option (b) rejected by the author; changed by D33 on 2026-10-03):** the pressure to act should come from objectives (base destruction and area control, D12), which are planned as game modes. Experiment runs will still use a safety cut-off so a batch cannot hang, but that is a test setting, not a game rule.
  - Classic mode keeps Phase 1 behavior (D19).
- **Tested (headless):** 12 teleported strays walked back and all 12 followed a hero again within 25 s; `regroup` targeted the stray cluster and all 12 followed again; with all heroes removed, the soldiers advanced on the enemy (average x 26 → 53 in 20 s); Classic heroless warriors still stand.
- **Observation behind it:** in a Jev + LLM test the AI waited for the user to make a mistake and attacked only when the user split their army. With equal armies, a compact defender has a courage advantage, so waiting is the rational choice; nothing in the game punishes it yet. This is what D12 is meant to change.

#### D29: LLM model per side
- **Chosen:** the Battle menu lets each side's LLM be Haiku, Sonnet or Opus (default Sonnet). The model is sent with each request; the server accepts only these three and starts a new session when the model changes. Every LLM decision records which model answered.
- **Why:** quicker or cheaper testing (Haiku), stronger play (Opus), and a possible model comparison in the thesis (e.g. Opus vs Haiku commanders). Note: on the subscription, Opus uses the usage limit faster.

#### D30: Battle objectives (replaces D12)
- **Modes (Battle menu → Objective):**
  - **Elimination:** destroy every enemy unit (as before).
  - **Control A-B:** two points, A (north) and B (south), on the centre line. At every moment the side with more non-fleeing units within 8 tiles of a point scores 1 point per second for it. The match lasts 300 s; the side with more points wins (equal points: more total HP). Destroying every enemy unit also wins.
  - **Base:** each side has a passive base (3000 HP) at its start area. Units within 5 tiles of the enemy base hit it with their normal damage when not fighting a unit; bases do not fight back. A destroyed base loses; elimination also wins.
- **Why:** with only elimination, waiting as a compact group is the rational strategy and both AIs wait (D28 observation). Objectives make waiting costly. A time limit for elimination was rejected in favour of these modes (changed by D33: elimination and base now end at 500 s).
- **AI:** new orders `move A` / `move B` and `attack_base` (base mode). The rulebook explains only the current mode's goal and orders. The LLM report and Jev's state include the objective (control: points, holders, units near each point, scores, time left; base: base HP and attackers nearby). Jev gets `move_to_A` / `move_to_B` / `attack_base` options. When Jev runs without an LLM it now also gets the goal ("you command alone; standing still never wins"), fixing the passive Jev-only behaviour seen in testing.
- **Rule-based heroes play the objective:** control → hero 1 to A, hero 2 to B, others to the point not held; base → march on the enemy base; all attack enemies in sight.
- **Status (2026-10-03):** implemented and verified headless: control matches end at 300.0 s on points; base matches end when a base falls (10/10, 90–155 s); rule heroes 1 and 2 reach their points (closest approach 0.2–4.5 tiles); the LLM rulebook and report and Jev's state contain the objective. In 10 rule-vs-rule matches per mode: base 6–4, control 5–5 (no side advantage).

#### D15: How the LLM and Jev work together
- **Options:**
  - (a) the LLM gives goals and Jev only acts inside them
  - (b) both command heroes independently, latest command wins, without knowing about each other
  - (c) both command heroes, latest command wins, and each knows the other's latest decision
- **Chosen:** (c).
- **Why:**
  - The LLM and Jev are separate algorithms. Both can command a hero directly. When the LLM sends a command it applies; when Jev sends one later, Jev's applies.
  - Without knowing the LLM's order, Jev would override it a few seconds later for no reason. So Jev's input includes the LLM's latest order (e.g. "LLM order: move to D4").
  - Jev gets an extra option, **"continue the LLM's order"**. Normally Jev picks it and the hero keeps following the LLM's plan. In danger (e.g. the hero is being surrounded) Jev can choose "retreat" instead. When the danger is over, Jev can return to the LLM's order, so the plan is paused, not lost.
  - The LLM also receives Jev's recent decisions, so it can draw conclusions (e.g. "hero 2 keeps retreating, that area is too strong").

#### D16: What each AI layer sees
- **Options:** (a) both see the whole map, (b) both see only local surroundings, (c) LLM sees the whole map, Jev sees only each hero's surroundings.
- **Chosen:** (c).
- **Why:**
  - The LLM makes strategic decisions, so it needs the full picture. It is asked only every 15–30 s.
  - Jev makes local, tactical decisions every 3–5 s. A small input (only what is around the hero) keeps it fast and focused.
  - The questions for all heroes on one side can go in a single Jev request; Jev answers them in parallel.

#### D17: How locations are described
- **Options:** (a) a sector grid (e.g. A1–J10), (b) named places (base, control point 1, north forest), (c) exact x,y coordinates.
- **Chosen:** Sector grid.
- **Why:**
  - Bases and control points are not decided yet (D12), so named places cannot be relied on.
  - Short and easy for the LLM to read and write.
  - Jev can only choose from a list, and a 10×10 grid (100 options) fits its 255-option limit. Jev cannot produce coordinates.

#### D18: Keeping heroes alive (rule layer)
- **Problem:** Heroes arrive before their units and die alone. Two causes in the Phase 1 code:
  - Heroes are 50% faster than warriors (speed 3.0 vs 2.0).
  - Warriors only follow a hero's task point while the hero is within 15 tiles (`SimulationEngine.ts`, `getDestination`). Once the hero pulls ahead past 15 tiles, the warriors stop following.
  - Heroes have no courage, so they never retreat and fight until they die.
- **Why the AI cannot fix it:** Jev decides every 3–5 s and the LLM every 15–30 s. Neither can give second-by-second control. Instant reactions belong in the rule layer (layer 1).
- **Options:**
  - (a) hero waits until enough of its group is nearby
  - (b) hero moves at its group's speed
  - (c) hero leads from behind (units go first)
  - (d) hero survival reflex
- **Chosen:** (b) + (d).
- **Why:**
  - (a) needs arbitrary thresholds ("how many units?", "which units count?") and the hero can wait forever if its units are fighting or fleeing.
  - (b) removes the cause with no thresholds: hero and units travel together, so the hero stays within the 15-tile follow range. Small gaps from terrain are not enough to break it.
  - (d) is a safety net for when the group breaks apart in combat: if the hero's HP is low or enemies heavily outnumber allies around it, the hero falls back to its own units, whatever the AI ordered. The AI sees this at its next decision.
  - Like fleeing units that cannot be forced to attack (D14), the rule layer's reflexes always come first.
  - This is a concrete example of why the three-layer design is needed: the AI plans, the rules react.
- **Implementation and tuning (2026-10-02):**
  - First version: retreat at HP < 30%, or when enemies ≥ 5 and ≥ 3× allies in sight; the hero ran to the centre of its own soldiers. Testing showed two problems: by the time HP is at 30%, a hero hit by several enemies dies within a second; and the soldiers' centre can be inside the fight, so the hero ran into it.
  - Final version: retreat at HP < 50% (resume at 80%), or when enemies ≥ 5 and ≥ 2× allies in sight. The hero moves away from nearby enemies and back toward its own side (its start position).
  - **Measured effect** (headless, fixed map, friendly heroes ordered to attack, 20 matches of 180 s per condition): hero deaths **80/120 without the reflex vs 52/120 with it (35% fewer)**.
  - **Re-measured with the courage fix (2026-10-06, P4, R10):** **71/120 without the reflex vs 37/120 with it (48% fewer)**. The numbers above were measured with the courage bug.
  - Most remaining deaths are heroes whose whole army is gone: alone, chased by 60–75 enemies and cornered at the map edge. That is a lost battle, not a reflex failure.
- **Replaced by D34 (2026-10-03):** the flight no longer goes home, it ends when no enemy is in sight, and an order from the user, Jev or the LLM can end it.

#### D19: Classic and Battle modes, equal stats in Battle
- **Options:**
  - (a) replace the Phase 1 game with the symmetric setup
  - (b) keep the Phase 1 game as "Classic" and add the symmetric setup as a new "Battle" mode
- **Chosen:** (b).
- **Why:**
  - Phase 1 keeps working and can still be shown in the thesis. Nothing that works is broken.
  - Battle mode is the base for User vs Agent and Agent vs Agent (D3).
- **Battle mode setup:**
  - 3 heroes + 150 soldiers per side, no waves.
  - Soldiers follow the nearest hero of their side and use courage (D13, D14).
  - Enemy heroes without AI are rule-based: charge a visible enemy, otherwise patrol like a berserker group (same behavior as Phase 1 berserkers).
  - **Both sides use the same unit stats** (warrior values). Then the result depends only on how each side is commanded, which keeps AI comparisons fair. Classic mode keeps its original stats.
- **Implementation:** commit `dfc0df3` (branch `phase2/symmetry`). Headless test: soldiers stay 1–2 tiles from their hero; the hero reflex (D18) triggered 20 times in a 240 s battle with no hero deaths; spawning checked on 600 random maps.


#### D25: Sprite pack for units
- **Context:** Visual polish work on the renderer (hit flash, death animation, blood, status icons, hero aura, sprites, loading screen), tracked in `UI_PLAN.md`. All of it is rendering-only: the simulation engine is not changed, and every effect can be switched off (FX toggle) so measurements stay comparable with Phase 1.
- **Note (2026-10-08):** until `v2.6.3` some effects drew from the simulation's random numbers, so FX on changed seeded runs; see P7.
- **Need:** one sprite each for warriors and berserkers, plus 6 hero sprites (3 per side, see D13).
- **Options (see R4):**
  - (a) Ninja Adventure (Pixel-boy), CC0
  - (b) Tiny Swords (Pixel Frog), free but not CC0
  - (c) Kenney Tiny Dungeon / Roguelike Characters, CC0
  - (d) draw simple sprites in code
- **Chosen:** (a).
- **Why:**
  - CC0: the files can go into the public GitHub repo and the public demo with no license risk. Tiny Swords forbids redistributing the files, which a public repo would do.
  - Top-down view and 16×16 size fit the map. At full-map zoom units are only 10 px, so large art (Tiny Swords, 192 px) would lose its detail anyway.
  - Includes walk and attack animations; Kenney's characters are static.
  - Team colors are applied by tinting when the sprites are loaded, so characters are chosen by silhouette, not color.
- **Note:** At first, units stayed squares at full-map zoom and sprites were drawn only when zoomed in. **Update (2026-10-03):** at the author's request sprites are now drawn at every zoom. This costs ~16% FPS in stress mode (see `UI_PLAN.md`, steps 6.1–6.2).


#### D31: Faster neighbor queries without changing the rules
- **Problem:** FPS collapses when many units crowd together (P2). Profiling shows the cost is the engine's neighbor queries, not rendering (R6).
- **Current algorithm:** the map is split into 15×15-tile cells. Every frame, each unit looks at every unit in the cells around its sight radius (10–12 tiles) and checks the distance one by one: once for courage (count allies and enemies) and once more to find the nearest enemy. With 1,500 units in one area this is about 1,500 × 1,500 ≈ 2 million checks per frame.
- **Options:**
  - (a) Update courage and targets every ~0.2 s instead of every frame (staggered updates). **Rejected:** it changes the model. Units would react with a delay, and results would no longer be comparable with Phase 1.
  - (b) Stop after a fixed number of neighbors. **Rejected:** courage would be computed from an approximate ratio.
  - (c) An algorithm that returns exactly the same answers with fewer checks.
- **Chosen:** (c).
  - **Courage counts:** smaller cells (e.g. 3×3 tiles), each keeping a count of friendly and enemy units, updated when a unit enters or leaves the cell. For a query, a cell whose farthest corner is within the sight radius is entirely inside, so its counts are added directly; a cell whose nearest point is outside the radius is skipped; only cells on the edge of the circle are checked unit by unit. The result is exactly the same, because a cell is counted as a whole only if every point in it is within range.
  - **Nearest enemy:** search cells ring by ring outward from the unit, and stop once the next ring cannot contain anything closer than the best enemy found so far. In a crowd the nearest enemy is usually found in the first ring.
- **Condition for acceptance:** the old and new code are run on the same simulation states, and every courage value and every chosen target must be identical. One known risk: when two enemies are at exactly the same distance, the ring search may pick the other one. If the test finds such differences, either the old tie-breaking order is reproduced, or the nearest-enemy search is left unchanged and only the counting is optimized. If any difference remains, the change is not adopted.
- **Why:** the rules and results of the simulation stay the same, only the work needed to compute them shrinks. It continues the Phase 1 performance work (weeks 9–11: spatial grid, object pool, binary heap).
- **Note:** numbered D27 on branch `perf/neighbor-queries` until 2026-10-03 (code comments and commit messages there say D27). Renumbered to D31 because `phase2/symmetry` had meanwhile used D27 for another decision. Also ported to `main` and deployed (tag `v1.10-perf-neighbor-queries`); the equivalence test passed there as well (classic default, classic 1,000 warriors with waves ×4, stress: ~9.3 M queries, 0 mismatches; stress engine time 10.6 → 4.3 ms per frame).

#### D32: Skip pathfinding to unreachable targets
- **Problem:** stress mode drops to ~1 FPS on some maps and stays there until certain targets die (P3, R8).
- **Cause:** a berserker locked on a target it cannot reach (e.g. behind mountains) calls A* every frame. A* cannot know the target is unreachable until it has explored every tile the berserker can reach, and then returns "no path". The next frame repeats the same search.
- **Options:**
  - (a) Remember failed searches per unit and retry later. **Rejected:** "later" is a new rule; the unit would react differently than before when a path opens up.
  - (b) Label the walkable regions of the map once, with the same moves A* uses. When start and target lie in different regions, return "no path" without searching.
- **Chosen:** (b).
- **Why:** the result is exactly what A* returns, only the wasted search is skipped. The terrain does not change after the map is generated, so the labels stay valid for the whole match. Reachable targets are searched by A* as before.
- **Condition for acceptance:** every pathfinding result identical to the original A*, and identical same-seed trajectories (R8).

#### D33: Match time limit
- **Problem:** with rule-based heroes on both sides, 8 of 10 headless elimination matches were still running after 900 s, all remaining units idle. Rule heroes patrol when they see no enemy, so the armies often never met. Base and control already ended (base destroyed, 300 s).
- **Chosen:** Elimination and Base end after 500 s (`MATCH_TIME_LIMIT`); the side with more total HP left wins (same tie-break as Control). Control keeps 300 s and points. The control bar shows the seconds left; the LLM report and Jev's state include `seconds_left` in every mode; the rulebook states the limit.
- **Why:** every match must end, also in experiments (Q11); a limit is simpler than making every behavior guarantee contact. This reverses the "no time limit" part of D28 and the note in D30; the author chose 500 s "for now".
- **Tested (headless, rule vs rule, 10 matches per mode):** all 30 ended; elimination 10/10 at 500 s on HP (west 6, east 4).

#### D34: Hero survival reflex v2
- **Problem:** the D18 reflex took the hero away from enemies *and toward its start position*, and ended only when no enemy was in sight or HP was back at 80% (heroes do not heal while fleeing). A chased hero ran almost back to its base. It also overrode every order, so neither Jev nor the LLM could stop it. Measured: in 6 matches the reflex switched on and off 10,816 times within 0.5 s (start and stop used the same "outnumbered" threshold).
- **Options tested (R9):** (a) short reflex: start only with an enemy within 5 tiles, stop with none within 6; (b) heroes use the soldiers' courage rule (flee at courage ≤ 25), no separate reflex; (c) flee until no enemy is in sight, an order ends it; (d) (c) plus rule heroes rest after a flight.
- **Chosen:** (d).
  - Start (unchanged from D18): enemies in sight and HP < 50%, or at least 5 enemies and 2× allies in sight.
  - The hero moves straight away from the enemies it sees, not home, and sets no task point, so its soldiers keep fighting.
  - Stop: no enemy in sight. Start needs an enemy in sight and stop needs none, so the reflex cannot flicker.
  - A **different** order from the user, Jev or the LLM ends the flight; the reflex then stays off for that hero until no enemy is in its sight. Repeating the current order, or a rule-layer order, does not end it.
  - Rule-based heroes (no AI) rest after a flight until their HP is full; an enemy coming into sight ends the rest. Without this they walked straight back into the fight and fled again.
- **Why:** (b) was the author's idea (no extra rule for the AI to learn) but measured worst: more hero deaths, longer flights, heavy flickering (R9). (a) needs a new radius. (c)/(d) use only the hero's sight, which the AI already knows, and gave the fewest hero deaths. Letting AI orders end the flight changes the D18 principle "the reflex always comes first": instant safety stays in the rule layer, but what happens next is the commander's decision (layer 2/3). Fleeing soldiers still cannot be ordered back (D14).
- **Tested (headless):** flight ends only with no enemy in (effective) sight; a rule order keeps it; the same order repeated keeps it; a different Jev order ends it and the reflex stays off; no soldier walked toward its fleeing hero (0 of ~13,000 soldier-frames).

#### D35: Stray soldiers wait to be collected
- **Problem:** with D28, a soldier left more than 15 tiles from every hero walked after the nearest hero on its own, and once within 15 tiles followed that hero's task point again. The author saw soldiers arriving at a task point although no hero had been near them, which breaks the Phase 1 rule that soldiers follow a hero only within its sight.
- **Chosen:** a stray stays where it is and fights enemies that come into its sight. A hero collects strays by going to them (`regroup`, D28); they follow it again once it is within 15 tiles. Only when a side has no heroes left do its soldiers attack the nearest enemy, so such a match still ends. Strays are still reported to both AI layers as clusters (D28).
- **Why:** gathering scattered soldiers should be a decision of the hero's commander, not automatic. Stalled matches no longer need the walk-back because of the time limit (D33).
- **Tested (headless):** 12 teleported strays stayed in place for 25 s (average distance to the nearest hero 36 → 36); after `regroup` 12/12 followed a hero again; with no heroes left, soldiers advanced (average x 21 → 50 in 20 s); Classic unchanged.

#### D36: Soldiers spawn across their side's area
- **Chosen:** in battle mode each side's soldiers start at random clear tiles of the main region within 20 columns of its heroes' column (west x 1–40, east x 109–148), over the full map height, instead of within 8 tiles of each hero. Heroes are placed as before.
- **Why:** author's request: soldiers packed around the heroes made the start artificial. With D35, heroes (and the AI) first have to collect their soldiers.
- **Effect (headless, 3 spawns):** 150 soldiers per side, no shared tiles; 90–103 of 150 start as strays. 15 rule-vs-rule matches (5 per mode) all ended: elimination 5/5 at 500 s, base 5/5 by a destroyed base (109–262 s), control 5/5 at 300 s.

#### D37: AI layers in the online demo through a tunnel
- **Problem:** the live demo is a static site on GitHub Pages, deployed from `development`. It cannot run server code, so neither the Jev proxy (`/api/jev`, needs the key server-side, D7, P1) nor the LLM endpoint (`/api/llm`, Agent SDK) is available there. Phase 2 is also not merged into `main`/`development` yet.
- **Options:**
  - (a) **Vercel with the Claude API:** Jev proxy (`api/jev.ts`, D8) and the LLM as Vercel functions. Works when the author's computer is off. Needs an API key (~$0.12–0.24 per match, R2) and moving the LLM call from the Agent SDK to the API; the persistent session (R2) does not fit stateless functions, so each call must carry what the LLM needs to remember (stance and plan are already in the report, D26).
  - (b) **Agent SDK on an always-on server** (VPS, Render, Fly.io) with a subscription token (`claude setup-token`). Allowed for personal use only (D9, R2).
  - (c) **Tunnel to the author's computer:** `npm run dev` (Jev proxy and LLM endpoint) exposed through ngrok or Cloudflare Tunnel; the online demo calls that address.
- **Chosen:** (c) for now; (a) later for the final experiments (D10).
- **Why:** nothing to pay or host now, and the code already runs locally. Correction recorded here: the Claude API is not *required* to run the LLM online; it is required for Vercel, for use by others, and for the latency experiments (D10).
- **Needed to implement:** a configurable AI endpoint address in the demo; CORS on the local server for requests from the demo's origin; a simple password, because the demo link is public and anyone could otherwise spend the author's subscription or Jev quota.
- **Implementation (2026-10-04):** `server/aiAccess.ts` guards `/api/*`: requests from localhost pass as before; any other request (a tunnel keeps the public host name) needs `AI_PASSWORD` in an `x-ai-key` header; CORS is allowed only for the demo's origin. `vite.config.ts` allows the Cloudflare and ngrok tunnel host names. In the browser, `src/ai/AiServer.ts` reads the tunnel address and password from the demo link once (`?ai=…&key=…`), stores them in the browser and removes them from the address bar. Tested with `curl` against a dev server (no real AI calls): local requests pass; tunnel requests without or with a wrong password get 401, with the right one they pass; Jev is guarded too; preflight from the demo origin gets the CORS headers, other origins do not; unknown host names get Vite's 403. Not yet tried end to end with a real tunnel, because the demo does not contain Phase 2 yet.
- **Limits:** works only while the computer is awake and the tunnel is running; a free Cloudflare quick tunnel gets a new address on every start (a fixed address needs an account and a domain). Without the tunnel the demo still runs, without AI.
- **Gap found (2026-10-08):** requests to `localhost` from other websites open in the browser passed without the password; closed with an `Origin` check, see P6.

---

## Research log

### R1: Jev feasibility for layer 2 (2026-10-01)

**Question:** Can Jev make tactical decisions fast enough and in a usable format for a 3–5 s decision loop?

**What Jev is.** Jev is a "System One" model from TypeSafe AI, released 2026-09-15. It is non-autoregressive: it does not generate text. It reads a `state` once and answers a set of typed questions in parallel, in a single pass.

**Interface.** `POST https://api.typesafe.ai/v1/systemone` with `model: "jev-latest"`, a `state` (string, JSON object, or array) and a map of `questions`. There are three question types:

| Type | Returns | Example use in the simulation |
|---|---|---|
| Choice | One option from a predefined set (max 255) + probability per option + confidence | Tactical action: attack / hold / retreat / flank |
| Score | A value on an ordered scale (2–10 levels) + probabilities + confidence | Threat level of the hero's surroundings |
| Noul | Probability (0–1) that a yes/no statement is true | "Is the hero being surrounded?" |

**Key properties (Jev 1.13):**
- Latency 70–500 ms end-to-end (vendor claim)
- $0.042 per million input tokens; output tokens are free
- Context limit 64k tokens per request (32k for state + longest question)
- Rate limits 100K tokens/s and 40 requests/s (adjusting dynamically)
- Outputs can only be values from the predefined schema, so no parsing errors
- Text input only; English works best

**Findings:**
- Latency fits the 3–5 s interval with a large margin. ✅
- The Choice primitive maps directly onto a fixed command set, so Jev can never return an invalid command. ✅
- Confidence values allow gating: a low-confidence decision can be ignored, and the unit keeps its current behavior. This is a possible thesis discussion point. ✅
- ⚠️ **Browser access is blocked.** A CORS preflight from `https://aakin21.github.io` returned `Disallowed CORS origin`. The official JS SDK targets Node.js 20+. The project cannot stay fully client-side if it calls Jev, so a small proxy is needed (D7).
- ⚠️ Performance figures are vendor claims; latency should be measured independently inside the simulation.

**Network latency measurement (2026-10-01).** Measured with `curl` from the development machine (Europe) using unauthenticated requests. These return `401` immediately, so the numbers are pure network time without model inference:

| Step | Time |
|---|---|
| TCP connect to Cloudflare edge (Budapest) | ~10 ms |
| TLS handshake | ~15–40 ms |
| Edge → TypeSafe origin → back (first byte) | ~180–200 ms |
| **Total, new connection** | **~210–250 ms** |
| Total, reused connection (keep-alive) | ~190–205 ms |

- The edge is close; most network time is the distance to TypeSafe's origin servers (location not published; the timing suggests outside Europe).
- Expected end-to-end decision time ≈ network (~0.2 s) + inference (0.07–0.5 s, vendor claim) ≈ 0.3–0.7 s. Must be confirmed with an API key.
- A proxy (needed for P1) mostly *relocates* the network distance rather than adding to it: placed near TypeSafe's origin, it adds only its own small processing time. Reusing connections saves the TLS handshake (~20–40 ms).
- Latency does not limit how *often* decisions can be requested: requests can overlap (rate limit 40 requests/s). Latency determines how *stale* a decision is when it arrives. See Q12.

**Conclusion:** Jev is a technically feasible choice for layer 2, provided API calls go through a proxy.

**Sources:**
- [Introducing System One Models & Jev (TypeSafe AI blog)](https://typesafe.ai/blog/introducing-system-one-models-and-jev)
- [TypeSafe documentation: API, Models, JavaScript SDK](https://docs.typesafe.ai/llms.txt)
- [Jev (AI model), Wikipedia](https://en.wikipedia.org/wiki/Jev_(AI_model))

### R2: How to call the LLM for layer 3 (2026-10-01)

**Question:** Which way of calling Claude is fast and cheap enough for strategic decisions every 15–30 s?

**Options compared:**
- **Claude API (Client SDK):** direct HTTP call, fastest, billed per token.
- **`claude -p` (Claude Code CLI, headless):** uses the author's Claude subscription; starts a full Claude Code process per call.
- **Claude Agent SDK:** "Claude Code as a library"; runs the Claude Code binary as a subprocess, can keep one session open and accept new messages over time. Configurable: custom system prompt, no tools, no settings/memory loading, model choice, structured output.

**API pricing (per million tokens, input / output):** Haiku 4.5 $1 / $5 · Sonnet 5.5 $2 / $10 · Opus 5.5 $4 / $20. Rough estimate for a 5-minute match with a decision every 20 s (15 calls, ~3k input + ~1k output tokens each): ~$0.12 (Haiku) to ~$0.24 (Sonnet) per match, before optimizations (caching, smaller state, longer interval).

**Measurement 1: `claude -p`.** Trivial prompt ("Reply with only: ok"), two runs: 6.85 s and 5.83 s. Most of this is process startup and Claude Code's large system prompt; an already-open interactive Claude Code session does not help, since each call starts a new process.

**Measurement 2: Agent SDK** (`@anthropic-ai/claude-agent-sdk` 0.3.286). Task: a small battlefield summary as JSON, answer `attack` / `hold` / `retreat`. 4 decisions per configuration. "Lean" = custom system prompt, `tools: []`, `settingSources: []`, `persistSession: false`, auto memory disabled.

| Configuration | Haiku | Sonnet |
|---|---|---|
| New call per decision, default setup | ~7.9 s | ~7.9 s |
| New call per decision, lean | ~11.6 s (one 20 s outlier) | ~3.9 s |
| **Persistent session, lean** | **first 7.8 s, then ~2.3 s** | **first 1.7 s, then ~1.3 s** |

**Findings:**
- ✅ A persistent lean session cuts decision time from ~8 s to ~1.3–2.3 s, well inside a 15–30 s interval. The first-call delay can be hidden by starting the session before the match (`startup()`).
- ✅ The lean configuration is also needed for correct behavior: with the default Claude Code setup the model answered as a coding assistant ("I can see you've provided battle simulation data...") instead of giving the one-word decision.
- ⚠️ A persistent session keeps the conversation history: this enables in-match memory (consistent strategy) but the history grows over a match and may slow responses. See D11.
- ⚠️ Small, noisy sample (4 runs, network-dependent). Repeat with a longer test.
- ⚠️ Anthropic does not allow claude.ai subscription login in products offered to others (Agent SDK documentation). Here the use is personal (D9), and final experiments use the API (D10).
- API latency not measured yet (no key); expected to be lower since there is no Claude Code layer in between.

**Conclusion:** Agent SDK with a persistent, lean session for development; Claude API for final experiments (D10).

**Sources:**
- [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview), [Streaming input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode), [TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript)

### R3: Hosting cost for the proxy (2026-10-01)

**Question:** Does running the Jev proxy on Vercel cost money?

- Vercel Hobby (free) plan: 1M function invocations, 4 h active CPU, 100 GB data transfer per month; for personal, non-commercial use (a thesis project qualifies).
- Estimated usage: a 5-minute match with a Jev call every 3 s for both sides ≈ 200 calls. 100 matches/month ≈ 20,000 calls (~2% of the limit). The proxy only forwards requests, so CPU per call is a few ms; waiting for Jev does not count as active CPU.
- Jev cost: ~1–2k input tokens per call ≈ 400k tokens per match ≈ under $0.02 per match (estimate; verify with real token counts).

**Conclusion:** The proxy is free on the Hobby plan; Jev costs a few dollars per month at most.

**Sources:** [Vercel pricing](https://vercel.com/pricing), [Jev models and pricing](https://docs.typesafe.ai/models.md)


### R4: Sprite packs for units (2026-10-02)

**Question:** Which free pixel art pack fits the simulation's units (top-down, small size, animated) and can be used in a public repository?

| Pack | License | Style | Animations | Issue |
|---|---|---|---|---|
| Ninja Adventure (Pixel-boy) | CC0 | Top-down, 16×16, 50+ characters, 30+ monsters | Walk, attack, special poses | Ninja/samurai theme |
| Tiny Swords (Pixel Frog) | Free for personal and commercial use; **no redistribution** of the files | 192 px characters, faction colors included | Yes | Public repo = redistribution; detail lost at 10–20 px |
| Kenney Tiny Dungeon / Roguelike Characters | CC0 | 16×16 | None (static) | No animation |
| Drawn in code | n/a | Matches current square style | Any | Less polished |

**Format check (Ninja Adventure):** three character sheets from the official example repository were downloaded and inspected. Each is a 64×112 PNG: 4 columns (facing down, up, left, right) × 7 rows of 16×16 frames (idle, 4-frame walk, attack, special poses). Only left/right are needed; left can be a mirror of right.

**Findings:**
- ✅ Ninja Adventure is CC0, top-down and animated: the only option that meets all three needs.
- ⚠️ Tiny Swords looks best, but its license forbids redistributing the files.
- ⚠️ Licenses are as stated on the pack pages (2026-10-02).

**Conclusion:** Ninja Adventure (D25).

**Sources:**
- [Ninja Adventure Asset Pack](https://pixel-boy.itch.io/ninja-adventure-asset-pack), [example repository](https://github.com/pixel-boy/NinjaAdventure)
- [Tiny Swords](https://pixelfrog-assets.itch.io/tiny-swords)
- [Kenney Tiny Dungeon](https://kenney.nl/assets/tiny-dungeon), [Kenney Roguelike Characters](https://kenney.nl/assets/roguelike-characters)

### R5: How game AIs and LLM agents represent the battlefield (2026-10-03)

**Question:** What should Jev and the LLM receive as input: raw data (unit lists, screenshots) or a summary? How do commercial game AIs and LLM game agents do it?

**Trigger:** in the first LLM vs LLM match both sides kept similar, repeated orders (heroes grouped close together, "keep holding the line"), and the LLM prompt was found to miss key rules (win condition, courage numbers, the 15-tile follow range, the hero reflex).

**Commercial game AI:**
- **Killzone 3 (Guerrilla Games):** multiplayer bots use a three-layer hierarchy: a commander plays the game mode and gives objectives, squads turn objectives into orders, individual bots carry them out. Each layer controls the one below and information flows back up. Uses influence maps and an HTN planner. This matches our design almost one to one: LLM ≈ commander, Jev ≈ squad (hero), Phase 1 rules ≈ individual bots. Bots overriding orders to survive mirrors D14/D18; a new order replacing the old one mirrors D15. ✅ verified (Game AI Pro, ch. 29).
- **Total War:** battle AI reportedly based on a set of rules inspired by Sun Tzu, triggered by force ratios (e.g. surround when heavily superior, attack directly when clearly superior). ⚠️ exact figures not yet verified.
- Common to behavior trees (Halo 2), HTN planners (Killzone) and utility AI: first evaluate the situation with code, then choose.

**LLM game agents:**
- **TextStarCraft II (Ma et al., 2023):** game state is converted to text by code and summarized (single-frame, then multi-frame "Chain of Summarization"); most tested LLMs beat the level-5 built-in AI. Adding screenshots to text made GPT-4o perform worse. A structured reasoning order (summary → analysis → opponent → plan → decision) is reported to matter a lot (⚠️ the exact 50% vs 0% ablation figure is not yet verified).
- **MASMP (2025):** plain prompts led to invented actions, greedy short-term choices and inconsistent decisions between calls. Giving the LLM explicit strategy states with transition rules, plus a small memory of the current tactic carried into every call, raised the win rate against the hardest built-in AI (level 7) from 0% to 60%. ✅ verified (arXiv 2510.18395).
- **Adaptive Command (2025):** the LLM adjusts parameters of a behavior tree instead of issuing low-level actions, similar to "LLM sets the plan, lower layers execute".
- **Vision models (OmniSpatial and others, 2025):** best models reach ~57% on spatial reasoning, struggle with small, dense objects; structured intermediate representations improve results.
- **Jev documentation:** keep control flow in code, ask atomic questions, put only relevant information in the state, describe similar options with what/not-for, route low-confidence answers elsewhere.

**Findings:**
- ✅ Code should compute, the AI should judge: force ratios, sector control, trends and recent losses are computed by code; raw unit lists and screenshots are not given.
- ✅ Each layer sees its own scale (already D16).
- ✅ Keep the current plan and its reason in memory and pass it with every call, to avoid flip-flopping and inertia.
- ✅ Lower layers report upward (Jev decisions, events such as hero killed, retreat, heavy losses).
- ✅ Commands and rules must be stated precisely (e.g. the charisma bonus is +20 courage within 10 tiles, not a damage bonus).
- ⚠️ A structured reasoning order makes replies longer and slower; to be measured.

**Conclusion:** redesign both inputs as computed summaries: the LLM gets a complete rulebook (win condition, courage formula, charisma, follow range, reflex, decision interval) plus a per-sector table with computed values, hero and group status, recent events and its previous plan; Jev gets local force ratio and trend, the LLM order and its age, and its own previous decision. Whether summaries beat raw data can itself be an experiment (ablation, as in TextStarCraft II).

**Sources:**
- [Hierarchical AI for Multiplayer Bots in Killzone 3 (Game AI Pro, ch. 29)](http://www.gameaipro.com/GameAIPro/GameAIPro_Chapter29_Hierarchical_AI_for_Multiplayer_Bots_in_Killzone_3.pdf)
- [Large Language Models Play StarCraft II: Chain of Summarization (Ma et al.)](https://ar5iv.labs.arxiv.org/html/2312.11865)
- [Memory-Augmented State Machine Prompting (MASMP)](https://arxiv.org/html/2510.18395v1)
- [OmniSpatial: spatial reasoning benchmark for VLMs](https://arxiv.org/html/2506.03135v2)
- [TypeSafe documentation](https://docs.typesafe.ai/llms.txt)
- Also found in the search, not yet read: The Road to War: The AI of Total War (Game Developer); Killzone's AI: Dynamic Procedural Tactics (GDC Europe 2005); Adaptive Command (2025); A Survey on LLM-Based Game Agents.


### R6: Why FPS collapses late in stress mode (2026-10-03)

**Question:** In stress mode FPS drops to single digits as the battle goes on, even while the number of units goes down. Is the cause rendering (the new visual effects, D25) or the simulation?

**Setup:** headless Chrome without a frame-rate cap, stress mode at 4× speed, measured with `requestAnimationFrame` counts and the Chrome DevTools CPU profiler (sampling every 0.2 ms, 3 s windows). Absolute FPS depends on the machine; the comparisons below are within the same setup.

**Findings:**
- ⚠️ **FPS falls while the unit count is constant.** In one run, after warriors were wiped out, 1,644 units remained for over 90 s of simulated time and FPS kept falling (143 → 94 → 80 → 76 → 68). The surviving berserkers keep crowding into the same area, so density grows even though the count does not.
- ✅ **Rendering is not the bottleneck.** With the simulation paused (rendering only), effects and sprites together cost ~0.7–0.8 ms per frame (FX on 592–664 FPS vs off 1,122–1,271 FPS, same moment of the same run).
- ✅ **CPU profile points to the neighbor queries.** At the dense stage: `SpatialGrid.forEach` 32–37% of CPU time, the courage-counting callback ~13%, `updateBehavior` ~8%, canvas `drawImage` 6–11%, the effects update ~1%.
- ⚠️ A first comparison of FX on vs FX off in separate runs was misleading: each run is random and ends differently. Only measurements within the same run are comparable.

**Conclusion:** the collapse comes from the engine's neighbor queries, whose cost grows with the square of local density (see P2). The proposed fix is D31.

### R7: D31 equivalence and speed (2026-10-03)

**Question:** Does the new neighbor-query code (D31) give exactly the same simulation as before, and how much faster is it?

**Implementation:** `SpatialGrid` keeps the original 15-tile grid and `forEach()` unchanged (so every other caller keeps its order) and adds a 4-tile grid with per-cell friendly/enemy counts. Courage counts add whole cells that lie inside the sight circle and check only edge cells unit by unit. Nearest enemy searches cells ring by ring and stops when no closer unit can exist; on an exact distance tie it falls back to the original scan, so the same unit is chosen. When the coarse cells around a query hold ≤ 48 units, both queries use the original scan (cheaper in sparse areas). Cell size and threshold were chosen by measurement (2, 3, 4 tiles × 48, 160 units).

**Equivalence test** (Node.js, outside the repository; seeded random numbers so both runs start identically):
- Per query: in a run with the new code, every unit's courage counts and nearest enemy are also computed the original way and compared.
- Full trajectory: the same match is run once with the original queries and once with the new ones; after every frame, the position, HP, courage, state, target and path length of every unit are compared.

| Scenario | Frames | Queries checked | Mismatches | Trajectory |
|---|---|---|---|---|
| Classic, default (waves) | 4,000 | 1.51 M | 0 | identical |
| Classic, 1,000 warriors, waves ×4 | 3,000 | 3.99 M | 0 | identical |
| Battle mode | 4,000 | 0.84 M | 0 | identical |
| Stress (4,200 units) | 1,500 | 3.77 M | 0 | identical |

Exact distance ties were frequent (e.g. ~17,000 in the stress run), mostly from integer spawn positions. Without the tie fallback the trajectories would have diverged.

**Speed** (engine update time per frame, same seed, so both versions compute exactly the same states; Node.js):

| Scenario | Original | New | |
|---|---|---|---|
| Stress | 10.4 ms | 4.3 ms | 2.4× faster; spikes of 24–38 ms reduced to ≤ 16 ms |
| Classic default | 0.15 ms | 0.16 ms | same |
| Battle | 0.26 ms | 0.22 ms | 1.2× faster |

**In the browser** (stress, FX on): FPS now rises as units die (92 → 108 → 250 → 370 → ~540) instead of falling while the unit count stays constant (143 → 68 before, R6).

**Findings:**
- ✅ Identical results in all four scenarios, ~10 M queries, 0 mismatches.
- ✅ Stress mode engine time 2.4× lower; no regression in sparse scenarios.
- ⚠️ One ~165 ms frame remains in the stress run (frame 1,061 of 1,500, both versions): a separate engine event, probably many units re-pathing at once when one side is wiped out (Q17).

**Conclusion:** D31 meets its acceptance condition.

### R8: Stress-mode drop to ~1 FPS (2026-10-03)

**Question:** After D31 was deployed, the author saw stress mode drop to ~1 FPS from about 40 s of match time on, independent of the FX switch and the speed setting, and recover later (~75 s). What causes it?

**Setup:** Node.js, headless stress runs (seeded random numbers), speed ×1, ×2 and ×4, engine time per frame, every `Pathfinder.findPath` call timed and classified by result (path found / no path) and by the calling unit's type and state.

**Findings:**
- ✅ **Not rendering.** The slow frames are engine time; almost all of it is pathfinding (e.g. 342 ms frame, of which 340 ms in ~80 `findPath` calls, ~4 ms each).
- ✅ **Failed searches by berserkers chasing a target.** On one map (seed 2, ×1): 66,160 failed searches by berserkers with a target took 229.6 s in total, versus 0.8 s for 258,533 successful ones; 1,381 frames over 50 ms. A failed search explores the whole region the berserker can reach, and it is repeated every frame while the target lives.
- ⚠️ **Map-dependent.** Other maps showed almost no failed searches; the speed setting changes when and how strongly it appears, not whether.
- ⚠️ Present since Phase 1 (pathfinding unchanged since then); not caused by the visual effects or D31.
- ⚠️ The one-time ~165 ms frame of Q17 remains after D32, so it is a different cause.

**Fix (D32) and verification** (`tests/paths/equiv.ts`, outside the repository): every `findPath` result is compared with the original A*, and the same seeded match is run with the original and the new pathfinder, comparing a hash of every unit's state (position, HP, courage, state, target, path) after every frame.

| Scenario | Frames | Path calls checked | Mismatches | Trajectory |
|---|---|---|---|---|
| Stress, seed 2, ×4 | 375 | 246,247 | 0 | identical |

Only this scenario was run at first: the full test was stopped at the author's request because it takes 15–20 min. **Full run on 2026-10-03** (on `phase2/symmetry` after merging `perf/neighbor-queries`): ALL PASS, 0 mismatches and identical trajectories in all six scenarios (classic default, classic 1,000 warriors with waves ×4, stress seed 1 ×1, seed 2 ×1 and ×4, seed 3 ×2; 1,359,103 path calls checked). The D31 equivalence test also passed there (classic, classic 1,000 warriors, battle mode, stress; ~10.4 M queries, 0 mismatches). **In the browser** (author, stress mode): FPS close to 100 instead of dropping to ~1.

**Conclusion:** the drop came from repeated failed A* searches toward unreachable targets. D32 removes them with identical results in the tested scenario.

### R9: Hero survival reflex variants (2026-10-03)

**Question:** Which reflex rule keeps heroes alive without sending them far back, and does applying the soldiers' courage rule to heroes work (author's proposal)?

**Setup:** Node.js headless, fixed map, battle mode, rule-based heroes on both sides (3 per side), 12 matches per variant (4 each of elimination, base, control), up to 500 s. Random numbers not seeded, so runs differ. Measured: hero deaths (of 72), flights shorter than 0.5 s (on/off switching), and for longer flights the distance and duration. Soldiers spawned around heroes and strays still walked back (before D35, D36).

| Variant | Hero deaths / 72 | Flights < 0.5 s | Flight distance, median / p90 (tiles) |
|---|---|---|---|
| D18 original (to start position; 6 matches only, deaths not measured) | – | 10,816 | 6.8 / 15.7 |
| (a) start with enemy ≤ 5 tiles, stop with none ≤ 6 tiles (2 runs) | 32 / 29 | 307 / 207 | 2.6 / 3.3 and 2.4 / 3.9 |
| (b) soldiers' courage rule for heroes (2 runs) | 38 / 44 | 5,449 / 3,849 | 10.6 / 23.6 and 6.9 / 20.1 |
| (c) until no enemy in sight, orders end it | 21 | 20,632 | 4.3 / 13.5 |
| (d) = (c) + rule heroes rest after a flight | **17** | 8,570 | 4.0 / 14.7 |

**Findings:**
- ✅ (b) is worst on every measure: a hero needs both wounds and a bad ally share to reach courage 25, so it flees late (more deaths); it stops only with no enemy in sight or courage above 25, so it runs far; start and stop share one threshold, so it flickers.
- ✅ (c) and (d) give the fewest hero deaths.
- ⚠️ The short flights in (c) and (d) are mostly a loop of rule heroes: flee until no enemy is in sight, resume the attack order, see the enemy, flee again. Resting after a flight (d) halves it; the rest are probably full-HP heroes fleeing because outnumbered (not measured separately). AI-commanded heroes can break the loop with a different order.
- ⚠️ Small samples (12 matches per variant), unseeded; the death counts differ by several between runs of the same variant.

**Conclusion:** adopted (d) as D34. Heroes do not use the soldiers' courage rule.

### R10: D18 and D23 re-measured after the courage fix (2026-10-06)

**Question:** How much did the battle-mode courage bug (P4) change the numbers recorded for the hero survival reflex (D18) and the win test (D23)?

**Setup:** Node.js headless, fixed map, battle mode, the original test scripts, run on the code of that time with and without the one-line fix of `0fa3310` and nothing else changed. D18: commit `3e1e78e`, 20 matches of 180 s per condition, west heroes ordered to attack, east rule-based. D23: commit `00b6a38`, 8 matches up to 900 s, same orders. Unlike the original runs, random numbers are seeded (mulberry32; seeds 1000–1019 for D18, 2000–2007 for D23), so the buggy and the fixed code start from the same positions. For D23 the D32 pathfinder was swapped in, because one fixed match had not finished after 7 minutes without it; it gives identical results (R8), confirmed again here: all 8 buggy matches came out the same with and without it.

| Test | Original (bug, unseeded) | Bug, seeded | Fix, seeded |
|---|---|---|---|
| D18: hero deaths of 120, reflex off → on | 80 → 52 (−35%) | 84 → 57 (−32%) | 71 → 37 (−48%) |
| D23: matches ended within 900 s | 8 of 8 | 6 of 8 | 3 of 8 |
| D23: wins west / east | 8 / 0 | 5 / 1 | 3 / 0 |
| D23: duration of the finished matches | 130–286 s | 174–626 s | 211–342 s |

**Findings:**
- ✅ The seeded runs with the bug come close to the original D18 numbers (84 vs 80, 57 vs 52), so the setup matches the original test.
- ✅ D18 holds with the fix, with a larger effect: the reflex cuts hero deaths by 48% instead of 35%.
- ⚠️ D23's "every match ended" does not hold, not even with the bug. The unfinished matches end with idle units on both sides, leaderless soldiers standing still, or a lone hero fleeing in a loop: the stall found in D28 and solved by the time limit (D33). With the fix, east soldiers flee earlier and scatter, so more matches stall.
- ✅ West won every finished match with the fix: the rule-based opponent remains a weak baseline.
- ⚠️ Small samples (20 and 8 matches). Seeding makes the bug/fix comparison paired, but other seeds give other numbers.

**Conclusion:** the D18 decision is confirmed with corrected numbers, and the D23 test result is corrected. No decision changes. The first LLM vs LLM match (D3) also ran with the bug and needs a live re-run (author).

### R11: How to give Jev the map (2026-10-10)

**Question:** Should Jev get one shared map of the whole battlefield with the heroes marked, instead of one local map per hero (D16)? Which does Jev understand better, and which costs more tokens?

**Setup:** TypeSafe's documentation on state design and jev-1.13's known weaknesses; papers on how language models read spatial layouts; sizes measured on a real Jev request of our code (3 heroes, fixed map, battle mode), counted in characters.

| Part of one Jev request | Characters |
|---|---|
| Whole request | ~18,700 |
| Option texts (all heroes) | ~10,800 |
| Game rules (`game_rules`) | ~3,800 |
| State per hero | ~900 |
| Local map per hero (15×15 cells of 2×2 tiles) | ~225 + legend |
| A shared 30×30 overview map (estimate) | ~1,000 |

**Findings:**
- ✅ TypeSafe (vendor guidance): accuracy falls as the state grows with content unrelated to the decision; counting and computing should be done in code and given as named values; questions should be narrow. The docs give no guidance on grids or maps: Jev reads text.
- ⚠️ TypeSafe (vendor, jev-1.13 known weaknesses): the model leans toward the option listed first. Our first option is "continue the commander's order" (or "hold" without a commander), so part of Jev's choices may be this bias, not a judgement.
- ✅ Papers: language models read ASCII grids poorly; coordinate-based and relational descriptions ("enemy group 9 tiles north-east, 14 soldiers") work clearly better (2502.16690, GROKE 2601.07375, Text2Space 2604.14641, GRASP 2407.01892).
- ✅ Token cost is driven by the option texts and the rules, not the maps: the three local maps are under 4% of a request, and a shared map would be about 5%.
- ⚠️ A shared map would add mostly content unrelated to each hero's decision (the other heroes' surroundings), against D16 and the vendor guidance.

**Conclusion:** no full shared map. Keep the local maps small and add code-computed relational facts per hero (nearby enemy and allied groups with distance, direction and force; base defenders), optionally a very coarse overview. Measure the local map's value with and without it in the live tests (Jev's `input_tokens` is recorded), and consider changing the option order between requests to cancel the first-option bias. Nothing changed yet.

**Sources:**
- [TypeSafe: State](https://docs.typesafe.ai/concepts/state.md)
- [TypeSafe: How to build with System One](https://docs.typesafe.ai/concepts/how-to-build-with-system-one.md)
- [TypeSafe: jev-1.13 jaggedness](https://docs.typesafe.ai/model-jaggedness/jev-1.13.md)
- [TypeSafe: Patterns](https://docs.typesafe.ai/patterns.md)
- [arXiv 2502.16690](https://arxiv.org/abs/2502.16690)
- [arXiv 2601.07375 (GROKE)](https://arxiv.org/pdf/2601.07375)
- [arXiv 2604.14641 (Text2Space)](https://arxiv.org/abs/2604.14641)
- [arXiv 2407.01892 (GRASP)](https://arxiv.org/pdf/2407.01892)

### R12: Best practice for the open battle and AI items (2026-10-12)

**Question:** What do game AI and research practice recommend for the open items: a hero switching between fleeing and its order, overkill, Jev's option order, the layered design, and the dev server's exposure through the tunnel?

**Findings:**
- ✅ Flee/resume switching at a boundary is solved with hysteresis: two thresholds (enter and leave) or a minimum time in a state (Hargreaves 2007; Newcastle University game AI notes). Our probe: a hurt hero whose order leads into a stronger group switched FLEE/IDLE 942 times in 60 s and never healed (`tests/smoke/CASES.md` 10.6). Basis of D47.
- ✅ Overkill: the NOK-AV script (No-OverKill Attack-Value) skips a target already assigned lethal damage that round; it was the best script in its set and the only one sharing targeting information (Churchill, Saffidine, Buro 2012, checked in the paper). Our combat step already sums damage per target per frame.
- ⚠️ LLMs show selection bias in multiple-choice questions: answers shift with the order and labels of options (Zheng et al., ICLR 2024); mitigation by permuting options. Our logs cannot separate position from content (the first option is always "continue_llm" when there is an order); Jev is a commercial service whose internals are unknown.
- ✅ The three-layer design (D1) matches LLM game agents that put a fast reflex layer under the slow LLM because of its latency (SwarmBrain, Shao et al. 2024).
- ✅ Vite 5's default `server.fs.deny` lacks `.git` (current Vite has it); setting the option replaces the default. Fixed in v2.9.3 (P6).

**Conclusion:** The open items have standard solutions; D47 applies the hysteresis idea to the hero reflex.

**Sources:**
- [Hargreaves: Hysteresis](https://www.shawnhargreaves.com/blog/hysteresis.html)
- [Churchill, Saffidine, Buro: Fast Heuristic Search for RTS Game Combat Scenarios (AIIDE 2012)](https://ojs.aaai.org/index.php/AIIDE/article/view/12527)
- [Zheng et al.: Large Language Models Are Not Robust Multiple Choice Selectors (ICLR 2024)](https://arxiv.org/abs/2309.03882)
- [Shao et al.: SwarmBrain (2024)](https://arxiv.org/abs/2401.17749)
- [Vite server options](https://vite.dev/config/server-options), [Vite 5](https://v5.vite.dev/config/server-options)

### R13: Who controls the units, how AI-vs-AI projects evaluate, and how agents learn (2026-10-13)

**Question:** Should behaviours such as "the hero stays behind its soldiers" be decided by the LLM or carried out by our own algorithms? How do existing AI-vs-AI games and benchmarks run and evaluate matches, and how do game agents learn across games?

**Findings:**
- ✅ RTS AI splits strategy, tactics and reactive unit control; unit control is scripted or searched (Ontañón et al. 2013). Scripted bots won most microRTS competitions (100 ms per action); an LLM choosing among strategies beat an LLM writing plans (SAP, 2025).
- ✅ LLMs controlling StarCraft II units directly can win but are inconsistent, hallucinate and coordinate poorly (LLM-PySC2, NeurIPS 2025); faster agents win in latency-sensitive games (Win Fast or Lose Slow, 2025); decision latency is still the main target of 2026 work (SEMA, 2026, reports over 50% less latency, vendor-style claim not checked).
- ✅ LLM agents act through code-level skills rather than raw control (Voyager); game squad AI uses scripts and planners in a commander → group → unit hierarchy (F.E.A.R., Killzone thesis, SquadSmart).
- ✅ AI-vs-AI evaluation: Kaggle Game Arena (DeepMind and Kaggle, 2025; report 2026) plays models head to head in games with clear winners, with very large samples (900,000 poker hands), and finds that rankings differ by game; AI Diplomacy (2025) found that prompts and harness change results strongly and single games vary a lot; Game Reasoning Arena always includes baselines (random, self-play).
- ⚠️ Learning across games without training: Reflexion-style lessons, Voyager's skill library, SEMA's cross-episode analysis, AI Diplomacy's coaching between games.

**Conclusion:** The AI layers should choose and our rule layer should carry out unit behaviours (D48); learning is best added as LLM-written lessons per model (D49); experiments need many seeded, side-swapped matches on several maps and objectives with a rules baseline (Q11).

**Sources:**
- [Ontañón et al.: A Survey of RTS Game AI Research and Competition in StarCraft (2013)](https://www.cs.mun.ca/~dchurchill/publications/pdf/starcraft_survey.pdf)
- [LLM-PySC2 (NeurIPS 2025)](https://arxiv.org/abs/2411.05348v2)
- [Win Fast or Lose Slow (2025)](https://arxiv.org/pdf/2505.19481)
- [SEMA (2026)](https://arxiv.org/abs/2603.23875)
- [Strategy-Augmented Planning in microRTS (2025)](https://arxiv.org/pdf/2505.08459)
- [microRTS competition history (2024)](https://arxiv.org/html/2402.08112v1)
- [Voyager](https://arxiv.org/html/2305.16291v2)
- [Verweij: Hierarchically layered multiplayer bot system (Killzone 2)](https://www.guerrilla-games.com/media/News/Files/VUA07_Verweij_Hierarchically-Layered-MP-Bot_System.pdf)
- [SquadSmart (AIIDE)](https://ojs.aaai.org/index.php/AIIDE/article/view/18775)
- [Kaggle Game Arena](https://www.kaggle.com/game-arena), [technical report (2026)](https://arxiv.org/abs/2609.31473v1)
- [AI Diplomacy (Every, 2025)](https://every.to/p/to-improve-llms-coach-them-like-athletes-in-an-arena), [Diplomacy harness paper](https://arxiv.org/pdf/2508.07485)
- [Game Reasoning Arena](https://arxiv.org/html/2508.03368v2)

### R14: Decision models besides Jev: SubQ Snap and others (2026-10-14)

**Question:** Is SubQ, announced in 2026, better than Jev for the tactical layer, should the two be combined, and which other decision models exist?

**Findings:**
- ⚠️ "SubQ" names two products of the startup Subquadratic: SubQ, a long-context LLM (12M tokens, May 2026, private beta, efficiency claims largely unverified, reportedly built on an open-source base model), and **SubQ Snap**, a decision model released on 2026-10-12 (Public Preview). Only Snap is comparable to Jev.
- ⚠️ Vendor claims for Snap: 384K tokens of text and images per call (Jev: about 32K, text), about 1 s per decision up to 100K tokens, $0.05 per million input tokens with output free (Jev: reported $0.042); Decision Index 61.7 against Jev's 57.9 and 67.6 against 61.6 on 16 enterprise tasks, but behind Jev on When2Call (−7.6), API-Bank (−1.6) and ACOS (−0.6). First-party benchmarks; no calibration data.
- ✅ Measured on our side (author's 4 Jev + LLM logs of 2026-10-10, 250 requests): Jev median 545 ms, 90th percentile 712 ms, longest 1,028 ms; our requests are about 6,400 input tokens, so Snap's long context brings nothing here.
- ✅ Snap's API takes Jev's request format: `POST /v1/systemone` with `model`, `state`, `questions` of types `noul`, `choice`, `score`; choice criteria map option names to plain descriptions; 1–16 questions per request (checked in Subquadratic's API reference).
- ✅ An independent comparison of 23 decision models over 137 benchmarks (S1MB, 2026-09-30, before Snap existed) ranks Jev 1.13 first (Borda score 86.5; second 76.2).
- ✅ Other decision models: hosted Perplexity Decisions API, OpenAI decisions-api (limited preview since 2026-09-29), Cloudflare Clef, Upstage Solar Decide via OpenRouter; open-weight Jev-like models (Open-Jev, kev, bekko, Laya, JEV-27B-VL).
- ⚠️ Decision models, Jev included, follow an option's name more than its definition: with yes/no-style names, swapping names and definitions flipped up to 70.4 percentage points more decisions (Sun et al., arXiv 2609.26758). Both models in a comparison must get the same names and descriptions, and names must not contradict descriptions; part of Jev's lean to "continue_llm" may come from the name.

**Conclusion:** Snap is the only direct competitor worth testing; neither public evidence settles which is better for our task, so the two are raced as experiment conditions (D51), starting with a shadow comparison on logged requests.

**Sources:**
- [Subquadratic: Introducing SubQ Snap](https://subq.ai/introducing-subq-snap)
- [SubQ Decisions API reference](https://docs.subq.ai/endpoints/decisions-api/)
- [Business Wire announcement (Morningstar)](https://www.morningstar.com/news/business-wire/20261012083831/subquadratic-launches-subq-snap-the-first-long-context-decision-model-purpose-built-for-enterprise)
- [DataCamp: SubQ explained](https://www.datacamp.com/blog/subq-ai-explained)
- [VentureBeat: researchers demand independent proof](https://venturebeat.com/technology/miami-startup-subquadratic-claims-1-000x-ai-efficiency-gain-with-subq-model-researchers-demand-independent-proof)
- [S1MB: System One decision models across 100+ benchmarks](https://huggingface.co/blog/hotchpotch/system-one-mosaic-benchmark)
- [Sun et al.: Type-Safe Is Not Error-Free (arXiv 2609.26758)](https://arxiv.org/pdf/2609.26758)
- [Perplexity Decisions API](https://docs.perplexity.ai/docs/decisions/quickstart)
- [Digital Applied: decision models](https://www.digitalapplied.com/blog/decision-models-probabilities-not-text-api)

### R15: OpenRouter as one access point for LLMs and decision models (2026-10-14)

**Question:** Can OpenRouter replace separate accounts for the LLMs (and decision models) the thesis wants to compare, and at what cost?

**Findings:**
- ✅ OpenRouter gives one API key and one API for 400+ models (Claude, GPT, Gemini, open models). Model prices are passed through without markup; buying credits carries a fee (5.5% according to third-party guides; OpenRouter's support page only says "a small fee").
- ✅ Jev is on OpenRouter (`typesafe/jev-1.13`, $0.042 per million input tokens, output free, 32K context) through `/api/v1/systemone` (TypeSafe's SDK works with a changed base URL) and `/api/alpha/decisions`. Other decision models there: Mercury Decide (Inception, with a free variant), GPT-6 Luna Decisions (OpenAI), Solar Decide (Upstage). SubQ Snap was not listed.
- ⚠️ Added latency for Claude: about 0.1–0.2 s to the first token (measured by TrueFoundry, a competing gateway, on one model; vendor with an interest).
- ✅ Privacy: prompts are not stored unless prompt logging is switched on; routing to providers that train on data can be switched off; zero data retention can be enforced per account or per request.
- ✅ Our own cost data (author's logs of 2026-10-10, the SDK's cost estimate at API prices): Sonnet $0.74–0.80 per side per match (10–15 answers, $0.05–0.07 per answer), Opus $1.00–2.55 (12–21 answers, $0.08–0.12 per answer).

**Conclusion:** OpenRouter suits the cross-company LLM comparison (D52) and could host a permanent demo without the tunnel; the main experiments stay on the free Claude subscription, and Jev and Snap keep their own accounts.

**Sources:**
- [OpenRouter: Jev documentation](https://openrouter.ai/docs/guides/community/jev)
- [Jev 1.13 on OpenRouter](https://openrouter.ai/typesafe/jev-1.13)
- [GPT-6 Luna Decisions on OpenRouter](https://openrouter.ai/openai/gpt-6-luna-decisions)
- [Digital Applied: decision models](https://www.digitalapplied.com/blog/decision-models-probabilities-not-text-api)
- [OpenRouter support (fees)](https://openrouter.ai/support)
- [TrueFoundry: OpenRouter latency on Anthropic](https://www.truefoundry.com/blog/openrouter-latency-on-anthropic-why-bringing-your-own-key-is-faster)
- [OpenRouter: Zero Data Retention](https://openrouter.ai/docs/features/zdr)
- [OpenRouter: privacy and logging](https://openrouter.ai/docs/features/privacy-and-logging)

### R16: Crowding and overkill in large battles (2026-10-10)

**Question:** In large battle-mode fights, how many units pile onto one tile and one target, and how much damage is spent on units that are already dead?

**Setup:** Headless probes `tests/smoke/out/probe-crowd.ts` and `out/probe-strays.ts` (outside the repository): battle mode, real start positions, 572 and 2,000 soldiers per side, heroes ordered to attack; counted per frame without drawing (`tests/smoke/CASES.md` 9.3–9.6).

| Soldiers per side | Most units on one tile | Units sharing a tile | Most attackers on one target | Damage spent on units already killed that round | Engine step (avg / worst) |
|---|---|---|---|---|---|
| 572 | 118 | about 50% | 88 | 31% | 1.0 ms / 60 ms |
| 2,000 | 363 | — | 353 | 56% | 6.4 ms / 141 ms |

**Findings:**
- ⚠️ Units have no spacing: whole groups stand on one tile, which looks unlike a battle and makes targeting pile up.
- ⚠️ Every unit picks the nearest enemy, so many attackers hit the same target and up to 56% of the damage is wasted (overkill). Combat applies damage in one batch per frame, so the information to avoid this is already there.
- ✅ Known remedies: target choice that skips units already dealt lethal damage that round (NOK-AV, Churchill, Saffidine, Buro 2012; see R12) and a soft limit of units per tile or a separation force (boids).

**Conclusion:** Crowding and overkill are measurable mechanics problems of battle mode; both remedies change simulation results, so they wait for the author's decision and must stay out of classic mode (D19).

**Sources:**
- [Churchill, Saffidine, Buro: Fast Heuristic Search for RTS Game Combat Scenarios (AIIDE 2012)](https://ojs.aaai.org/index.php/AIIDE/article/view/12527)

### R17: Why bigger armies won so cheaply, and how games keep units apart (2026-10-17)

**Question:** Why did a bigger army beat a smaller one with almost no losses (author: 700 vs 500, ~100 lost against ~400), and how do games stop units from piling up?

**Setup:** `tests/smoke/out/probe-lanchester.ts` (outside the repository): two armies in discs around their three heroes, heroes ordered to attack, open map; losses, most attackers on one unit, most units on one tile.

| Fight | Bigger side lost (before → after separation) | Most attackers on one unit | Most units on one tile |
|---|---|---|---|
| 500 vs 700 | 79 → 340 | 247 → 26 | 366 → 12 |
| 300 vs 700 | 8 → 149 | 172 → 28 | 297 → 12 |
| 500 vs 500 | 446 → 482 | 86 → 18 | 75 → 10 |

**Findings:**
- ✅ Lanchester's laws: in aimed fire every unit can hit, so strength grows with the square of the numbers; in melee only units in contact fight, so strength grows linearly and both sides lose about as many (linear law). 700 vs 500 by the square law: the bigger side loses about 210; by the linear law about 500.
- ❌ Our units had no size: armies stood on a few tiles and, with a combat range of 2 tiles, almost all of them could hit one unit, a law even steeper than the square law (79 lost).
- ✅ Games limit simultaneous attackers with attack tokens or slots (DOOM 2016, The Last of Us Part II) or give units room: boids separation, reciprocal velocity obstacles (ORCA) as in StarCraft II-style movement; hard one-unit-per-tile occupancy causes jams.
- ✅ Soft separation alone (D53) moved the result between the two laws and removed the stacking; it brought new cases (shaking around a standing hero, pockets behind mountain corners, a hero held by its own crowd), each fixed and measured (`tests/smoke/CASES.md` 14.x).

**Conclusion:** Units must take up room for melee to behave like melee; a physical rule was enough, with an attacker cap kept as a fallback.

**Sources:**
- [Worlds of Design: Gun vs. Sword (Lanchester)](https://www.enworld.org/posts/7787421/)
- [Kress et al.: Lanchester models](https://faculty.nps.edu/mkress/docs/lanchester3dorl.pdf)
- [A stochastic version of Lanchester's model (arXiv)](https://arxiv.org/pdf/1905.03122)
- [Attack token system](https://www.strayspark.studio/blog/attack-token-system-ue5-group-combat-that-feels-fair)
- [Fixing melee AI clumping (slots)](https://bugnet.io/blog/how-to-fix-unity-melee-ai-clumping-on-player)
- [SMAClite: StarCraft II-like movement with ORCA](https://arxiv.org/pdf/2305.05566)
- [Movements and collisions in RTS](https://simonpicarter.itch.io/fair-and-square/devlog/540419/movements-and-collisions-in-rts)

### R18: Keeping a leader behind its troops (2026-10-17)

**Question:** How do games keep a commander unit out of the front line while its troops fight, and how should our heroes do it?

**Findings:**
- ⚠️ Total War: by players' accounts the AI keeps its general behind the front line in open field battles until the fight gets desperate, and guides advise placing one's own general behind the infantry, where it is safe and still boosts nearby troops (community sources, no developer documentation).
- ✅ Reynolds' steering behaviours include "hide" (move to the far side of an obstacle from the threat) and "interpose" (move between two agents); with the hero's own soldiers as the obstacle, "hide" gives a point behind the army away from the enemy.
- ✅ Squad formations (Company of Heroes) use a "virtual leader" that carries the group's goal while each unit keeps its own slot; here the order's point stays the group's goal and the hero walks to its own point behind.
- ✅ Influence maps can score "covered by allies, out of enemy reach" positions; more general but heavier than needed here.

**Conclusion:** A hero stands a few tiles behind the middle of its soldiers on the side away from the enemies (D48), with a short hold against flicker; an explicit "lead" order lets the AI choose between leading from behind and charging.

**Sources:**
- [TWC forum: AI generals](https://www.twcenter.net/threads/foolish-ai-generals.142433/)
- [Rome II generals guide](https://www.ludo.guide/guide/total-war-rome-ii/generals)
- [Reynolds 1999: Steering Behaviors for Autonomous Characters](https://ics-websites.science.uu.nl/docs/vakken/mcrws/papers_new/Reynolds%20-%201999%20-%20Steering%20behaviors%20for%20autonomous%20characters.pdf)
- [Boids and steering lecture notes (HWS)](https://math.hws.edu/bridgeman/courses/120/f24/inclass/1111-boids.pdf)
- [Squad movement prototype (Company of Heroes formations)](https://adeptuscat.itch.io/squad-movement-prototype)
- [IMAP influence maps](https://www.gameai.com/manuals/index.php/IMAP)

---

### R19: Soldiers flipping between fleeing and fighting, and soldiers that cannot get away (2026-10-18)

**Question:** Why do soldiers at the flee threshold switch between fleeing and fighting many times a second, what do games do against it, and what should a soldier do when it cannot get away?

Measured headless (repo unchanged, rules patched onto the engine in probes; `tests/smoke/out/probe-courage*.ts`, `probe-help.ts`, `probe-blocked.ts`, `agents/courage-1018/`; CASES 18.x). Battles of 500 vs 700 and 300 vs 700 soldiers 27 tiles apart, and 1000 vs 1000 on dense random maps with rule heroes:

| Rule | Flee entries per fleeing soldier | Re-entries within 3 s | Note |
|---|---|---|---|
| Current (flee at 25, stop above 25) | 25–35 | 96–97% | flights of 0.2 s; 93–99% end with an enemy ~6 tiles away, when the soldier steps back into its own ranks |
| Hysteresis 25/40 + 3 s minimum | 2.3–3.2 | 53–68% | a hero arriving rallies soldiers only after 0.8–1.9 s |
| Hysteresis, rally at once when courage ≥ 40 | 8–18 | 88–95% | the flips come back |
| Stepless courage formula | 33–55 | 97–98% | the jumps get smaller but the loop stays |
| Distance-weighted counts | 32–46 | 97–98% | engine step 2.4x slower |
| Rout: flee until no enemy in sight, rally by a hero (D57) | 1.9–3.5 | 39–70% | turns back at once when a hero comes; resting 36 → 278 unit-s |

**Findings:**
- ✅ The loop comes from one threshold for entering and leaving a flight, with fleeing itself changing the input (fewer enemies in sight); the size of the courage steps is not the cause.
- ✅ Two thresholds (hysteresis) and a minimum commitment are the standard cure for state flicker in game AI (Hargreaves; Newcastle FSM notes; utility AI kits).
- ✅ Total War: routing units flee until they reach safety and rally later; a general nearby can rally them; shattered units do not rally. A "rout until safe" rule matched our measurements best.
- ✅ Outcome sensitivity: over 320 seeded 1000 vs 1000 matches the change moved winners, points and losses in no consistent direction; nudging one soldier by 0.01 tiles flipped 18% of winners, the change 25% (the simulation is chaotic); systematic effects were only on fleeing itself.
- ✅ Soldiers that cannot get away: a stuck check over a time window or with damage taken fired too late (the soldier was dead first); a check of the flight's own step fired in time. Fighting when straight away and up to 45° are blocked cut deaths while fleeing from 25–29 to 6–9 of 30 cornered soldiers; turning 90° does not get the soldier away from the enemy.
- ⚠️ Healthy soldiers never flee from numbers alone (courage 70 − 30 = 40 at worst without a hero): an open question for the courage model, not changed here.

**Conclusion:** A rout until no enemy is in sight, a hero rallying its soldiers at once, and a fight when the way is blocked (D57); the courage formula stays as in Phase 1.

**Sources:**
- [Shawn Hargreaves: Hysteresis](https://www.shawnhargreaves.com/blog/hysteresis.html)
- [Newcastle University: AI State Machines](https://research.ncl.ac.uk/game/mastersdegree/gametechnologies/aitutorials/1state-basedai/AI%20-%20State%20Machines.pdf)
- [Total War: Rome II manual, morale](https://r2enc.totalwar.com/en/manual/single-player/0087_enc_page_battle_play_phase_conflict_morale)
- [Total War: Warhammer wiki, Break](https://totalwarwarhammer.gamepedia.com/Break)
- [King et al. 2002, a leaky-bucket model of an agent's capacity for battle](https://www.aiai.ed.ac.uk/project/ksco/ksco-2002/pdf-parts/M-ksco-2002-paper-04-king.pdf)
- [Wildfire Games forum: deserting units (fan proposal)](https://wildfiregames.com/forum/topic/2838-deserting-units/)
- [Stuck AI Killer (Arma Reforger mod): movement over time](https://reforger.armaplatform.com/workshop/6937764B20EFCFE5-StuckAIKiller)

### R20: What the AI layers cost and how an LLM can be reached without paying per token (2026-11-21)

**Question:** What does a match cost per layer, and how can LLMs of several companies play (in experiments and in a public demo) without the project paying per token?

Discussed on 2026-10-18 and 2026-11-20. Our own numbers come from the author's match logs and dashboards; the rest are estimates or come from blogs and are marked.

**Findings:**
- ✅ Strategic layer, measured (match logs of 2026-10-18, Sonnet through the Agent SDK): about 2M input tokens per side per 5-minute match, about 95% of them cache reads; the SDK's estimate at API prices is $0.87 per side per match (the author pays through his subscription). The context grows from about 8.5k to about 171k tokens over 16 reports; our report is about 3k tokens and the rulebook about 2.2k, so most of the growth is the Agent SDK's own overhead (Q16).
- ⚠️ OpenRouter path, estimated, prices not verified: it sends the whole history with every request and sets no cache control, so an 8-minute match (32 reports per side) would be about 1.8M input tokens per side: about $5 per side at about $3 per million tokens, about $15 with a context as large as the SDK's. With only the last 3 turns and a leaner report about 0.35–0.5M tokens (cents with cheap models, about $1–1.5 at Sonnet prices).
- ✅ Tactical layer: Jev and SubQ Snap together cost about $0.20 over 300–400 matches (author's dashboards, 2026-10-18, approximate; exact figures not recorded). Decision models score fixed options in one pass, with short inputs and no growing history: this layer is several orders of magnitude cheaper than the strategic one (Q13).
- ⚠️ Subscription command-line tools like `claude -p` exist for other companies (blogs, 2026, not verified by us): Codex CLI (`codex exec`) with a ChatGPT plan; Gemini CLI with Google AI Pro / Ultra (official limits 1,500 / 2,000 requests a day, users report about 200 a day since mid-2026); the free personal access of Gemini CLI and Qwen Code's free tier ended in 2026. Each tool brings its own harness (prompts, tools, extra calls), so a comparison measures model plus harness (R13), and their terms target personal coding use. The author has no Gemini or ChatGPT subscription, so none was tried.
- ⚠️ Local models (Ollama, LM Studio, llama.cpp with open models such as Qwen, Llama, Gemma, Mistral) cost nothing and have no harness of their own. On the author's computer (M4 Pro, 24 GB) models of 8–14B parameters should run comfortably; an answer to a report of about 4k tokens is estimated at 10–20 s, against a 15 s interval (D50). Not measured. Quality is below frontier models.
- ✅ Most local servers and several hosted APIs (Groq, Cerebras, the Gemini API) speak the OpenAI chat format, so one adapter covers them (vendor documentation; only a fake server was used in our tests).
- ❌ MCP does not fit: an MCP client's model decides when to call a tool, while the game has to ask at fixed times and wait at most one interval.
- ⚠️ Noted 2026-11-22 as a future option, not built: a paid plan in which the project's own OpenRouter account serves the visitors, for convenience (nothing to connect or install). The server path with a key exists (D52); missing are accounts, payment, usage metering and a server that holds the key. At the costs above an LLM side would cost a visitor on the order of dollars per match (estimate). Only an API key can be offered this way: Anthropic's Agent SDK terms do not allow a third party to offer the claude.ai subscription login ([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview), read 2026-11-21).

**Conclusion:** The strategic layer is the whole cost; the tactical layer is close to free. Reaching LLMs through the user's own computer (local models, subscription tools, own keys) removes the cost for the project (D61); the first thing to measure is whether a local model and a subscription tool answer within 15 s.

**Sources:**
- Author's match logs (2026-10-10, 2026-10-18) and the TypeSafe and Subquadratic dashboards (2026-10-18)
- R13, R15 (OpenRouter prices), `/Users/akinbayer/thesis/HANDOFF.md` item 13 (notes of the 2026-10-18 discussion)


### R21: One session or one request per decision: how each company's models can be asked (2026-11-22)

**Question:** The strategic layer asks an LLM every 15 s (D50). A match can be one session that remembers what was said, or an independent request each time with the history sent again. What does each company offer for either form, with a subscription or with an API key, and what follows for cost, speed and a fair comparison?

Read from the companies' own documentation on 2026-11-22 (links below). Nothing was run against a real service for this entry; our own numbers are from R20 and Q16.

| | A request per decision (nothing remembered; the caller sends the history) | A session (something else keeps the history) |
|---|---|---|
| Anthropic | Messages API with an API key. `claude -p`: one process per call (the docs call it the Agent SDK "via the CLI") | Agent SDK session kept open in one process (what the dev server uses, D10). `claude -p --resume <id>` / `--continue`: a new process each time, the transcript kept on the local disk (`~/.claude/projects/…jsonl`) |
| OpenAI | Responses or Chat Completions API with the messages sent again. `codex exec`: one process per call, read-only sandbox by default | Responses API `previous_response_id` and the Conversations API: the state is kept on OpenAI's servers (responses 30 days by default). Codex SDK threads (`startThread`, `run`, `resumeThread`; TypeScript and Python). `codex exec resume <id>` |
| Google | `generateContent` (called legacy, still supported), or the Interactions API with `store=false`. `gemini -p` | Interactions API `previous_interaction_id` (generally available since June 2026; kept 55 days on the paid tier, 1 day on the free tier). Gemini CLI `--resume` (sessions per project folder; resuming in `-p` mode is not documented). No official SDK for the CLI was found, only community wrappers |
| Local models (Ollama and other OpenAI-compatible servers), OpenRouter | The chat endpoint takes the whole message list each time; there is no conversation id | None |

**Findings:**
- ✅ A session does not spare the model from reading the history: at every turn the model's input is the whole conversation in both forms. What differs is who keeps it and sends it (our code, a tool's file on the user's disk, or the provider's server). OpenAI states it for its server-side state: "all previous input tokens for responses in the chain are billed as input tokens".
- ✅ What makes a long conversation cheap is prompt caching, not the session. Anthropic: cache reads cost 0.1× the input price (0.05× on Opus 5.5 and Sonnet 5.5), writes 1.25×, kept 5 minutes and renewed by every hit, so a request every 15 s keeps it alive. OpenAI: automatic, reads 0.1× on GPT-5.6 and later, kept 30 minutes by default. Gemini: implicit caching on by default from 4,096 input tokens (the discount is not on the page read). Our own measurement fits: in the Agent SDK session about 95% of the input were cache reads (R20, Q16).
- ⚠️ Our analysis, not measured: caching needs the start of the input to stay the same. Sending the whole history keeps it (only the new report is uncached); sending only the last N turns (our local and browser paths, 3 turns) changes the input's beginning at every request, so only the rulebook can be cached. The cheaper form in tokens is therefore not always the cheaper one in money; this has to be measured per provider before the comparison's history rule is fixed.
- ✅ Speed: a session in one process has no start-up per decision (measured through the Agent SDK: Sonnet 3.3–3.9 s mean, D50). A process per call (`claude -p`, `codex exec`, `gemini -p`) adds the tool's start-up to every decision; not measured. Claude Code's `--bare` mode starts faster but does not use the subscription sign-in (API key only), and the docs say it will become the default for `-p`.
- ✅ Control and fairness: with a request per decision our code decides exactly what the model sees, the same for every company and for local models, with a bounded size. A session through a vendor's tool adds that tool's own system prompt, tools and background calls (most of the growth from 8.5k to 171k tokens over 16 reports was the Agent SDK's overhead, Q16), which differs per company (R13).
- ✅ Robustness: a request per decision has no state to lose and a failed request leaves nothing behind. A session dies with its process; the tools can resume from their transcript on the same machine.
- ✅ Paying: an API key is billed per token. On Claude subscription plans, Agent SDK, `claude -p` and third-party app usage draw from the plan's usage limits; a separate credit pool announced for 2026-06-15 was paused, and since 2026-10-07 Max, Ultra and Team plans include monthly API credits that apply when these tools run with an API key of the linked Console organisation (Anthropic support page). Third-party developers may not offer claude.ai sign-in for their products without approval (Agent SDK overview), so a sign-in on the user's own computer is personal use and not something a public site can provide. Codex: `codex exec` reuses the saved sign-in, which can be a ChatGPT plan; for automation the docs recommend an API key. Gemini CLI: its documentation restricts third-party use of its sign-in, and the session page says the CLI was replaced by the Antigravity CLI for unpaid and Google One users on 2026-06-18 (not checked further).
- ✅ Where the project stands: a session for Claude (`ClaudeSession`, Agent SDK, D10); a request per decision for everything else (`ChatSession`: OpenRouter with the whole history, D52; local servers and the browser's OpenRouter path with the last 3 turns, D61). A command-line adapter for the bridge is being built as a request per decision.

**Conclusion:** The two forms differ in where the history is kept, in start-up time and in how much the caller controls the model's input, not in whether the model reads the history again. All three companies offer both forms, but their sessions are not equivalent (a local agent tool with its own overhead, or state on the provider's server), while a request per decision is the same everywhere, including local models. For a comparison across companies the request per decision with one history rule for all models is the form that can be made equal (D52); the Claude experiments can keep the session (D10, D44). Which history rule (whole match or last N turns) is left open: Q18.

**Sources:**
- [Claude Code: run Claude Code programmatically (`claude -p`)](https://code.claude.com/docs/en/headless.md)
- [Claude Agent SDK: work with sessions](https://code.claude.com/docs/en/agent-sdk/sessions.md)
- [Claude Agent SDK overview (terms note)](https://code.claude.com/docs/en/agent-sdk/overview)
- [Anthropic: prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- [Claude support: use the Claude plan usage limits](https://support.claude.com/en/articles/15036540-use-the-claude-plan-usage-limits)
- [OpenAI: conversation state](https://developers.openai.com/api/docs/guides/conversation-state)
- [OpenAI: prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)
- [OpenAI Codex: non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode.md)
- [OpenAI Codex SDK](https://learn.chatgpt.com/docs/codex-sdk.md)
- [Google: Interactions API overview](https://aistudio.google.com/docs/interactions-overview)
- [Google: context caching](https://aistudio.google.com/docs/caching)
- [Gemini CLI: session management](https://geminicli.com/docs/cli/session-management/)
- [Gemini CLI: terms of service and privacy notice](https://geminicli.com/docs/tos-privacy)
- [Ollama: chat API](https://docs.ollama.com/api/chat)


### R22: A headless experiment runner and its first trial with Claude (2026-11-22)

**Question:** Can matches be played without a browser, with the real engine and AI layers, so that experiments can be run and repeated, and what does a first trial show?

The runner (`experiments/`, `npm run experiment -- <plan>`) plays a plan's matches in Node: seeded, sides swapped, paused or real-time AI timing (D4), a spend cap, resumable; it writes the browser's match log per match and a summary, and an analysis command reports win rates with Wilson intervals, casualties, latency and cost. Tested against a fake AI server (`tests/smoke/experiment.ts`, CASES 36). A match without AI is the same battle as in the browser (same hash, D65); a paused-timing match is reproducible given the same answers; a real-time match is not (answer times vary).

First trial with the real service, 4 matches of the pilot plan (2026-11-22; control, the fixed map, 150 soldiers, seed 1, paused timing; Sonnet through the Agent SDK on the author's subscription):

| West | East | Result (points) |
|---|---|---|
| rules | rules | East 618 : 34 |
| Sonnet | rules | East (rules) 344 : 135 |
| rules | Sonnet | East (Sonnet) 744 : 18 |

**Findings:**
- ✅ The runner works end to end with Claude: no failed request, no stopped layer; 28 and 32 LLM requests per match; answers 4.3 and 5.2 s on average (longest 9.3 s); about 2.5 minutes of wall time per LLM match in paused timing.
- ⚠️ Reported cost (the SDK's estimate at API prices; on a subscription it is usage against the plan's limit, not a bill): $2.31 and $2.72 per LLM side per 8-minute match, more than the $0.87 per 5-minute match of R20: the session's context grows with every report (Q16).
- ⚠️ The fixed map favours East (P11): East won all four matches. Sonnet still moved the margin in its favour on both sides (as West it lost by 209 instead of 584; as East it won by 726 instead of 584). One seed: a direction, not a result.
- ⚠️ What results from this runner can support: win rates and casualties against a baseline on the maps, objectives and seeds played, side balance, latency, failures and reported cost. What they cannot: a replication of an LLM match (a repeated match is a new sample), a fair comparison across providers (D64, Q18), a bill.

**Conclusion:** Experiments can now be run unattended. Before a full pilot the plan needs maps without a side bias (random maps by seed, or both), more than one objective, and a spend cap set from the measured cost.

**Sources:**
- `experiments/README.md`; `experiments/results/pilot-trial-2026-11-22/` (the trial's match logs and summary, not in the repository)


---

### R23: Do random maps favour a side? (2026-12-05)

**Question:** P11 found that the fixed map favours East. Are random maps fair, and how much does one map decide by itself, before any AI plays?

**How:** `experiments/plans/balance.json`: the rule heroes against the rule heroes, control objective (480 s), 150 soldiers a side, a new random map per seed, seeds 1000 to 1199, no AI; played from commit `95658fd` with a clean tree (`npm run experiment -- experiments/plans/balance.json`, then `npm run experiment:analyse`). Both side assignments of a seed are the same battle, so 200 battles.

| | |
|---|---|
| West wins / East wins / draws | 103 / 96 / 1 |
| West's share of the decisive battles | 51.8%, 95% Wilson interval 44.9% to 58.6% |
| West's margin in points | mean +26.5, SD 394.6 |
| Size of the margin | median 309.5 points; above 300 in 103 battles (52%); below 100 in 31 (16%) |
| Strata used for choosing seeds (D71) | balanced (below 100): 31 seeds; medium (100 to 300): 66; lopsided (above 300): 103 |

**Findings:**
- ✅ Over many random maps no side is favoured: the interval of West's share includes 50%.
- ⚠️ A single map with its start decides much: with the same commander on both sides, half of the battles end more than 300 points apart. A result on one map says little about the commander (as P11 showed for the fixed map).
- ✅ Playing every map with both side assignments cancels this in the average, and the rules' margin on a seed and side is a baseline to measure a commander against: what it gained over the rules there.
- ⚠️ The measure is the rule heroes' play. A map that is lopsided for them need not be for another commander.

**Conclusion:** random maps with both side assignments, seeds taken on purpose from balanced, medium and lopsided maps, and every result also reported against the rules' baseline of its seed and side (D71). The analysis writes that baseline (`baseline.csv`, `by_baseline.csv`).

**Related:** P11, R19 (how little it takes to flip a battle), R22, D71.

---

### R24: Experiment 4, what the LLM's answer time costs in real time (2026-12-23)

**Question:** In the experiments so far the battle waits for every LLM answer (paused timing, D71). Does the LLM still command as well when the battle runs on while it answers (D4)?

**How:** plan `experiment-4-realtime`: Sonnet against the rules, Haiku against the rules and Haiku against Opus, no tactical layer; control objective (480 s), 150 soldiers a side, the twelve random maps of the paused experiments, both side assignments: 24 matches per pairing, 72 in all, with real-time AI timing and a replay recorded per match. Code `22efd8d`, Agent SDK 0.3.286; played 2026-12-19 to 2026-12-23 on the author's computer. A real-time match is only kept if it was played in real time: a match that fell more than 1 s behind the clock (the computer slept), or in which an LLM answer took more than 60 s or a request failed (the internet connection dropped), was set aside and played again. 16 matches were played again for these reasons, each for a cause outside the game; in the 72 kept matches the largest lag is 0.12 s and the longest answer 35 s. The paused results are those of the same pairings on the same maps (`experiment-1-layers`, `experiment-2-llm-models`).

| Pairing | Real time: won / lost | Real time: average points [95% interval] | Paused: won / lost | Paused: average points [95% interval] |
|---|---|---|---|---|
| Sonnet vs rules | 22 / 2 | +405 [296, 508] | 22 / 2 | +332 [220, 454] |
| Haiku vs rules | 19 / 5 | +336 [235, 430] | 22 / 2 | +439 [302, 563] |
| Haiku vs Opus | 4 / 20 | −174 [−252, −106] | 5 / 19 | −144 [−249, −36] |

| LLM | Game seconds between a report and its orders (mean) | Longest | Reports skipped per match (of 32) |
|---|---|---|---|
| Sonnet | 3.2 | 10.3 | 0 |
| Opus | 7.0 | 35.3 | 1.4 |
| Haiku | 7.6 to 7.9 | 27.4 | 3.1 to 4.0 |

**Findings:**
- ✅ No pairing's result differs from its paused result by more than the intervals allow: the same winners, and every real-time interval overlaps the paused one. Sonnet against itself gave 8 to 16 at 24 matches (Experiment 1), so Haiku's 19 instead of 22 wins is inside the noise.
- ✅ Orders arrive 3 to 8 s after their report on average. A report is due every 15 s (D50), so an answer nearly always comes before the next report; when it does not, that report is skipped: never for Sonnet, 1 to 4 times in a match for Opus and Haiku.
- ⚠️ Haiku, the smallest model, is not the fastest here: its answers took longer than Sonnet's and as long as Opus's, so the experiment does not show a small fast model against a large slow one.
- ⚠️ A real-time match cannot be repeated (answer times vary, R22); the replays are its record.
- ✅ No request failed and no layer stopped in the 72 kept matches.

**Conclusion:** at a report every 15 s and answers of 3 to 8 s, real time costs the LLM nothing that 24 matches per pairing can show. The paused results stand for real-time play at this rhythm; a shorter report interval or a slower model would have to be measured again.

**Related:** D4, D50, D71, R22.

---

### R25: Experiment 2 extended, does the most capable model command better? (2026-12-24)

**Question:** Opus was the strongest of the three Claude models of D44 (`experiment-2-llm-models`). Does Claude Fable 5.2, the most capable Claude model, command better still?

**How:** Fable was added as a fourth Claude model for this experiment (the AI server, Match setup, the experiment runner; it needs Agent SDK 0.3.290). Plan `experiment-5-fable-clean`: Fable against the rules and Fable against Opus, no tactical layer; control objective (480 s), 150 soldiers a side, the same twelve random maps, both side assignments, paused AI timing: 24 matches per pairing, 48 in all. Code `7906e2f`, Agent SDK 0.3.290; played 2026-12-23 to 2026-12-24. The account's usage limit ran out twice during the run; the 2 matches in which an LLM was refused were set aside and played again.

| Pairing | Won / lost | Average points [95% interval] | Maps won from both sides / lost from both / the same seat won both |
|---|---|---|---|
| Fable vs rules | 23 / 1 | +639 [548, 715] | 11 / 0 / 1 |
| Fable vs Opus | 11 / 13 | +21 [−66, 106] | 2 / 3 / 7 |
| Fable vs Sonnet | 23 / 1 | +235 [162, 304] | 11 / 0 / 1 |
| Fable vs Haiku | 22 / 2 | +253 [178, 337] | 10 / 0 / 2 |

The last two rows are a second plan, `experiment-5b-fable-models`, of the same form (24 matches per pairing, 48 in all), played 2026-12-24 to 2026-12-25 with code `f9029c6`. Its last 14 matches were first played while the computer was asleep and got no answer from either model; by the rule of R24 they were set aside and played again.

**Findings:**
- ✅ Fable beats the rules as clearly as Opus did (Opus: 24 / 0, +702 [651, 744]; the intervals overlap).
- ⚠️ Against Opus no side is ahead: 11 to 13, and the interval of the average point difference includes 0. On 7 of the 12 maps the seat decided both matches, not the commander.
- ⚠️ The step from Sonnet to Opus showed in the results (Sonnet 3, Opus 21 of 24); the step from Opus to Fable does not at 24 matches. Either the two command equally well in this game, or the difference is smaller than this experiment can show.
- ✅ Sonnet and Haiku lose to Fable clearly, and on no map did Fable lose both matches. Opus beat the same two about as often (Sonnet 21 of 24 in `experiment-2-llm-models`, Haiku 19 of 24), so these two pairings do not separate Fable from Opus either.
- ✅ Fable's median answer took 4.7 s against the rules, 9.5 s against Opus, 5.3 s against Sonnet and 6.2 s against Haiku; Opus's 7.0 s, Sonnet's 3.6 s, Haiku's 4.4 s. No request failed in the 96 kept matches.

**Conclusion:** a more capable model is not a better commander here beyond Opus. What limits the result at that level is more likely the game (the map and the seat, the orders available, the rule layer that carries them out) than the model.

**Related:** D44, D71, R23, R24.

### R26: more maps for the pairings without a leader (2026-12-28)

**Question:** three pairings ended close at 24 matches: Fable against Opus (11 to 13, R25), Haiku against Sonnet (13 to 11, `experiment-2-llm-models`) and Sonnet against itself (17 to 31 over the 48 matches of `experiment-1-layers` and `experiment-1b-sonnet-mirror`). Is there a difference that 24 matches hide, and how large is the noise of a model against itself?

**How:** 72 more matches, of the form of all earlier ones (control objective, 480 s, 150 soldiers a side, random maps, both side assignments, paused AI timing, no tactical layer). Plan `experiment-2b-more-maps`: Haiku against Sonnet and Fable against Opus on the twelve seeds `experiment-1b-sonnet-mirror` had played (1041, 1006, 1010, 1042, 1012, 1011, 1046, 1013, 1015, 1051, 1014, 1018). Plan `experiment-1c-sonnet-mirror`: Sonnet against itself on a third set of twelve seeds (1056, 1016, 1020, 1065, 1017, 1022, 1074, 1019, 1023, 1092, 1021, 1027). Every set was chosen by the rule of D71 before any AI match: from the rules against the rules on seeds 1000 to 1199, the next four balanced, four medium and four lopsided maps. Code `f8257fd`, Agent SDK 0.3.290; played 2026-12-26 to 2026-12-28. During the run the account's own limit for Fable ran out; the matches in which Fable was refused, and those in which a model stopped answering, were set aside and played again by the rule of R24.

| Pairing | First maps | New 12 maps | All matches | Average points over all maps [95% interval] | Maps won from both sides / lost from both / the same seat won both |
|---|---|---|---|---|---|
| Fable vs Opus | 11 / 13 | 11 / 13, −8 [−93, 81] | 22 / 26 (48) | +6 [−56, 66] | 3 / 5 / 16 |
| Haiku vs Sonnet | 13 / 11 | 17 / 7, +103 [33, 173] | 30 / 18 (48) | +75 [32, 120] | 7 / 1 / 16 |
| Sonnet vs Sonnet | 17 / 31 (24 maps) | 13 / 11, +11 [−62, 79] | 30 / 42 (72) | −31 [−73, 9] | 5 / 11 / 20 |

The intervals over all maps are computed as the experiment analysis computes them (the average per map, a bootstrap over the maps), on the matches of the plans together.

**Findings:**
- ✅ Fable and Opus stay level: the second twelve maps gave the same 11 to 13 as the first, and the interval over 24 maps is narrower and still around 0. On 16 of the 24 maps the seat decided both matches. The conclusion of R25 holds at twice the matches.
- ⚠️ Haiku against Sonnet did not stay level: 17 to 7 on the new maps, 30 to 18 in all, and the interval of the average point difference is above 0. The smaller model is not the weaker commander here and may be the better one against Sonnet; against the rules the two win equally often (22 of 24), and against Opus both lose.
- ✅ Sonnet against itself is the measure of noise: 8 to 16, 9 to 15 and 13 to 11 on three sets of twelve maps. Over 72 matches the interval of the average point difference includes 0, as it must for one model on both sides. A result of 8 to 16 at 24 matches therefore says nothing by itself; this is the yardstick for every pairing of 24 matches in the experiments.
- ⚠️ Four requests got no answer within the time allowed (two of Fable, two of Opus, in `experiment-2b-more-maps`); each was asked again at the next report and the matches were kept. No other request failed.

**Conclusion:** doubling the matches settled one of the three questions in each direction: Fable and Opus are level in this game, Haiku is at least Sonnet's equal, and a model against itself can show 8 to 16 by chance. Differences of that size between two pairings of 24 matches are not findings.

**Related:** D44, D71, R24, R25.

### R27: Experiment 1, what the LLM and the decision models add (played 2026-12-05 to 2026-12-08)

Written on 2026-12-29; R27 to R29 record the three experiments that were played before R24.

**Question:** does an LLM command the heroes better than the built-in rules, and what does a decision model for each hero (Jev or Snap) add to it?

**How:** plan `experiment-1-layers` by the design of D71: one LLM (Claude Sonnet) alone, with Jev and with Snap, each against the rule heroes and against each other; Sonnet against itself as the measure of noise; the rules against themselves as each map's baseline. Control objective (480 s), 150 soldiers a side, random maps, both side assignments, paused AI timing. D71's six seeds were doubled on 2026-12-05 with the next two of each kind (balanced 1009, 1024, 1026, 1029; medium 1000, 1003, 1004, 1005; lopsided 1001, 1002, 1007, 1008): 24 matches per pairing, 192 in all, 168 of them with an LLM. Code: tag `experiment-1` (`23b1f5e`). Sonnet against itself was then played on twelve more seeds (`experiment-1b-sonnet-mirror`, 2026-12-08); its third set is R26.

| Pairing | Won / lost / drawn | Average points [95% interval] | Maps won from both sides |
|---|---|---|---|
| Sonnet vs rules | 22 / 2 / 0 | +332 [220, 454] | 10 of 12 |
| Sonnet + Jev vs rules | 21 / 3 / 0 | +417 [310, 517] | 9 of 12 |
| Sonnet + Snap vs rules | 21 / 3 / 0 | +389 [284, 469] | 9 of 12 |
| Sonnet + Jev vs Sonnet | 9 / 14 / 1 | +2 [−53, 56] | 0 |
| Sonnet + Snap vs Sonnet | 15 / 9 / 0 | +64 [−24, 139] | 4 |
| Sonnet + Jev vs Sonnet + Snap | 14 / 10 / 0 | +34 [−52, 134] | 3 |
| Sonnet vs Sonnet | 8 / 16 / 0 | −81 [−159, −8] | 1 |
| Sonnet vs Sonnet, twelve more maps | 9 / 15 / 0 | −21 [−78, 34] | 1 |

**Findings:**
- ✅ The LLM beats the rules in every form: 21 or 22 of 24. On the eight map sides where the rules lose to the rules on the other side (by 402 points on average), Sonnet alone won all eight, by 330 points on average: it turns a losing start around.
- ⚠️ What the decision models add could not be measured. Against the rules the three forms are within each other's intervals (the paired difference of Sonnet alone and Sonnet + Jev is −85 points [−209, 30]). Head to head, Sonnet + Jev against Sonnet is level, Sonnet + Snap against Sonnet leans to Snap with an interval that includes 0, and Jev against Snap is level.
- ⚠️ Sonnet against itself ended 8 to 16 with an interval below 0, although the two sides are the same commander. A difference of that size is therefore noise at 24 matches, and no difference between the three forms is larger than it. R26 gives the measure over 72 matches.
- ✅ No request failed in 192 matches. Median answer times: Sonnet 3.1 to 3.5 s, Jev 0.25 s, Snap 0.36 to 0.40 s; Snap's slowest answers took over 15 s, Jev's never over 1.3 s.

**Conclusion:** the strategic LLM is what beats the rules. The tactical layer on top of it changes the result by less than the experiment can tell from chance, at a cost of about a million tokens per side and match to a paid service; the later experiments therefore run without it.

**Related:** D60, D68, D71, R23, R26.

### R28: Experiment 2, does a larger LLM command better? (played 2026-12-06 to 2026-12-08)

**Question:** the three Claude models of D44 differ in size, speed and price. Does the larger one command better?

**How:** plan `experiment-2-llm-models`: Haiku and Opus against the rules (Sonnet's matches against the rules are Experiment 1's), and the three against each other, no tactical layer. The same twelve maps and settings as R27, paused AI timing: 24 matches per pairing, 120 in all. Code: tag `experiment-1`. Fable was added later as a fourth model (R25), and two pairings were played on twelve more maps (R26).

| Pairing | Won / lost | Average points [95% interval] | Maps won from both sides |
|---|---|---|---|
| Haiku vs rules | 22 / 2 | +439 [302, 563] | 10 of 12 |
| Opus vs rules | 24 / 0 | +702 [651, 744] | 12 of 12 |
| Haiku vs Sonnet | 13 / 11 | +47 [1, 97] | 2 |
| Sonnet vs Opus | 3 / 21 | −237 [−306, −161] | 0 |
| Haiku vs Opus | 5 / 19 | −144 [−249, −36] | 0 |

**Findings:**
- ✅ Opus is clearly the strongest of the three: it won every match against the rules, with a lead of 702 points against Haiku's 439 (the paired difference is 263 points [139, 403]), and 21 and 19 of 24 against Sonnet and Haiku.
- ⚠️ Haiku and Sonnet are not in the order of their size: 13 to 11 for Haiku, and both win 22 of 24 against the rules. On twelve more maps Haiku led 17 to 7 (R26).
- ✅ No request failed in 120 matches. Median answer times: Sonnet 3.2 to 3.4 s, Opus 4.1 to 5.7 s, Haiku 4.8 to 5.4 s; the smallest model was not the fastest here.

**Conclusion:** model capability shows in the game between Sonnet and Opus and not between Haiku and Sonnet. With R25 (Fable level with Opus) the picture is a step, not a slope: two groups, Haiku and Sonnet below, Opus and Fable above.

**Related:** D44, D71, R25, R26, R27.

### R29: Experiment 3, does the LLM's lead hold in the other objectives? (played 2026-12-19)

**Question:** Experiments 1 and 2 use the control objective. Does the LLM's lead over the rules hold in Base (destroy the enemy base) and Elimination (destroy the enemy army; at the time limit the side with more HP left wins)?

**How:** plan `experiment-modes`: Sonnet alone against the rules, and the rules against themselves as each map's baseline, in Base and in Elimination; the twelve maps of R27, both side assignments, paused AI timing: 24 matches per pairing and objective, 96 in all, 48 with an LLM. Code: tag `experiment-1`. The point difference of Control has no counterpart that compares across these objectives, so the results are given as matches won.

| Objective | Sonnet vs rules, won / lost | Maps won from both sides / each side once / lost from both | Average length, Sonnet's matches | Average length, rules vs rules |
|---|---|---|---|---|
| Base | 22 / 2 | 10 / 2 / 0 | 162 s | 255 s |
| Elimination | 17 / 7 | 6 / 5 / 1 | 495 s | 500 s |

**Findings:**
- ✅ In Base the lead holds as in Control (22 of 24 there too): Sonnet's two losses came on map sides where the rules lost as well, and it ends a match about a third sooner than the rules do against themselves.
- ⚠️ In Elimination the lead is smaller: 17 of 24, and the share of matches won over the maps is 0.71 [0.50, 0.88], an interval that reaches an even result. Nearly every match ran to the 500 s limit and was decided by the HP left (2 ended by elimination), so the objective as it is set measures who loses less, not who destroys the other.
- ✅ No request failed in 96 matches; Sonnet's median answer took 3.3 s.

**Conclusion:** the LLM's lead is not a property of the control objective: it holds where there is a place to take (Control, Base) and is weaker where the only aim is the enemy army.

**Related:** D30, D71, R27.

### R30: Experiment 5, the models of other companies against Claude's (2026-12-30)

**Question:** every experiment so far used Claude models. How do the models of other companies command against them (D52)?

**How:** D52 planned this comparison through OpenRouter with a key. It was played instead on sign-ins, as the Claude models are (D61): no API key and no paid request.
- Gemini: Google's Antigravity CLI (`agy` 1.6.6, print mode) on a Google AI Pro account's sign-in, as a command of the server's settings (`cli:<name>`, `CLI_HISTORY_TURNS=0`). A small wrapper keeps one Antigravity conversation per side and match: the first report goes with the rulebook, each later one alone into the same conversation. Models `gemini-4-carbon-low`, `gemini-4-neon-low`, `gemini-helium-low`, `gemini-4-hydrogen-low`: the low reasoning level.
- GPT: OpenAI's Codex CLI (0.180.0) on a free ChatGPT account's sign-in, the repository's `codex:<model>` session, Codex's default reasoning level. A free account reaches only `gpt-6-luna` of the GPT-6 models (Astra and Sol were refused), so the smallest model stands for OpenAI.
- Claude: the Agent SDK (0.3.290) as before.

No pairing plays the rules. Gemini's four models each play the Claude model at the same place in its line-up (the author's choice, 2026-12-29), Luna plays Haiku, Opus and Fable, and Luna plays Gemini Hydrogen. Control objective (480 s), 150 soldiers a side, both side assignments, paused AI timing, no tactical layer. Six maps, 12 matches per pairing, 96 in all:
- seeds 1024 and 1029, two of the twelve maps of R27;
- seeds 1397, 1245 and 1393, chosen from seeds 1200 to 1399 as the three on which both armies have the most nearly equal travel time to both points, with few mountains between them (a measure made for this experiment: the shortest way from each start zone to A and B with forest and swamp slowing it);
- a map drawn for this experiment (`experiments/plans/maps/experiment-5-designed.map.txt`): its eastern half is the western half turned by 180°, with a mountain west of A, its copy east of B and the other mountains at the edges. The author asked for it after judging the maps of seeds 1024 and 1029 not equal for the two sides although the rules against the rules end close on them.

Code `3c32db8`; played 2026-12-29 to 2026-12-30. Two matches of Carbon against Fable were set aside and played again by the rule of R24: in one Fable was refused by the account's limit, in the other Carbon's quota ran out before the end.

| Pairing | Won / lost | Average points | Maps won from both sides / lost from both / each side once |
|---|---|---|---|
| Gemini Carbon vs Fable | 10 / 2 | +156 | 4 / 0 / 2 |
| Gemini Neon vs Opus | 8 / 4 | +123 | 3 / 1 / 2 |
| Gemini Helium vs Sonnet | 9 / 3 | +253 | 3 / 0 / 3 |
| Gemini Hydrogen vs Haiku | 9 / 3 | +221 | 3 / 0 / 3 |
| GPT-6 Luna vs Haiku | 5 / 7 | −118 | 1 / 2 / 3 |
| GPT-6 Luna vs Opus | 2 / 10 | −222 | 0 / 4 / 2 |
| GPT-6 Luna vs Fable | 1 / 11 | −256 | 0 / 5 / 1 |
| GPT-6 Luna vs Gemini Hydrogen | 2 / 10 | −108 | 0 / 4 / 2 |

Average points: the first-named model's points minus the other's, averaged over its 12 matches. No interval is given: six maps are too few for the bootstrap over maps of the other experiments.

**Findings:**
- ⚠️ Gemini led Claude in every pairing: 36 of 48 matches, +188 points on average. A single pairing of 12 matches shows large differences only (R26: Sonnet against itself gave 8 to 16 at 24), so 8 to 4 is not a finding by itself; the total over 48 matches and four pairings is.
- ✅ GPT-6 Luna is close to Haiku (5 to 7) and clearly behind Opus (2 to 10), Fable (1 to 11) and Gemini Hydrogen (2 to 10). Among the three smallest models the order is Hydrogen, Haiku, Luna.
- ⚠️ The models are compared as they could be reached, not at equal settings: Gemini at its low reasoning level, Claude and GPT at their programs' defaults, OpenAI by its smallest model only. The result says how these configurations command in this game, not which company's model is better in general.
- ⚠️ The seat mattered on some maps whoever sat there: on seed 1029 East won 14 of 16 matches, on the drawn map West won 12 of 16 although its halves are copies of each other; on the other four maps the seats are within 10 to 6. Each pairing plays every map from both sides, so this does not favour a model.
- ✅ Three requests got no answer within 110 s (one each of Carbon, Luna and Fable); each was asked again at the next report and the matches were kept. In one match Haiku gave 24 orders instead of 32 because its heroes were dead by 360 s. Median answer: Carbon 10.6 s, Neon 10.0 s, Helium 5.5 s, Hydrogen 5.5 s, Luna 7.2 s; the Claude models against Gemini: Fable 10.7 s, Opus 7.3 s, Sonnet 3.7 s, Haiku 4.0 s; against Luna: Fable 5.4 s, Opus 6.1 s, Haiku 4.1 s.

**Conclusion:** the LLM's command of this game is not a property of Claude: Gemini's models at a low reasoning level beat the Claude models of the same place in the line-up, and a small GPT model plays level with the smallest Claude model. The order of the models inside one company (R25, R26) does not carry over to an order between companies.

**Related:** D52, D61, R24, R25, R26, R27.

## Problems log

Problems encountered during the project, how they were found, and how they were resolved. Status values: **Open**, **Workaround**, **Resolved**.

### P1: Jev API cannot be called from the browser (2026-10-01)
- **Context:** Feasibility research for layer 2 (R1).
- **Problem:** The project is fully client-side and hosted on GitHub Pages, so it has no backend. Browsers only let a web page call another domain's API if that API allows the page's origin (CORS). CORS preflight tests against `https://api.typesafe.ai/v1/systemone`:
  - `https://aakin21.github.io` → `400 Disallowed CORS origin`
  - `http://localhost:5173` (Vite dev server) → `400 Disallowed CORS origin`
  - `https://console.typesafe.ai` → `200`, allowed

  The API only accepts browser requests from TypeSafe's own console. Server-side calls (curl, Node.js) are not subject to CORS. The official JavaScript SDK targets Node.js 20+, not browsers.
- **Root cause:** Missing backend, not a Jev limitation. Even if CORS were allowed, calling the API from the browser would expose the API key to every visitor of the public demo.
- **Impact:** Jev cannot be called directly from the simulation running in the browser.
- **Resolution:** Route AI calls through a small proxy (D7), hosted as a Vercel serverless function (D8). This also keeps API keys off the client.
- **Status:** Workaround (2026-10-02): local development uses a Vite dev-server proxy that adds the key server-side; verified to reach TypeSafe's API. Vercel deployment (D8) still to do.

### P2: FPS collapses in dense clusters (2026-10-03)
- **Context:** testing the visual effects in stress mode (4,200 units).
- **Problem:** FPS drops to single digits late in the battle, also when units die and the count goes down.
- **Cause:** every frame, each unit checks every unit within its sight radius one by one, for courage and for the nearest enemy. When units crowd together (berserkers gathering at their rally point), this grows with the square of local density: about 1,500² checks per frame (R6).
- **Impact:** stress mode becomes unplayable late in the battle. Battle mode with large armies could hit the same limit.
- **Resolution:** faster neighbor queries with identical results (D31), implemented on branch `perf/neighbor-queries` and verified (R7): identical simulation, stress mode 2.4× faster engine time, FPS now rises as units die instead of collapsing. Staggered updates were rejected because they change the model.
- **Status:** Resolved on branch `perf/neighbor-queries` (2026-10-03); merged into `phase2/symmetry` on 2026-10-03 (`dd59fcb`)

### P3: Stress mode drops to ~1 FPS on some maps (2026-10-03)
- **Context:** testing the live demo after D31 was deployed.
- **Problem:** from about 40 s of match time FPS drops to ~1 and stays there for a while, with FX on or off and at any speed; it recovers later (~75 s in the author's run).
- **Cause:** berserkers locked on targets they cannot reach re-run a failed A* search every frame, each exploring their whole reachable region (R8). Present since Phase 1.
- **Impact:** stress mode unplayable on affected maps; any mode with enclosed areas could be hit.
- **Resolution:** skip A* when start and target are in different walkable regions (D32), identical results (R8). Deployed on `main` (tag `v1.11-perf-unreachable-paths`).
- **Status:** Resolved (2026-10-03) on `main`; merged into `phase2/symmetry` on 2026-10-03 (`dd59fcb`)

### P4: Battle-mode soldiers had unequal base courage (2026-10-03)
- **Context:** Battle mode gives both sides the same unit stats (D19).
- **Problem:** `updateCourage` took the base courage from the unit type, so east soldiers (berserker type) started from 100 instead of the warriors' 70 and fled later than west soldiers. The sides were not symmetric.
- **Impact:** every battle-mode measurement made before the fix favoured east: the D18 reflex test, the D19 test battle, the D23 win test and the first LLM vs LLM match (D3), which east won.
- **Resolution:** fixed in commit `0fa3310` (2026-10-03): in battle mode both sides use the warrior base courage. D18 and D23 re-measured with the fix (R10, 2026-10-06): D18 holds with a larger effect (48% fewer hero deaths instead of 35%); D23's "every match ended" did not hold even with the bug (stalls, solved by D33). The LLM vs LLM match (D3) is to be re-run by the author.
- **Status:** Resolved (2026-10-03); re-run of the D3 match pending (see also P5)

### P5: Late AI answers reached the next match (2026-10-07)
- **Context:** project-wide smoke test with fake AI answers (`../tests/smoke/ai.ts`, outside the repository).
- **Problem:** on a restart the old match's AI controllers were dropped but not stopped. A request still open at the restart could answer afterwards and order the new match's heroes, because heroes are found by side and number, which the new match reuses. Reproduced: an LLM answer released after a restart gave hero 1 of the new match a `retreat` order.
- **Impact:** matches were not independent: an AI match started by a restart while a request was open could begin with orders computed for the previous match. It is not known whether this happened in the first LLM vs LLM match (D3), the only live AI match logged so far; that match is re-run anyway (P4). Rule-only measurements (D18, D23, R10) ran headless without AI and are not affected. Experiments (Q11) need every match to start free of earlier requests.
- **Resolution:** AI controllers have a `dispose()` that the engine calls on every restart: no new requests, the open request is aborted and a late answer is dropped. Request timeouts were added at the same time, so paused AI timing (D4) cannot wait forever. Tested with fake answers: the late answer no longer changes the new match.
- **Status:** Resolved (2026-10-07, `v2.6.1-robustness`)

### P6: Other websites could use the local AI endpoints (2026-10-08)
- **Context:** second robustness pass, testing the access guard of D37 (`server/aiAccess.ts`) with a fake Agent SDK (`../tests/smoke/server2.ts`).
- **Problem:** the guard let every request addressed to `localhost` through without the password. While `npm run dev` runs, a page of any website open in the author's browser can send a "simple" cross-origin POST (no custom headers) to `http://localhost:5173/api/llm` or `/api/jev`. Such a request needs no CORS preflight, so it reaches the server and passed as local. The page cannot read the answer, but every request runs an LLM call on the author's Claude subscription or a Jev call on the author's quota. Reproduced: a POST with `Origin: https://evil.example` and `Host: localhost:5173` was passed on. Whether a browser blocks public sites from reaching `localhost` differs between browsers and versions (not verified here), so the guard must not rely on it.
- **Impact:** D37's assumption that requests to `localhost` are the author's own did not hold; the password only protected the tunnel. No sign that it was used.
- **Resolution:** a request that carries an `Origin` other than the app's own (same host) or the demo's (`AI_ALLOWED_ORIGINS`) is refused (403) before the local check; requests without an `Origin` (e.g. `curl` on this computer) still pass. Tested: other website → 403, sandboxed page (`Origin: null`) → 403; the app on `localhost` and `127.0.0.1`, the demo's origin, `curl`, and the app through the tunnel with the password → pass. The same pass made `/api/llm` refuse fields that are not text and fail waiting requests at once when their session ends.
- **Status:** Resolved (2026-10-08, `v2.6.2-robustness-2`) for other websites; further gaps below.
- **More gaps found (2026-10-09/10, seventh pass and a server review):** the guard compared the path as written while Vite's routes match it ignoring case and read it out of an absolute request target, so `POST /API/llm` and `POST http://host/api/llm` through the tunnel reached the LLM endpoint without the password (verified on the dev server: the endpoint answered instead of the guard). Fixed in `v2.8.3-robustness-7`. Still open: (1) the fix reads the path with dot segments resolved, while the routes match the raw path, so `/api/llm/../../x` and `/api/llm/%2e%2e/%2e%2e/x` still skip the guard (verified); (2) Vite 5 serves the repository's `.git/` through the tunnel (config, refs, and a reflog listing local commits), because its default `fs.deny` has no `.git` entry (Vite 6 adds it). Both matter only while the tunnel runs; to fix before the next tunnel test (`../HANDOFF.md`, outside the repository).

### P7: Visual effects changed the simulation's random numbers (2026-10-08)
- **Context:** third robustness pass; the real renderer was run in Node.js on a fake canvas next to the simulation (`../tests/smoke/render.ts`, outside the repository).
- **Problem:** the effects (blood drops and pools, corpse tilt, the walk phase of each new unit) drew from `Math.random`, which the simulation also uses (map, spawning, wave timing, patrol targets). With FX on, every hit and every new unit moved the simulation's random sequence, so the same seed gave a different battle. Measured with the same seed: no drawing and FX off gave the same battlefield, FX on a different one in classic mode with waves and in a battle with rule-based heroes (a control match and a short stress run happened to stay equal). The LLM controller's match id also drew one number when an AI side was attached.
- **Impact:** broke the rule that effects are rendering-only and never change results (D25). Single runs were not affected in a way that matters, since `Math.random` is not seeded (Phase 1 limitation: runs cannot be reproduced) and the shift does not favour a side. The seeded measurements (R7, R8, R10) ran headless without drawing and are not affected. It would have broken any seeded experiment run in the browser, e.g. the proposed seeded simulation for paired experiments, and comparisons of FX on and off.
- **Resolution:** effects use a random generator of their own (`src/rendering/effects/fxRandom.ts`), as the sound and the terrain art already did; the match id uses `crypto`. Verified with the same seed: no drawing, FX off and FX on give identical battlefields in all four cases, and attaching, ticking and disposing Jev and LLM controllers draws nothing from `Math.random`.
- **Status:** Resolved (2026-10-08, `v2.6.3-robustness-3`; local, not pushed yet)

### P8: The Haiku choice ran an older model generation (2026-10-10)
- **Context:** live tests by the author, Haiku on one side and Opus on the other (Jev + LLM), after the LLM endpoint started logging the model each session runs, every retry of the Claude CLI and each answer's time (dev server output).
- **Problem:** the menu's models were passed to the Agent SDK as the CLI's aliases. "opus" ran `claude-opus-5-5` (and "sonnet" `claude-sonnet-5-5`, seen in earlier match logs), but "haiku" ran `claude-haiku-4-5-20251001`, an older generation. Haiku's answers took 35.7 s and 70.3 s (API time 31.6 s and 70.3 s, no retries), Opus's 11.8 s and 4.5 s in the same matches; earlier today Sonnet answered in 3.6 s and Opus in 8.6 s (medians). One Haiku request ran past the endpoint's 110 s limit and failed. The cause of the slowness is not verified: the SDK's documentation says older models think with a fixed token budget, newer ones decide how much to think (adaptive); the output token counts in a match log would show it.
- **Impact:** with a report every 20 s, Haiku's orders arrived two to four reports late, so it could not play in real time, and a model comparison (D29, Q11) would have compared generations, not model sizes. Matches with Haiku before this fix are not comparable with Sonnet or Opus matches.
- **Resolution:** D44: every menu model maps to a pinned model id of the 5.5 generation. The diagnostics in the dev server output stay, so the model actually running is visible in every session.
- **Status:** Resolved (2026-10-10); a live check that Haiku 5.5 answers on the author's account is pending.

### P9: Simulation results depend on the speed setting and the frame rate (2026-10-25)
- **Context:** second agent hunt of the engine (`tests/smoke/agents/hunt-1025/engine/speed.ts`, `speedmatch.ts`), fake AIs only.
- **Problem:** the engine advances by the real frame time times the speed setting (`deltaTime = min(frame time, 0.1) × speed`, `SimulationEngine` loop), a variable time step kept from Phase 1. Rules that act "every X seconds" lose the time that passed beyond X at each event: an attack resets its cooldown to 1 s (`Combat.ts`, `Objectives.ts`) instead of carrying the overshoot, so with larger steps hits come late and the delays add up (with 0.4 s steps a unit hits at 1.2, 2.4, 3.6 s instead of 1, 2, 3 s). Measured in a 60 s duel: 60 hits at 60 Hz 1x, 59 with the tests' 1/30 s step, 57 at 4x (−5%), 50 at 4x with slow frames (−17%); walking scales correctly (20.00 tiles at every step). The same seeds at another speed also play different matches (6 rule matches: 529 losses at 1x, 925 at 4x), partly through this bias and partly because any change in step size changes a chaotic battle (R19). Even at 1x the step follows the real frame time, so the same match can end differently on two runs or machines.
- **Impact:** matches played at different speeds or on a loaded machine are not comparable (Q11, the D4 Paused/Real-time comparison); seeded experiments are not reproducible outside the headless tests, which use a fixed step. Points can also be scored past the time limit within the last step (up to 0.6 at a 0.4 s step).
- **Resolution:** proposed: a fixed time step (the simulation always steps 1/60 s; a higher speed runs more steps per frame, a slow machine slows the game instead of enlarging the step), the standard game-loop practice ("Fix Your Timestep", Glenn Fiedler); battle results change once, classic mode (D19) to be decided. A one-line carry of the cooldown overshoot was rejected by the author as a patch. The author will research it before deciding.
- **Status:** Resolved (2026-11-22) by D65: a fixed step of 1/60 s in both modes. Same seed, same match at every speed and frame rate (six rule matches: 529 losses at 1x, 4x and 4x with slow frames; 60 hits in the duel everywhere); a control match ends at exactly 480.000 s

### P10: Classic mode is not identical to Phase 1 (2026-10-27)
- **Context:** third agent hunt of the engine: Phase 1 (`5a96495`) and the current code run side by side with the same seeds and no orders, every unit compared every step (`tests/smoke/agents/hunt-1027/engine/phase1.ts`), fake AIs only.
- **Problem:** since commit `3e1e78e` (2026-10-02, Phase 2 step 3) a unit standing on a mountain tile walks out at half speed (`MOUNTAIN_ESCAPE_SPEED` in `src/engine/UnitHelpers.ts`), in classic mode too; in Phase 1 its speed there was 0 and it stayed. A smoothed path can cut a mountain corner, so 0–10 of about 900 units per 300 s classic match step on one. 10 of 12 seeded runs (classic and stress) were identical to Phase 1; with only that speed set as in Phase 1, 12 of 12 were identical over 400 s (up to 3,594 units, 10 waves), also with user orders. `same.ts` could not show it, since it compares the code with its own earlier versions, not with Phase 1.
- **Impact:** D19 (Classic keeps Phase 1 behaviour) does not hold exactly; Phase 1 results reproduced in classic mode can differ. No other difference to Phase 1 was found.
- **Resolution:** to be decided by the author: restore Phase 1 in classic mode (speed 0 on mountains outside battle mode), or record the escape speed as an accepted exception to D19. Nothing changed yet.
- **Status:** Open

### P11: The fixed map favours East (2026-11-22)
- **Context:** the first runs of the experiment runner (R22): rule heroes against rule heroes, control objective, 150 soldiers per side.
- **Problem:** on the fixed map (D5) East won 17 of 20 seeded matches (West's share 0.15, 95% interval 0.05 to 0.36); on random maps the sides were even (East 11 of 20). In the trial with Claude, East won all four matches on the fixed map whoever commanded it. Why the fixed map does this (the terrain around a control point, the ways to it, the start positions) has not been looked into.
- **Impact:** a result on the fixed map with one side assignment says more about the side than about the commander. Every comparison needs both side assignments (Q9, R13), and the fixed map alone is a poor basis for experiments.
- **Resolution:** proposed: experiments use random maps by seed (or both kinds) with sides swapped; find out what in the fixed map causes it before using it as the reference map.
- **Status:** Workaround (2026-12-05): the experiments use random maps with both side assignments, seeds chosen by the rules' margin (D71, R23: over 200 random maps no side is favoured, though a single map decides much). What in the fixed map favours East is still not looked into


---

## Open questions

| # | Question | Notes / current thinking |
|---|---|---|
| Q1 | What command set will layers 2 and 3 control? | Answered by D13, D14 |
| Q2 | How do layers 2 and 3 interact when they disagree? | Answered by D15 |
| Q3 | What surrounding information is passed to Jev? | Answered by D26 (replaces D21, applies R5: local force ratio and trend, the LLM's order and its age, previous decision); map form by R11; allied heroes added by D54; widened to 40 tiles (enemy groups, way ahead, strays) by D60 |
| Q4 | How is the full map summarized for the LLM? | Answered by D26 (replaces D22, applies R5: complete rulebook, computed per-sector values, recent events, previous plan); rulebook limited to mechanics by D43 and D56 |
| Q5 | Proxy hosting for the live demo | Answered by D8 (Vercel) |
| Q6 | Real-time mode: how does the speed multiplier interact with latency? | Answered by D4: speed setting stays; at higher speed more game time passes before an answer arrives. Response times are recorded |
| Q7 | Real-time mode: a new decision is due but the previous one hasn't arrived | Answered: skip it and count it, for both layers (D21, kept by D26; the match log records skipped requests). Seen in practice: 4 skipped LLM requests in one match at a 20 s interval, one reason for D50 |
| Q8 | Does the latency mode apply to both AI layers? | Answered by D4: yes, both Jev and the LLM |
| Q9 | Agent vs Agent: same model on both sides, or different models? | Suggestion: both. A mirror match is the control experiment. |
| Q10 | Does wave spawning stay in the symmetric setup? | Answered by D19 and D30 (D12 superseded): waves stay only in Classic mode; Battle mode has no waves and its bases are passive, without reinforcements |
| Q11 | Which metrics will the thesis report? | Win rate, casualties, survival time, decision latency, skipped decisions, cost. Requires headless mode and export.. AI-vs-AI benchmarks use many seeded matches, side swaps, several maps and a baseline (R13). The experiments' design is D71 (2026-12-05); the analysis reports the score and the margin with intervals over seeds, paired differences, and results by the rules' baseline (R23). Conditions now also include the tactical model (Jev or SubQ Snap, D51) and, in a separate experiment, LLMs of different companies through OpenRouter (D52) |
| Q12 | How should the layer 2 decision frequency relate to Jev latency (~0.3–0.7 s)? | Answered: every 4 s, one request per side for all its heroes (D21, kept by D26). Measured latency (median 545 ms, longest 1,028 ms, R14) is well inside the 4 s interval |
| Q13 | What are Jev's real end-to-end latency and token cost per call? | Latency answered by R14 (author's logs of 2026-10-10, 250 requests: median 545 ms, 90th percentile 712 ms, longest 1,028 ms; about 6,400 input tokens per request). Cost: the author's dashboards show about $0.20 for Jev and SubQ Snap together over 300–400 matches (2026-10-18, R20) |
| Q14 | How large is the Vercel cold start in practice? | Measure after deployment (D8) |
| Q15 | Is cross-match learning (D11) feasible, and how should it be built? | Research: lesson format and size limit, summarizing old lessons, effect of a fixed vs varied map (risk of map-specific lessons), fairness in Agent vs Agent, keeping other experiments independent (learning off). Related work: Reflexion (Shinn et al., 2023). Proposed form: D49 (lessons per model written by the LLM, R13). Closed without an answer: cross-match learning is dropped (D49 rejected, 2026-12-08) |
| Q16 | Does the persistent LLM session slow down as history grows over a match? | Partly measured (author's logs of 2026-10-18, Sonnet through the Agent SDK): the context grows from ~8.5k to ~171k tokens over 16 reports, ~95% of it cache reads; most of the growth is the Agent SDK's own overhead, not our ~3k-token report. Answer time against context size not yet analysed. The stateless OpenRouter path (D52) must resend or summarise the history |
| Q17 | What causes the one-time ~165 ms frame in stress mode (R7)? | Same in both versions, so not D31. Likely many berserkers re-pathing at once when the warriors are wiped out. Not the unreachable-target searches of P3: the frame remains after D32 (R8). Profile that frame |
| Q18 | One session or a request per decision for the experiments, and how much history does a request carry? | R21: the model reads the history in both forms; they differ in where it is kept, start-up time and control over the input. For the system as it runs, answered by D64 (each provider's own session where it has one; local models a request per decision with the last 3 turns). Still open for the experiments: the comparison across companies would need one form and one history rule for every model (D52). Open: the whole match or the last N turns (caching favours a stable beginning, a small context window favours few turns), to be measured per provider; whether Claude should also be run as a request per decision so that it is compared under the same rule |
