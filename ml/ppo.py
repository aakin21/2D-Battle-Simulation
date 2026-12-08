"""The trainer of the commander of D66: PPO in one file, written to be read.

    ml/.venv/bin/python ml/ppo.py --updates 200 --name first

What happens, again and again (one "update"):

  1. PLAY.   Several battles run at once (each a Node process, ml/server.ts). Every 4 s of a
             battle the policy network looks at what each hero is given and chooses an order for
             it. Everything is written down: what was seen, what was chosen, how likely that
             choice was, what reward followed.
  2. JUDGE.  For every choice: was what followed better or worse than the network expected at
             that moment? That difference is the "advantage" of the choice.
  3. LEARN.  The network's numbers are changed a little so that choices with a positive
             advantage become more likely and the others less likely. "A little" is the heart of
             PPO (Proximal Policy Optimization): the new policy may not move far from the one
             that played the battles, because the notes were taken with that one.

Two networks learn side by side:
  - the actor: values of a hero -> a score for each of the 36 orders (the policy);
  - the critic: values of a hero -> one number, the reward still to come (its expectation,
    which step 2 compares with what really came).

The three heroes of the side share both networks: each is one more example for the same policy,
and each is told which hero it is. They share the reward too (the side wins or loses together).

The opponent is the rule layer. The side the policy plays changes from match to match, since the
fixed map favours East (P11).
"""

import argparse
import csv
import json
import os
import subprocess
import time
from collections import deque

import numpy as np
import torch
import torch.nn as nn
from torch.distributions.categorical import Categorical

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(HERE, "..", "dist-ml", "server.mjs")


def arguments():
    p = argparse.ArgumentParser()
    p.add_argument("--name", default="run", help="the folder under ml/runs/ for this training")
    p.add_argument("--updates", type=int, default=200, help="how many times to play and learn")
    p.add_argument("--envs", type=int, default=10, help="battles played at once")
    p.add_argument("--steps", type=int, default=120, help="decisions per battle and update")
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--lr", type=float, default=3e-4, help="how big a learning step is")
    p.add_argument("--gamma", type=float, default=0.995,
                   help="how much a reward one decision later counts (1: as much as now). "
                        "0.995 over 120 decisions still counts the end of the match at 55%%")
    p.add_argument("--gae-lambda", type=float, default=0.95,
                   help="judging a choice: by the next rewards alone (0) or the whole rest (1)")
    p.add_argument("--clip", type=float, default=0.2,
                   help="PPO: how far a choice's likelihood may move in one update (20%%)")
    p.add_argument("--epochs", type=int, default=4, help="passes over one update's notes")
    p.add_argument("--minibatches", type=int, default=4)
    p.add_argument("--entropy", type=float, default=0.01,
                   help="a bonus for staying undecided, so that it keeps trying other orders")
    p.add_argument("--value-weight", type=float, default=0.5)
    p.add_argument("--max-grad-norm", type=float, default=0.5)
    p.add_argument("--hidden", type=int, default=256, help="neurons per hidden layer")
    p.add_argument("--copy-every", type=int, default=10,
                   help="keep a copy of the policy every so many updates (10 updates of 10 "
                        "battles: every 100 matches)")
    p.add_argument("--shaping-until", type=float, default=0.5,
                   help="the points helper in the reward fades from 1 to 0 over this share of "
                        "the training; after it only the result counts")
    return p.parse_args()


class Battle:
    """One battle in a Node process: a request per line in, an answer per line out."""

    def __init__(self, number):
        self.number = number
        self.matches = 0
        self.side = None
        self.opponent = None
        self.process = subprocess.Popen(
            ["node", SERVER], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, bufsize=1)

    def send(self, request):
        self.process.stdin.write(json.dumps(request) + "\n")
        self.process.stdin.flush()

    def receive(self):
        answer = json.loads(self.process.stdout.readline())
        if "error" in answer:
            raise RuntimeError(answer["error"])
        return answer

    def ask(self, request):
        self.send(request)
        return self.receive()

    def send_reset(self, base_seed, shaping, extra=None, side=None, opponent=None):
        # A new match: the next seed of this battle's own row, the side changed every match
        # (or the side the trainer asks for). The other side: the rules, or a model file
        # (`opponent`: its path), played as the game plays it
        self.side = side or ("west" if (self.matches + self.number) % 2 == 0 else "east")
        other = "east" if self.side == "west" else "west"
        seed = base_seed + self.number * 100_000 + self.matches // 2
        self.matches += 1
        self.opponent = opponent
        request = {"cmd": "reset", "seed": seed, "shaping": shaping, self.side: "ml",
                   other: "trained" if opponent else "rules", **(extra or {})}
        if opponent:
            request["modelFiles"] = {other: opponent}
        self.send(request)

    def close(self):
        self.process.kill()


