"""Fixed, hand-written commanders against the rule layer, through the training environment: what
simple play is worth, as a yardstick for what the trained commander should reach at least.

    ml/.venv/bin/python ml/scripted.py --matches 20
"""
import argparse
from concurrent.futures import ThreadPoolExecutor

from ppo import Battle

A, B, ATTACK, LEAD, HOLD, FOLLOW = 9, 10, 3, 4, 1, 36
SCRIPTS = {
    "points A,B,A then follow": ([A, B, A], [FOLLOW] * 3),
    "points A,A,B then follow": ([A, A, B], [FOLLOW] * 3),
    "all to A": ([A, A, A], [FOLLOW] * 3),
    "all to B": ([B, B, B], [FOLLOW] * 3),
    "all lead": ([LEAD] * 3, [FOLLOW] * 3),
    "all attack": ([ATTACK] * 3, [FOLLOW] * 3),
    "all hold": ([HOLD] * 3, [FOLLOW] * 3),
    "A,A,B then lead": ([A, A, B], [LEAD] * 3),
    "regroup": ([5] * 3, [FOLLOW] * 3),
    "all on enemy hero 1": ([6] * 3, [FOLLOW] * 3),
    "to centre (cell 2,2)": ([23] * 3, [FOLLOW] * 3),
    "A,B,B then follow": ([A, B, B], [FOLLOW] * 3),
    # "react": attack while enemies are near the hero (the rule heroes' own reflex), else follow
    "A,B,A, react": ([A, B, A], "react"),
    "A,A,B, react": ([A, A, B], "react"),
    "centre, react": ([23] * 3, "react"),
    "lead, react": ([LEAD] * 3, "react"),
    "regroup, react": ([5] * 3, "react"),
}


def play(job):
    number, name, matches, objective, game_map = job
    plan, orders = SCRIPTS[name]
    battle = Battle(number)
    spec = battle.ask({"cmd": "spec", "plans": True, "objective": objective, "map": game_map})
    near = spec["features"].index("hero.enemies_nearby")
    react = orders == "react"
    won = {"west": 0, "east": 0}
    margin = 0.0
    for m in range(matches):
        side = "west" if m % 2 == 0 else "east"
        answer = battle.ask({"cmd": "reset", "seed": 5000 + m // 2, "plans": True,
                             "objective": objective, "map": game_map,
                             "west": "ml" if side == "west" else "rules",
                             "east": "ml" if side == "east" else "rules"})
        while not answer["done"]:
            view = answer["views"][side]
            request = {"cmd": "step"}
            wanted = ([ATTACK if view["obs"][h][near] > 0 else FOLLOW for h in range(3)]
                      if react else orders)
            ok = [o if view["alive"][h] else 0 for h, o in enumerate(wanted)]
            if view["planDue"]:
                request["plans"] = {side: [p if view["planMask"][h][p] else 0
                                           for h, p in enumerate(plan)]}
            else:  # "follow" only where the hero has a plan that can be carried out
                ok = [o if view["mask"][h][o] else 0 for h, o in enumerate(ok)]
            request["actions"] = {side: ok}
            answer = battle.ask(request)
        won[side] += answer["info"]["winner"] == side
        margin += answer["info"]["margin"][side]
    battle.close()
    return name, won, margin / matches


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--matches", type=int, default=20)
    p.add_argument("--objective", default="control")
    p.add_argument("--map", default="random")
    p.add_argument("--only", default="", help="only the scripts with this in their name")
    args = p.parse_args()
    names = [n for n in SCRIPTS if args.only in n]
    jobs = [(i, name, args.matches, args.objective, args.map) for i, name in enumerate(names)]
    with ThreadPoolExecutor(len(jobs)) as pool:
        for name, won, margin in pool.map(play, jobs):
            half = args.matches // 2
            print(f"{name:28s} west {won['west']:2d}/{half}  east {won['east']:2d}/{half}  "
                  f"margin {margin:+.2f}", flush=True)


if __name__ == "__main__":
    main()
