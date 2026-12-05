"""The trainer of the commander that also plans (D66), built on ml/ppo.py (read that one first).

    ml/.venv/bin/python ml/ppo_plan.py --updates 2000 --name plan

Two policies learn together, with the division of work the LLM and the tactical layer have:

  - the PLANNER, after every report (15 s): from the whole-map report it gives each hero of the
    side a plan, one hero after the other, each knowing the plans already given ("hero 1 to
    point A, so heroes 2 and 3 to point B"). A plan is one of the orders.
  - the TACTICIAN, every 4 s: for each hero, from the hero's surroundings, the report and the
    hero's plan, it chooses the order: "follow the plan", or any other order.

Both are judged by the same reward. A plan is judged by what followed it: the reward that came
after the plan was made, against what the planner's critic expected.

A plan made from the report of second 15 starts with the decision of second 16 (the next
decision of the tactician): up to 3 s later than the LLM's order would start with no latency.
"""

import argparse
import copy as copies
import csv
import os
import time
from collections import deque

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from export import write_model
from ppo import Battle, Commander, HERE


def arguments():
    p = argparse.ArgumentParser()
    p.add_argument("--name", default="plan")
    p.add_argument("--objective", default="control", choices=["control", "base", "elimination"])
    p.add_argument("--map", default="random", choices=["random", "fixed"],
                   help="random: a new map every match, sides even; fixed: the fixed map, which "
                        "favours East (P11)")
    p.add_argument("--updates", type=int, default=2000)
    p.add_argument("--envs", type=int, default=10)
    p.add_argument("--steps", type=int, default=120)
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--lr", type=float, default=3e-4)
    p.add_argument("--gamma", type=float, default=0.995)
    p.add_argument("--gae-lambda", type=float, default=0.95)
    p.add_argument("--clip", type=float, default=0.2)
    p.add_argument("--epochs", type=int, default=4)
    p.add_argument("--minibatches", type=int, default=4)
    p.add_argument("--entropy", type=float, default=0.01)
    p.add_argument("--value-weight", type=float, default=0.5)
    p.add_argument("--max-grad-norm", type=float, default=0.5)
    p.add_argument("--hidden", type=int, default=256)
    p.add_argument("--copy-every", type=int, default=10)
    p.add_argument("--shaping-until", type=float, default=1.0)
    p.add_argument("--shaping-floor", type=float, default=0.0,
                   help="the points helper never fades below this")
    p.add_argument("--follow-bias", type=float, default=5.0,
                   help="how much the untrained tactician prefers 'follow the plan' (5: about "
                        "80%% of its choices; 0: no more than any other order)")
    p.add_argument("--imitate", type=int, default=0,
                   help="the first so many updates are lessons: a simple hand-written commander "
                        "plays (ml/scripted.py: heroes 1 and 3 to the first place, hero 2 to the "
                        "second, and follow the plan) and the policy learns to choose as it does; "
                        "after them the policy plays and learns by itself as usual")
    p.add_argument("--imitate-noise", type=float, default=0.15,
                   help="in the lessons, how often a choice is the policy's own instead, so that "
                        "the lessons also show what to do after a mistake")
    p.add_argument("--imitate-spread", type=float, default=0.2,
                   help="in the lessons, the share of likelihood left to the other choices")
    p.add_argument("--teacher", default="9,10,9",
                   help="the teacher's plan for heroes 1, 2 and 3 (9 and 10: the two places)")
    p.add_argument("--teacher-reacts", action="store_true",
                   help="the teacher attacks while enemies are near the hero (the rule heroes' "
                        "own reflex) and follows the plan otherwise; without it, it always "
                        "follows the plan")
    p.add_argument("--gather", type=float, default=0.0,
                   help="weight of a helper reward for collecting stray soldiers (the change of "
                        "the share of the side's soldiers with no hero in sight); 0: none")
    p.add_argument("--start-from", default=None, help="a copy (.pt) to go on from")
    p.add_argument("--stop-at", type=float, default=1.0,
                   help="stop once this share of the last 100 matches was won")
    p.add_argument("--guard", type=float, default=0.0,
                   help="go back to the best policy so far when the win rate of the last 200 "
                        "matches stays this far below its best for --guard-updates updates in "
                        "a row (0: never). A run that only gets worse (plan-elimination: 55%% "
                        "to 4%%) then loses some updates, not everything; a dip that passes is "
                        "left alone, as a policy may get worse on its way to a better one")
    p.add_argument("--guard-updates", type=int, default=30,
                   help="how long the win rate must stay that low before the run goes back")
    p.add_argument("--guard-lr", type=float, default=0.8,
                   help="the learning rate's factor each time the run goes back (not below "
                        "0.3 of the plan's in all)")
    p.add_argument("--self-play", type=float, default=0.0,
                   help="the share of the matches played against the policy's own earlier "
                        "selves instead of the rules (0: none). The policy as it is at the start "
                        "and then every --pool-every updates is kept as a model file (the "
                        "run's pool/), and plays as the game plays a model file. The win rate "
                        "shown, the guard and --stop-at count the matches against the rules only")
    p.add_argument("--pool-every", type=int, default=20,
                   help="updates between two earlier selves kept")
    p.add_argument("--pool-size", type=int, default=20,
                   help="the earlier selves kept at most (the oldest but the first goes)")
    p.add_argument("--pool-latest", type=float, default=0.5,
                   help="of the matches against earlier selves, the share against the latest")
    return p.parse_args()


