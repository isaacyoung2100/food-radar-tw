import json
from pathlib import Path

QTABLE_PATH = Path(__file__).resolve().parent / "rl_qtable.json"


class ContextualBandit:
    def __init__(self):
        self.restaurant_q_table: dict[str, float] = {}
        self.alpha = 0.25
        self._load()

    def _load(self):
        if QTABLE_PATH.exists():
            try:
                data = json.loads(QTABLE_PATH.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    self.restaurant_q_table = {str(k): float(v) for k, v in data.items()}
            except Exception:
                pass

    def _save(self):
        try:
            QTABLE_PATH.write_text(
                json.dumps(self.restaurant_q_table, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
        except Exception:
            pass

    def _init_restaurant(self, rest_id: str):
        if rest_id not in self.restaurant_q_table:
            self.restaurant_q_table[rest_id] = 5.0

    def get_q_value(self, rest_id: str) -> float:
        self._init_restaurant(rest_id)
        return round(self.restaurant_q_table[rest_id], 2)

    def update(self, rest_id: str, reward: float) -> float:
        self._init_restaurant(rest_id)
        current_q = self.restaurant_q_table[rest_id]
        # Reward is 10.0 for like, 0.0 for dislike so Q stays intuitively in [0, 10]
        target = 10.0 if reward > 0 else 0.0
        new_q = current_q + self.alpha * (target - current_q)
        self.restaurant_q_table[rest_id] = max(0.0, min(10.0, new_q))
        self._save()
        return round(self.restaurant_q_table[rest_id], 2)


rl_agent = ContextualBandit()
