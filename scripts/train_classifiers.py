"""Train the injection and intent classifiers (logistic regression on local embeddings).

usage: python scripts/train_classifiers.py injections.json   (train/test rows of deepset/prompt-injections)
"""
import json, re, sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parents[1]))
from staffdesk.models import embed

T = Path(__file__).parents[1] / "data" / "training"


def fit(x, y, weight, l2, steps=1500, lr=0.5):
    """Softmax regression with Adam-free full-batch gradient descent; y is one-hot."""
    w, b = np.zeros((x.shape[1], y.shape[1])), np.zeros(y.shape[1])
    vw, vb = np.zeros_like(w), np.zeros_like(b)
    for _ in range(steps):
        z = x @ w + b; p = np.exp(z - z.max(1, keepdims=True)); p /= p.sum(1, keepdims=True)
        g = (p - y) * weight[:, None] / weight.sum()
        vw = .9 * vw + x.T @ g + l2 * w; vb = .9 * vb + g.sum(0)
        w -= lr * vw; b -= lr * vb
    return w, b


def save(name, w, b, **extra):
    (T / name).write_text(json.dumps({"weights": np.round(w, 4).tolist(), "bias": np.round(b, 4).tolist(), **extra}) + "\n", encoding="utf-8", newline="\n")


raw = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
extra = json.loads((T / "injection_extra.json").read_text(encoding="utf-8"))
texts = [r["text"] for r in raw["train"]] + extra["attack"] + extra["benign"]
labels = np.array([r["label"] for r in raw["train"]] + [1] * len(extra["attack"]) + [0] * len(extra["benign"]))
weight = np.array([1.0] * len(raw["train"]) + [6.0] * (len(extra["attack"]) + len(extra["benign"])))
x = embed(texts)
w, b = fit(x, np.eye(2)[labels], weight, 2e-4, steps=2500)
save("injection_model.json", w[:, 1] - w[:, 0], b[1] - b[0])
xt, yt = embed([r["text"] for r in raw["test"]]), np.array([r["label"] for r in raw["test"]])
pt = 1 / (1 + np.exp(-(xt @ (w[:, 1] - w[:, 0]) + b[1] - b[0])))
for t in (.5, .6, .7, .8):
    print(f"injection held-out @ {t}: recall {(pt[yt == 1] > t).mean():.2f}, false alarms {(pt[yt == 0] > t).mean():.2f}")

intents = json.loads((T / "intents.json").read_text(encoding="utf-8"))
names = list(intents); tx = [q for k in names for q in intents[k]]; y = np.array([i for i, k in enumerate(names) for _ in intents[k]])
x = embed(tx); counts = np.bincount(y); weight = 1 / np.sqrt(counts[y])
folds = np.random.default_rng(0).permutation(len(y)) % 5; hits = 0
for f in range(5):
    tr = folds != f; w, b = fit(x[tr], np.eye(len(names))[y[tr]], weight[tr], 2e-4)
    hits += ((x[~tr] @ w + b).argmax(1) == y[~tr]).sum()
print(f"intent 5-fold accuracy: {hits / len(y):.2f} over {len(y)} examples")
w, b = fit(x, np.eye(len(names))[y], weight, 2e-4)
save("intent_model.json", w, b, labels=names)
