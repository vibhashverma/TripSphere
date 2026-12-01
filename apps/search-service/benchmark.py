"""Benchmark: rank 1000 properties x 3 rooms for a 5-night stay. python benchmark.py"""
import random
import time
from datetime import date, timedelta
from decimal import Decimal

from app import ranking

random.seed(7)
ci = date(2027, 5, 1)
mk = lambda: [{"date": ci + timedelta(days=i), "available_units": random.randint(0, 5) if random.random() < 0.3 else 3} for i in range(5)]
props = [{
    "id": str(i), "name": f"P{i}", "destination": "Goa", "property_type": "hotel", "rating": random.uniform(5, 10), "review_count": random.randint(0, 900),
    "amenities": ["wifi"], "rooms": [{"room_type_id": f"{i}-{j}", "name": "R", "max_occupancy": 3, "base_rate": Decimal(random.randint(40, 400)), "rate_plan_id": "x", "nights": mk()} for j in range(3)],
} for i in range(1000)]
req = {"check_in": ci, "check_out": ci + timedelta(days=5), "guests": 2, "rooms": 1, "filters": {}, "sort": "recommended", "page": 1, "page_size": 10, "properties": props}
t = time.perf_counter()
for _ in range(20):
    out = ranking.search(req)
dt = (time.perf_counter() - t) / 20
scores = [r["score"] for r in out["results"]]
assert scores == sorted(scores, reverse=True)  # correctness: page 1 is descending by score
print(f"rank 1000 properties: {dt * 1000:.1f} ms/query, matched={out['total']}, top score={scores[0]}")