def layer(inputs, outputs, gain):
    # How the numbers of a layer start: orthogonal, the usual choice for PPO
    l = nn.Linear(inputs, outputs)
    nn.init.orthogonal_(l.weight, gain)
    nn.init.constant_(l.bias, 0.0)
    return l


class Commander(nn.Module):
    def __init__(self, features, actions, hidden):
        super().__init__()
        self.actor = nn.Sequential(
            layer(features, hidden, np.sqrt(2)), nn.Tanh(),
            layer(hidden, hidden, np.sqrt(2)), nn.Tanh(),
            layer(hidden, actions, 0.01))  # small: every order about equally likely at first
        self.critic = nn.Sequential(
            layer(features, hidden, np.sqrt(2)), nn.Tanh(),
            layer(hidden, hidden, np.sqrt(2)), nn.Tanh(),
            layer(hidden, 1, 1.0))

    def value(self, obs):
        return self.critic(obs).squeeze(-1)

    def choose(self, obs, mask, action=None):
        """An order for each hero (or, given the orders, how likely they are now)."""
        scores = self.actor(obs)
        scores = torch.where(mask > 0, scores, torch.full_like(scores, -1e8))  # never a banned one
        choice = Categorical(logits=scores)
        if action is None:
            action = choice.sample()
        return action, choice.log_prob(action), choice.entropy(), self.value(obs)


