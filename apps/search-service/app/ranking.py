"""Stateless availability aggregation, filtering, ranking, recommendation and destination analytics.

Data source: the booking API (system of record) sends authoritative per-night inventory and
property facts with each request. This service stores nothing, so it cannot drift from the DB.

RANKING ASSUMPTIONS (deliberately simple and explainable; NOT personalised, NOT machine-learned):
  score = 0.50 * quality + 0.30 * value + 0.20 * amenity_fit        (each in 0..1)
  quality    = Bayesian average rating (prior mean 7.5/10, prior weight 20 reviews) / 10
  value      = 1 - percentile_rank(indicative nightly price within the result set)  (cheaper => higher)
  amenity_fit= fraction of requested amenities offered (1.0 if none requested)
Indicative price = base rate of the cheapest bookable room/rate plan; it excludes seasonal rules,
weekend uplift and tax. Exact totals always come from the pricing service at quote time.
Ties break on property name for deterministic pagination.
"""
from __future__ import annotations

from bisect import bisect_left
from datetime import date, timedelta
from decimal import Decimal
from statistics import mean

PRIOR_MEAN, PRIOR_WEIGHT = 7.5, 20


def stay_nights(check_in: date, check_out: date) -> list[date]:
    return [check_in + timedelta(days=i) for i in range((check_out - check_in).days)]


def aggregate_room(room: dict, nights: list[date], rooms_needed: int, guests: int) -> dict | None:
    """A room type is bookable only if EVERY night has >= rooms_needed units and capacity fits."""
    if room["max_occupancy"] * rooms_needed < guests:
        return None
    by_date = {n["date"]: n["available_units"] for n in room["nights"]}
    units = []
    for d in nights:
        if d not in by_date:
            return None  # no inventory row => not sellable
        units.append(by_date[d])
    avail = min(units)
    if avail < rooms_needed:
        return None
    return {**{k: v for k, v in room.items() if k != "nights"}, "available_units": avail}


def bayesian_rating(rating: float, count: int) -> float:
    return (PRIOR_MEAN * PRIOR_WEIGHT + rating * count) / (PRIOR_WEIGHT + count)


def percentile_rank(value: Decimal, sorted_population: list[Decimal]) -> float:
    """Fraction of the OTHER results priced strictly below `value`. Expects a pre-sorted list (O(log n))."""
    if len(sorted_population) <= 1:
        return 0.0
    return bisect_left(sorted_population, value) / (len(sorted_population) - 1)


def search(req: dict) -> dict:
    nights = stay_nights(req["check_in"], req["check_out"])
    f = req["filters"]
    results = []
    for p in req["properties"]:
        if f.get("property_types") and p["property_type"] not in f["property_types"]:
            continue
        if p["rating"] < f.get("min_rating", 0):
            continue
        offered = {a.lower() for a in p["amenities"]}
        wanted = {a.lower() for a in f.get("amenities", [])}
        if not wanted <= offered:  # amenity filter is strict (must have all)
            continue
        rooms = [r for r in (aggregate_room(r, nights, req["rooms"], req["guests"]) for r in p["rooms"]) if r]
        if not rooms:
            continue
        rooms = [r for r in rooms if (f.get("min_price") is None or r["base_rate"] >= f["min_price"]) and (f.get("max_price") is None or r["base_rate"] <= f["max_price"])]
        if not rooms:
            continue
        rooms.sort(key=lambda r: r["base_rate"])
        results.append({"property": p, "rooms": rooms, "from_price": rooms[0]["base_rate"]})

    prices = sorted(r["from_price"] for r in results)
    wanted_n = len(f.get("amenities", []))
    for r in results:
        p = r["property"]
        quality = bayesian_rating(p["rating"], p["review_count"]) / 10
        value = 1 - percentile_rank(r["from_price"], prices)
        fit = 1.0  # strict filter already guarantees all requested amenities; bonus not applied
        r["score"] = round(0.5 * quality + 0.3 * value + 0.2 * fit, 4)
        r["score_parts"] = {"quality": round(quality, 4), "value": round(value, 4), "amenity_fit": fit}

    sort = req.get("sort", "recommended")
    keyf = {
        "recommended": lambda r: (-r["score"], r["property"]["name"]),
        "price_asc": lambda r: (r["from_price"], r["property"]["name"]),
        "price_desc": lambda r: (-r["from_price"], r["property"]["name"]),
        "rating": lambda r: (-r["property"]["rating"], r["property"]["name"]),
    }[sort]
    results.sort(key=keyf)
    total = len(results)
    ps, pg = req["page_size"], req["page"]
    page_items = results[(pg - 1) * ps: pg * ps]
    return {"total": total, "page": pg, "page_size": ps, "nights": len(nights), "results": page_items}


def recommend(target: dict, candidates: list[dict], limit: int) -> list[dict]:
    """Similar properties: same destination, close price, same type, amenity Jaccard. Explainable weights."""
    out = []
    t_am = {a.lower() for a in target["amenities"]}
    for c in candidates:
        if c["id"] == target["id"]:
            continue
        c_am = {a.lower() for a in c["amenities"]}
        jac = len(t_am & c_am) / len(t_am | c_am) if (t_am | c_am) else 0
        price_close = 1 - min(abs(float(c["from_price"] - target["from_price"])) / max(float(target["from_price"]), 1), 1)
        same_type = 1.0 if c["property_type"] == target["property_type"] else 0.0
        same_dest = 1.0 if c["destination"].lower() == target["destination"].lower() else 0.0
        score = 0.35 * same_dest + 0.25 * price_close + 0.25 * jac + 0.15 * same_type
        out.append({"id": c["id"], "score": round(score, 4), "reasons": {"same_destination": bool(same_dest), "price_closeness": round(price_close, 3), "amenity_overlap": round(jac, 3), "same_type": bool(same_type)}})
    out.sort(key=lambda r: (-r["score"], r["id"]))
    return out[:limit]


def destination_analytics(rows: list[dict]) -> list[dict]:
    """rows: one per property {destination, from_price, rating, rooms_total, room_nights_booked, room_nights_available, bookings}"""
    groups: dict[str, list[dict]] = {}
    for r in rows:
        groups.setdefault(r["destination"], []).append(r)
    res = []
    for dest, items in groups.items():
        cap = sum(i["room_nights_available"] for i in items)
        sold = sum(i["room_nights_booked"] for i in items)
        res.append({
            "destination": dest,
            "properties": len(items),
            "avg_from_price": str((sum((i["from_price"] for i in items), Decimal(0)) / len(items)).quantize(Decimal("0.01"))),
            "avg_rating": round(mean(i["rating"] for i in items), 2),
            "bookings": sum(i["bookings"] for i in items),
            "occupancy_pct": round(100 * sold / cap, 1) if cap else 0.0,
        })
    res.sort(key=lambda d: (-d["bookings"], d["destination"]))
    return res
