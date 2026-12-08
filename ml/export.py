"""Write a copy of the planning commander (ml/ppo_plan.py) as a file the game reads
(src/ai/trained/Model.ts): the two networks that choose (the tactician's and the planner's
actors; the critics are only needed to train).

    ml/.venv/bin/python ml/export.py --run plan-control --update 700 --out public/models/control.model

The file: the header's length (4 bytes, little-endian), the header (JSON), then every layer's
weights (row after row: a row is one output's weights) and biases as 32-bit floats,
little-endian, the tactician's layers first. The header carries each network's answer to a fixed
input (`check`), so the reader can tell that it computes what the trainer computed.
"""

import argparse
import json
import os
import struct

import numpy as np
import torch

from ppo import Commander, HERE


def layers_of(actor):
    return [m for m in actor if isinstance(m, torch.nn.Linear)]


def check_input(size):
    # The same values the reader makes (Model.ts: checkInput)
    return torch.tensor([np.sin(i + 1.0) for i in range(size)], dtype=torch.float32)


def write_model(copy, run, out):
    """Writes a copy (as ml/ppo_plan.py keeps them) as a model file; returns its size in bytes."""
    if copy.get("kind") != "plan":
        raise SystemExit("only a copy of the planning commander (ml/ppo_plan.py) can be written")
    nets = {}
    for name in ("tactician", "planner"):
        state = copy[name]
        features = state["actor.0.weight"].shape[1]
        outputs = state["actor.4.weight"].shape[0]
        net = Commander(features, outputs, copy["hidden"])
        net.load_state_dict(state)
        nets[name] = net

    heroes = 3
    plans = nets["planner"].actor[-1].out_features
    actions = nets["tactician"].actor[-1].out_features
    features = nets["tactician"].actor[0].in_features
    report = nets["planner"].actor[0].in_features - heroes - heroes * plans
    header = {
        "format": "battle-commander",
        "version": 1,
        "objective": copy["objective"],
        "map": copy["map"],
        "run": run,
        "update": copy["update"],
        "matches": copy["matches"],
        "heroes": heroes,
        "features": features,  # what the tactician is given per hero, the plan's part included
        "report": report,
        "actions": actions,  # the orders, and "follow the plan" last
        "plans": plans,
        "nets": {},
        "check": {},
    }
    data = bytearray()
    for name, net in nets.items():
        shape = []
        for layer in layers_of(net.actor):
            shape.append({"in": layer.in_features, "out": layer.out_features})
            data += layer.weight.detach().numpy().astype("<f4").tobytes()
            data += layer.bias.detach().numpy().astype("<f4").tobytes()
        header["nets"][name] = shape
        with torch.no_grad():
            scores = net.actor(check_input(shape[0]["in"]))
        header["check"][name] = [round(float(x), 6) for x in scores]

    text = json.dumps(header).encode("utf-8")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "wb") as f:
        f.write(struct.pack("<I", len(text)))
        f.write(text)
        f.write(data)
    return 4 + len(text) + len(data)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--run", required=True)
    p.add_argument("--update", type=int, required=True)
    p.add_argument("--out", required=True)
    args = p.parse_args()

    path = os.path.join(HERE, "runs", args.run, "copies", f"update_{args.update:04d}.pt")
    copy = torch.load(path)
    out = args.out if os.path.isabs(args.out) else os.path.join(os.path.dirname(HERE), args.out)
    size = write_model(copy, args.run, out)
    print(f"{out}: {copy['objective']}, after {copy['matches']} matches (update {copy['update']}), "
          f"{size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