def main():
    args = arguments()
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    folder = os.path.join(HERE, "runs", args.name)
    os.makedirs(folder, exist_ok=True)

    battles = [Battle(i) for i in range(args.envs)]
    spec = battles[0].ask({"cmd": "spec"})
    features, actions, heroes = len(spec["features"]), len(spec["actions"]), spec["heroes"]
    net = Commander(features, actions, args.hidden)
    optimizer = torch.optim.Adam(net.parameters(), lr=args.lr, eps=1e-5)
    print(f"{features} values per hero, {actions} orders, {heroes} heroes, {args.envs} battles "
          f"at once, {sum(p.numel() for p in net.parameters()):,} numbers to learn")

    # The notes of one update: [decision, battle, hero]
    T, N, H = args.steps, args.envs, heroes
    obs = torch.zeros((T, N, H, features))
    masks = torch.zeros((T, N, H, actions))
    alive = torch.zeros((T, N, H))
    chosen = torch.zeros((T, N, H), dtype=torch.long)
    logprobs = torch.zeros((T, N, H))
    values = torch.zeros((T, N, H))
    rewards = torch.zeros((T, N))
    ended = torch.zeros((T, N))  # the match ended with this decision

    def view_of(battle, answer):
        v = answer["views"][battle.side]
        return (torch.tensor(v["obs"], dtype=torch.float32),
                torch.tensor(v["mask"], dtype=torch.float32),
                torch.tensor(v["alive"], dtype=torch.float32))

    for b in battles:
        b.send_reset(args.seed, 1.0)
    now = [view_of(b, b.receive()) for b in battles]

    def keep_copy(update, matches):
        # The policy as it is now, to play with again later (ml/watch.py)
        os.makedirs(os.path.join(folder, "copies"), exist_ok=True)
        torch.save({"state": net.state_dict(), "hidden": args.hidden, "update": update,
                    "matches": matches}, os.path.join(folder, "copies", f"update_{update:04d}.pt"))

    keep_copy(0, 0)  # before any learning
    recent = deque(maxlen=50)  # the last matches: (won, points difference, as which side)
    played = 0
    started = time.time()
    progress = open(os.path.join(folder, "progress.csv"), "w", newline="")
    table = csv.writer(progress)
    table.writerow(["update", "matches", "win_rate_last_50", "points_difference_last_50",
                    "shaping", "entropy", "value_loss", "seconds"])

    for update in range(1, args.updates + 1):
        done_share = (update - 1) / args.updates
        shaping = max(0.0, 1.0 - done_share / args.shaping_until) if args.shaping_until > 0 else 0.0
        optimizer.param_groups[0]["lr"] = args.lr * (1.0 - done_share)  # smaller steps later

        # ---- 1. PLAY ----
        for t in range(T):
            obs[t] = torch.stack([v[0] for v in now])
            masks[t] = torch.stack([v[1] for v in now])
            alive[t] = torch.stack([v[2] for v in now])
            with torch.no_grad():
                a, lp, _, val = net.choose(obs[t], masks[t])
            chosen[t], logprobs[t], values[t] = a, lp, val
            for i, b in enumerate(battles):  # all battles step at the same time
                b.send({"cmd": "step", "actions": {b.side: a[i].tolist()}})
            for i, b in enumerate(battles):
                answer = b.receive()
                rewards[t, i] = answer["rewards"][b.side]
                ended[t, i] = 1.0 if answer["done"] else 0.0
                if answer["done"]:
                    info = answer["info"]
                    mine, other = (("west", "east") if b.side == "west" else ("east", "west"))
                    recent.append((1.0 if info["winner"] == b.side else 0.0,
                                   info["points"][mine] - info["points"][other], b.side))
                    played += 1
                    b.send_reset(args.seed, shaping)
                    answer = b.receive()
                now[i] = view_of(b, answer)

        # ---- 2. JUDGE (generalised advantage estimation) ----
        # Backwards through the notes. `surprise`: the reward that came plus what the critic
        # expects from the next moment, minus what it expected from this one.
        with torch.no_grad():
            next_value = net.value(torch.stack([v[0] for v in now]))  # [battle, hero]
            advantages = torch.zeros((T, N, H))
            running = torch.zeros((N, H))
            for t in reversed(range(T)):
                goes_on = (1.0 - ended[t]).unsqueeze(-1)  # nothing follows a match's end
                after = next_value if t == T - 1 else values[t + 1]
                surprise = rewards[t].unsqueeze(-1) + args.gamma * after * goes_on - values[t]
                running = surprise + args.gamma * args.gae_lambda * goes_on * running
                advantages[t] = running
            returns = advantages + values  # what the critic should have said

        # ---- 3. LEARN ----
        keep = alive.reshape(-1) > 0  # a dead hero chose nothing
        b_obs = obs.reshape(-1, features)[keep]
        b_masks = masks.reshape(-1, actions)[keep]
        b_chosen = chosen.reshape(-1)[keep]
        b_logprobs = logprobs.reshape(-1)[keep]
        b_advantages = advantages.reshape(-1)[keep]
        b_returns = returns.reshape(-1)[keep]
        count = b_obs.shape[0]
        for _ in range(args.epochs):
            order = torch.randperm(count)
            for part in order.chunk(args.minibatches):
                _, new_logprob, entropy, new_value = net.choose(
                    b_obs[part], b_masks[part], b_chosen[part])
                # How much more (or less) likely the choice is now than when it was made
                ratio = (new_logprob - b_logprobs[part]).exp()
                adv = b_advantages[part]
                adv = (adv - adv.mean()) / (adv.std() + 1e-8)
                # PPO's clip: a choice is not rewarded for moving further than `clip` allows
                policy_loss = -torch.min(
                    ratio * adv, torch.clamp(ratio, 1 - args.clip, 1 + args.clip) * adv).mean()
                value_loss = 0.5 * ((new_value - b_returns[part]) ** 2).mean()
                loss = policy_loss + args.value_weight * value_loss - args.entropy * entropy.mean()
                optimizer.zero_grad()
                loss.backward()  # PyTorch works out how each number should change
                nn.utils.clip_grad_norm_(net.parameters(), args.max_grad_norm)
                optimizer.step()

        wins = np.mean([r[0] for r in recent]) if recent else float("nan")
        margin = np.mean([r[1] for r in recent]) if recent else float("nan")
        seconds = time.time() - started
        table.writerow([update, played, f"{wins:.3f}", f"{margin:.1f}", f"{shaping:.2f}",
                        f"{entropy.mean().item():.3f}", f"{value_loss.item():.4f}",
                        f"{seconds:.0f}"])
        progress.flush()
        print(f"update {update:4d}  matches {played:5d}  won {wins:5.1%} of the last "
              f"{len(recent)}  points {margin:+7.1f}  shaping {shaping:.2f}  "
              f"entropy {entropy.mean().item():.2f}  {seconds / 60:5.1f} min", flush=True)
        if update % args.copy_every == 0 or update == args.updates:
            keep_copy(update, played)

    # The actor as plain numbers, for the game to read later (a TypeScript controller)
    weights = {"features": spec["features"], "actions": spec["actions"],
               "layers": [{"weight": m.weight.tolist(), "bias": m.bias.tolist()}
                          for m in net.actor if isinstance(m, nn.Linear)]}
    with open(os.path.join(folder, "actor.json"), "w") as f:
        json.dump(weights, f)
    progress.close()
    for b in battles:
        b.close()


if __name__ == "__main__":
    main()