def ppo_step(net, optimizer, args, obs, mask, chosen, old_logprob, advantage, target):
    """One pass of PPO's learning over a set of choices; returns the last entropy and loss."""
    count = obs.shape[0]
    entropy_seen, value_seen = 0.0, 0.0
    if count < 8:
        return entropy_seen, value_seen
    for part in torch.randperm(count).chunk(args.minibatches):
        if part.numel() < 2:
            continue
        _, new_logprob, entropy, new_value = net.choose(obs[part], mask[part], chosen[part])
        ratio = (new_logprob - old_logprob[part]).exp()
        adv = advantage[part]
        adv = (adv - adv.mean()) / (adv.std() + 1e-8)
        policy_loss = -torch.min(
            ratio * adv, torch.clamp(ratio, 1 - args.clip, 1 + args.clip) * adv).mean()
        value_loss = 0.5 * ((new_value - target[part]) ** 2).mean()
        loss = policy_loss + args.value_weight * value_loss - args.entropy * entropy.mean()
        optimizer.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), args.max_grad_norm)
        optimizer.step()
        entropy_seen, value_seen = entropy.mean().item(), value_loss.item()
    return entropy_seen, value_seen


def main():
    args = arguments()
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    folder = os.path.join(HERE, "runs", args.name)
    os.makedirs(folder, exist_ok=True)
    extra = {"plans": True, "objective": args.objective, "map": args.map}
    if args.gather > 0:
        extra["gather"] = args.gather

    battles = [Battle(i) for i in range(args.envs)]
    spec = battles[0].ask({"cmd": "spec", **extra})
    FEATURES, ACTIONS = len(spec["features"]), len(spec["actions"])
    PLANS, REPORT, H = len(spec["plans"]), len(spec["report"]), spec["heroes"]
    FOLLOW = ACTIONS - 1  # the tactician's extra order: follow the plan
    PLAN_IN = REPORT + H + H * PLANS  # the report, which hero, the plans already given

    tactician = Commander(FEATURES, ACTIONS, args.hidden)
    planner = Commander(PLAN_IN, PLANS, args.hidden)
    # At first the tactician follows the plan about four times in five (as the tactical layer's
    # usual answer is to go on with the LLM's order), so that a plan is carried out and the
    # planner can learn what its plans lead to; the tactician learns where to leave the plan.
    # Without this it chose "follow" as rarely as any other order (1 in 37) and plans changed
    # nothing (the run plan-control-nobias).
    with torch.no_grad():
        tactician.actor[-1].bias[FOLLOW] = args.follow_bias
    if args.start_from:
        copy = torch.load(args.start_from)
        tactician.load_state_dict(copy["tactician"])
        planner.load_state_dict(copy["planner"])
    opt_t = torch.optim.Adam(tactician.parameters(), lr=args.lr, eps=1e-5)
    opt_p = torch.optim.Adam(planner.parameters(), lr=args.lr, eps=1e-5)
    print(f"{args.objective}: tactician {FEATURES} values -> {ACTIONS} orders, planner {PLAN_IN} "
          f"values -> {PLANS} plans, {args.envs} battles at once", flush=True)

    T, N = args.steps, args.envs
    obs = torch.zeros((T, N, H, FEATURES))
    masks = torch.zeros((T, N, H, ACTIONS))
    alive = torch.zeros((T, N, H))
    chosen = torch.zeros((T, N, H), dtype=torch.long)
    logprobs = torch.zeros((T, N, H))
    values = torch.zeros((T, N, H))
    rewards = torch.zeros((T, N))
    ended = torch.zeros((T, N))
    # The planner's notes, at the decisions where plans were made
    p_obs = torch.zeros((T, N, H, PLAN_IN))
    p_masks = torch.zeros((T, N, H, PLANS))
    p_chosen = torch.zeros((T, N, H), dtype=torch.long)
    p_logprobs = torch.zeros((T, N, H))
    p_values = torch.zeros((T, N, H))
    p_made = torch.zeros((T, N))
    # In the lessons: what the teacher would have chosen
    teach = torch.zeros((T, N, H), dtype=torch.long)
    p_teach = torch.zeros((T, N, H), dtype=torch.long)
    teacher_plan = [int(x) for x in args.teacher.split(",")]
    NEAR = spec["features"].index("hero.enemies_nearby")

    def view_of(battle, answer):
        v = answer["views"][battle.side]
        return {"obs": torch.tensor(v["obs"], dtype=torch.float32),
                "mask": torch.tensor(v["mask"], dtype=torch.float32),
                "alive": torch.tensor(v["alive"], dtype=torch.float32),
                "due": bool(v["planDue"]),
                "report": torch.tensor(v["report"], dtype=torch.float32),
                "plan_mask": torch.tensor(v["planMask"], dtype=torch.float32)}

    for b in battles:
        b.send_reset(args.seed, 1.0, extra)
    now = [view_of(b, b.receive()) for b in battles]

    def keep_copy(update, matches):
        os.makedirs(os.path.join(folder, "copies"), exist_ok=True)
        torch.save({"kind": "plan", "objective": args.objective, "map": args.map,
                    "hidden": args.hidden,
                    "tactician": tactician.state_dict(), "planner": planner.state_dict(),
                    "update": update, "matches": matches},
                   os.path.join(folder, "copies", f"update_{update:04d}.pt"))

    keep_copy(0, 0)
    recent = deque(maxlen=200)  # the matches against the rules
    recent_selves = deque(maxlen=200)  # the matches against earlier selves
    pool = []  # the earlier selves' model files, the oldest first

    def add_to_pool(update, matches):
        path = os.path.join(folder, "pool", f"update_{update:04d}.model")
        write_model({"kind": "plan", "objective": args.objective, "map": args.map,
                     "hidden": args.hidden, "tactician": tactician.state_dict(),
                     "planner": planner.state_dict(), "update": update, "matches": matches},
                    args.name, path)
        pool.append(path)
        if len(pool) > args.pool_size:
            os.remove(pool.pop(1))

    def next_opponent():
        # None: the rules; else an earlier self, the latest one about half the time
        if not pool or np.random.rand() >= args.self_play:
            return None
        if np.random.rand() < args.pool_latest:
            return pool[-1]
        return pool[np.random.randint(len(pool))]

    if args.self_play > 0:
        add_to_pool(0, 0)

    def next_side():
        # The side the policy loses more often as is played more often (the fixed map favours
        # East, P11: a policy that wins as East and loses as West has half the game to learn).
        # At least one match in five is still played as the other side.
        lost = {}
        for s in ("west", "east"):
            games = [r[0] for r in recent if r[2] == s]
            lost[s] = 1.0 - (float(np.mean(games)) if len(games) >= 5 else 0.5) + 0.05
        share = min(0.8, max(0.2, lost["west"] / (lost["west"] + lost["east"])))
        return "west" if np.random.rand() < share else "east"

    played = 0
    best = {"wins": -1.0, "tactician": None, "planner": None}
    guard_scale = 1.0  # lowered each time the run goes back to its best policy
    low = 0  # updates in a row with the win rate that far below its best
    started = time.time()
    progress = open(os.path.join(folder, "progress.csv"), "w", newline="")
    table = csv.writer(progress)
    table.writerow(["update", "matches", "win_rate_mean_of_sides_last_200", "margin_last_200", "shaping",
                    "entropy", "plan_entropy", "follows_plan", "seconds", "win_rate_as_west",
                    "win_rate_as_east"])
    hero_onehot = torch.eye(H)

    for update in range(1, args.updates + 1):
        done_share = (update - 1) / args.updates
        shaping = max(args.shaping_floor, 1.0 - done_share / args.shaping_until)
        for o in (opt_t, opt_p):
            o.param_groups[0]["lr"] = args.lr * (1.0 - 0.9 * done_share) * guard_scale
        p_made.zero_()
        lesson = update <= args.imitate
        if lesson:
            for o in (opt_t, opt_p):
                o.param_groups[0]["lr"] = 1e-3

        # ---- 1. PLAY ----
        for t in range(T):
            due = [i for i, v in enumerate(now) if v["due"]]
            plans = {}
            if due:
                # The planner: hero after hero, each knowing the plans given before it
                report = torch.stack([now[i]["report"] for i in due])
                pm = torch.stack([now[i]["plan_mask"] for i in due])
                living = torch.stack([now[i]["alive"] for i in due])
                given = torch.zeros((len(due), H, PLANS))
                picks = torch.zeros((len(due), H), dtype=torch.long)
                for h in range(H):
                    x = torch.cat([report, hero_onehot[h].expand(len(due), H),
                                   given.reshape(len(due), -1)], dim=1)
                    with torch.no_grad():
                        a, lp, _, val = planner.choose(x, pm[:, h])
                    if lesson:
                        wanted = torch.full_like(a, teacher_plan[h])
                        wanted = torch.where(pm[:, h, teacher_plan[h]] > 0, wanted,
                                             torch.zeros_like(a))
                        own = torch.rand(len(due)) < args.imitate_noise
                        a = torch.where(own, a, wanted)
                        for k, i in enumerate(due):
                            p_teach[t, i, h] = wanted[k]
                    given[:, h] = F.one_hot(a, PLANS).float() * living[:, h:h + 1]
                    picks[:, h] = a
                    for k, i in enumerate(due):
                        p_obs[t, i, h], p_masks[t, i, h] = x[k], pm[k, h]
                        p_chosen[t, i, h], p_logprobs[t, i, h], p_values[t, i, h] = a[k], lp[k], val[k]
                for k, i in enumerate(due):
                    p_made[t, i] = 1.0
                    plans[i] = picks[k].tolist()
                    # The hero's values as they are with the new plan (the environment sent
                    # them before the plan was made): the plan, its age 0, "follow" allowed
                    for h in range(H):
                        if living[k, h] > 0:
                            now[i]["obs"][h, -(PLANS + 1):-1] = given[k, h]
                            now[i]["obs"][h, -1] = 0.0
                            now[i]["mask"][h, FOLLOW] = 1.0

            obs[t] = torch.stack([v["obs"] for v in now])
            masks[t] = torch.stack([v["mask"] for v in now])
            alive[t] = torch.stack([v["alive"] for v in now])
            with torch.no_grad():
                a, lp, _, val = tactician.choose(obs[t], masks[t])
            if lesson:
                # The teacher follows the plan wherever a hero has one
                wanted = torch.where(masks[t][:, :, FOLLOW] > 0,
                                     torch.full_like(a, FOLLOW), torch.zeros_like(a))
                if args.teacher_reacts:
                    wanted = torch.where(obs[t][:, :, NEAR] > 0, torch.full_like(a, 3), wanted)
                teach[t] = wanted
                own = torch.rand(a.shape) < args.imitate_noise
                a = torch.where(own, a, wanted)
            chosen[t], logprobs[t], values[t] = a, lp, val
            for i, b in enumerate(battles):
                request = {"cmd": "step", "actions": {b.side: a[i].tolist()}}
                if i in plans:
                    request["plans"] = {b.side: plans[i]}
                b.send(request)
            for i, b in enumerate(battles):
                answer = b.receive()
                rewards[t, i] = answer["rewards"][b.side]
                ended[t, i] = 1.0 if answer["done"] else 0.0
                if answer["done"]:
                    info = answer["info"]
                    (recent_selves if b.opponent else recent).append(
                        (1.0 if info["winner"] == b.side else 0.0, info["margin"][b.side], b.side))
                    played += 1
                    b.send_reset(args.seed, shaping, extra, next_side(), next_opponent())
                    answer = b.receive()
                now[i] = view_of(b, answer)

        # ---- 2. JUDGE ----
        with torch.no_grad():
            next_value = tactician.value(torch.stack([v["obs"] for v in now]))
            advantages = torch.zeros((T, N, H))
            running = torch.zeros((N, H))
            for t in reversed(range(T)):
                goes_on = (1.0 - ended[t]).unsqueeze(-1)
                after = next_value if t == T - 1 else values[t + 1]
                surprise = rewards[t].unsqueeze(-1) + args.gamma * after * goes_on - values[t]
                running = surprise + args.gamma * args.gae_lambda * goes_on * running
                advantages[t] = running
            returns = advantages + values
            # A plan: the reward that followed it, against what the planner's critic expected
            p_advantages = returns - p_values

        # ---- 3. LEARN ----
        keep = alive.reshape(-1) > 0
        plan_keep = (p_made.unsqueeze(-1) * alive).reshape(-1) > 0
        flat = lambda x, size=None: x.reshape(-1) if size is None else x.reshape(-1, size)
        if lesson:
            # A lesson: make the teacher's choice more likely (cross-entropy), and let the
            # critic learn what such play is worth
            def learn(net, optimizer, o, m, wanted, target):
                seen = 0.0
                for _ in range(args.epochs):
                    for part in torch.randperm(o.shape[0]).chunk(args.minibatches):
                        scores = net.actor(o[part])
                        scores = torch.where(m[part] > 0, scores, torch.full_like(scores, -1e8))
                        # Not all the way: a share of the likelihood stays spread over the
                        # other choices, so that the policy still tries them afterwards
                        valid = m[part] / m[part].sum(-1, keepdim=True)
                        goal = ((1 - args.imitate_spread) * F.one_hot(wanted[part], scores.shape[-1])
                                + args.imitate_spread * valid)
                        miss = -(goal * F.log_softmax(scores, -1) * m[part]).sum(-1).mean()
                        value_loss = 0.5 * ((net.value(o[part]) - target[part]) ** 2).mean()
                        optimizer.zero_grad()
                        (miss + args.value_weight * value_loss).backward()
                        nn.utils.clip_grad_norm_(net.parameters(), args.max_grad_norm)
                        optimizer.step()
                        seen = miss.item()
                return seen
            entropy = learn(tactician, opt_t, flat(obs, FEATURES)[keep], flat(masks, ACTIONS)[keep],
                            flat(teach)[keep], flat(returns)[keep])
            plan_entropy = learn(planner, opt_p, flat(p_obs, PLAN_IN)[plan_keep],
                                 flat(p_masks, PLANS)[plan_keep], flat(p_teach)[plan_keep],
                                 flat(returns)[plan_keep])
        for _ in range(0 if lesson else args.epochs):
            entropy, _ = ppo_step(
                tactician, opt_t, args, flat(obs, FEATURES)[keep], flat(masks, ACTIONS)[keep],
                flat(chosen)[keep], flat(logprobs)[keep], flat(advantages)[keep],
                flat(returns)[keep])
            plan_entropy, _ = ppo_step(
                planner, opt_p, args, flat(p_obs, PLAN_IN)[plan_keep],
                flat(p_masks, PLANS)[plan_keep], flat(p_chosen)[plan_keep],
                flat(p_logprobs)[plan_keep], flat(p_advantages)[plan_keep],
                flat(returns)[plan_keep])

        by_side = {s: [r[0] for r in recent if r[2] == s] for s in ("west", "east")}
        west, east = (float(np.mean(v)) if v else float("nan") for v in by_side.values())
        # The win rate that counts: the mean of the two sides, however often each was played
        wins = (west + east) / 2 if by_side["west"] and by_side["east"] else float("nan")
        margin = float(np.mean([r[1] for r in recent])) if recent else float("nan")
        follows = ((flat(chosen)[keep] == FOLLOW).float().mean().item())
        seconds = time.time() - started
        table.writerow([update, played, f"{wins:.3f}", f"{margin:.3f}", f"{shaping:.2f}",
                        f"{entropy:.3f}", f"{plan_entropy:.3f}", f"{follows:.3f}",
                        f"{seconds:.0f}", f"{west:.3f}", f"{east:.3f}"])
        progress.flush()
        print(("lesson " if lesson else "") + f"update {update:4d}  matches {played:5d}  won {wins:5.1%} of the last "
              f"{len(recent)} (west {west:4.0%}, east {east:4.0%})  margin {margin:+.2f}  shaping {shaping:.2f}  entropy "
              f"{entropy:.2f}/{plan_entropy:.2f}  follows {follows:4.0%}  "
              + (f"selves {np.mean([r[0] for r in recent_selves]):4.0%} of {len(recent_selves)}  "
                 if recent_selves else "")
              + f"{seconds / 60:6.1f} min", flush=True)
        if args.self_play > 0 and not lesson and update % args.pool_every == 0:
            add_to_pool(update, played)
        if update % args.copy_every == 0 or update == args.updates:
            keep_copy(update, played)
        if args.guard > 0 and not lesson and len(recent) == recent.maxlen:
            if wins > best["wins"]:
                best = {"wins": wins, "tactician": copies.deepcopy(tactician.state_dict()),
                        "planner": copies.deepcopy(planner.state_dict())}
                low = 0
            elif wins >= best["wins"] - args.guard:
                low = 0
            elif (low := low + 1) >= args.guard_updates:
                tactician.load_state_dict(best["tactician"])
                planner.load_state_dict(best["planner"])
                opt_t = torch.optim.Adam(tactician.parameters(), lr=args.lr, eps=1e-5)
                opt_p = torch.optim.Adam(planner.parameters(), lr=args.lr, eps=1e-5)
                guard_scale = max(0.3, guard_scale * args.guard_lr)
                low = 0
                recent.clear()  # the matches of the policy that was given up do not count
                print(f"back to the best policy ({best['wins']:.0%}): the win rate stayed "
                      f"low ({wins:.0%}) for {args.guard_updates} updates; the learning rate "
                      f"is now {guard_scale:g} of the plan's",
                      flush=True)
        if len(recent) == recent.maxlen and min(west, east) >= args.stop_at:
            keep_copy(update, played)
            print(f"stopped: won {wins:.0%} of the last {len(recent)} matches", flush=True)
            break

    progress.close()
    for b in battles:
        b.close()


if __name__ == "__main__":
    main()
