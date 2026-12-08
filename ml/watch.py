"""Play matches with a copy of the policy kept during a training (ml/ppo.py and ml/ppo_plan.py
keep one every 10 updates under ml/runs/<run>/copies/), against the rule layer, and keep them as
.replay files the app opens (main menu: Watch a recorded battle, Open a file).

    ml/.venv/bin/python ml/watch.py --run plan-control --update 50 --matches 4

Without --update: every copy of the run, one after another (the material for a video of the
training); --every 10 takes every tenth copy. The policy chooses as it did in training: by its
likelihoods, not always its favourite.
"""

import argparse
import glob
import os

import torch
import torch.nn.functional as F

from ppo import Battle, Commander, HERE


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--run", required=True)
    p.add_argument("--update", type=int, default=None, help="one copy; default: all of them")
    p.add_argument("--every", type=int, default=1, help="of all copies, every so many")
    p.add_argument("--matches", type=int, default=2, help="per copy (sides alternate)")
    p.add_argument("--seed", type=int, default=1000)
    p.add_argument("--no-replays", action="store_true", help="results only")
    args = p.parse_args()

    folder = os.path.join(HERE, "runs", args.run)
    copies = sorted(glob.glob(os.path.join(folder, "copies", "update_*.pt")))
    if args.update is not None:
        copies = [c for c in copies if c.endswith(f"update_{args.update:04d}.pt")]
    else:
        copies = copies[::args.every]
    if not copies:
        raise SystemExit("no such copy of the policy under " + os.path.join(folder, "copies"))
    out = os.path.join(folder, "replays")
    os.makedirs(out, exist_ok=True)

    battle = Battle(0)
    for path in copies:
        copy = torch.load(path)
        plans = copy.get("kind") == "plan"
        extra = ({"plans": True, "objective": copy.get("objective", "control"),
                  "map": copy.get("map", "fixed")} if plans else {})
        spec = battle.ask({"cmd": "spec", **extra})
        H = spec["heroes"]
        if plans:
            PLANS, REPORT = len(spec["plans"]), len(spec["report"])
            net = Commander(len(spec["features"]), len(spec["actions"]), copy["hidden"])
            net.load_state_dict(copy["tactician"])
            planner = Commander(REPORT + H + H * PLANS, PLANS, copy["hidden"])
            planner.load_state_dict(copy["planner"])
        else:
            net = Commander(len(spec["features"]), len(spec["actions"]), copy["hidden"])
            net.load_state_dict(copy["state"])
        torch.manual_seed(args.seed)
        won = 0
        for m in range(args.matches):
            side = "west" if m % 2 == 0 else "east"
            other = "east" if side == "west" else "west"
            battle.side = side
            answer = battle.ask({"cmd": "reset", "seed": args.seed + m // 2, "shaping": 0,
                                 "record": not args.no_replays,
                                 "west": "ml" if side == "west" else "rules",
                                 "east": "ml" if side == "east" else "rules", **extra})
            while not answer["done"]:
                view = answer["views"][side]
                obs = torch.tensor(view["obs"], dtype=torch.float32)
                mask = torch.tensor(view["mask"], dtype=torch.float32)
                request = {"cmd": "step"}
                with torch.no_grad():
                    if plans and view["planDue"]:
                        # As in ml/ppo_plan.py: hero after hero, then the heroes' values as
                        # they are with the new plan
                        report = torch.tensor(view["report"], dtype=torch.float32)
                        plan_mask = torch.tensor(view["planMask"], dtype=torch.float32)
                        given = torch.zeros((H, PLANS))
                        picks = []
                        for h in range(H):
                            x = torch.cat([report, torch.eye(H)[h], given.reshape(-1)])
                            a, _, _, _ = planner.choose(x.unsqueeze(0), plan_mask[h].unsqueeze(0))
                            picks.append(int(a))
                            if view["alive"][h]:
                                given[h] = F.one_hot(a[0], PLANS).float()
                                obs[h, -(PLANS + 1):-1] = given[h]
                                obs[h, -1] = 0.0
                                mask[h, -1] = 1.0
                        request["plans"] = {side: picks}
                    action, _, _, _ = net.choose(obs, mask)
                request["actions"] = {side: action.tolist()}
                answer = battle.ask(request)
            info = answer["info"]
            won += info["winner"] == side
            name = f"after_{copy['matches']:05d}_matches_{side}_seed{args.seed + m // 2}.replay"
            line = (f"after {copy['matches']:5d} matches (update {copy['update']:4d}), as {side}: "
                    f"{'won ' if info['winner'] == side else 'lost' if info['winner'] == other else 'draw'}"
                    f" margin {info['margin'][side]:+.2f}, points {info['points'][side]}-"
                    f"{info['points'][other]}")
            if not args.no_replays:
                battle.ask({"cmd": "save_replay", "path": os.path.join(out, name)})
                line += f"  -> replays/{name}"
            print(line, flush=True)
        print(f"  won {won} of {args.matches}", flush=True)
    battle.close()


if __name__ == "__main__":
    main()
