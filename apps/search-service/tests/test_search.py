from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def prop(pid, name, rating=8.0, reviews=100, price="100.00", units=(2, 2), amenities=("wifi", "pool"), ptype="hotel", occ=2, dest="Goa"):
    return {
        "id": pid, "name": name, "destination": dest, "property_type": ptype, "rating": rating, "review_count": reviews,
        "amenities": list(amenities),
        "rooms": [{"room_type_id": pid + "-r", "name": "Std", "max_occupancy": occ, "base_rate": price, "rate_plan_id": pid + "-rp",
                   "nights": [{"date": "2027-05-01", "available_units": units[0]}, {"date": "2027-05-02", "available_units": units[1]}]}],
    }


def req(props, **over):
    r = {"check_in": "2027-05-01", "check_out": "2027-05-03", "guests": 2, "rooms": 1, "properties": props}
    r.update(over)
    return r


def test_availability_aggregation_uses_min_across_nights():
    r = client.post("/v1/search", json=req([prop("a", "A", units=(5, 0))])).json()
    assert r["total"] == 0  # second night sold out => not bookable
    r = client.post("/v1/search", json=req([prop("a", "A", units=(5, 2))])).json()
    assert r["results"][0]["rooms"][0]["available_units"] == 2


def test_missing_night_means_unsellable():
    p = prop("a", "A")
    p["rooms"][0]["nights"].pop()
    assert client.post("/v1/search", json=req([p])).json()["total"] == 0


def test_capacity_and_rooms_needed():
    assert client.post("/v1/search", json=req([prop("a", "A", occ=2)], guests=5)).json()["total"] == 0
    assert client.post("/v1/search", json=req([prop("a", "A", occ=2, units=(2, 2))], guests=4, rooms=2)).json()["total"] == 1
    assert client.post("/v1/search", json=req([prop("a", "A", units=(1, 1))], rooms=2)).json()["total"] == 0


def test_filters():
    props = [prop("a", "A", price="50.00"), prop("b", "B", price="300.00", amenities=("wifi",)), prop("c", "C", ptype="resort", rating=9.5)]
    f = lambda **k: client.post("/v1/search", json=req(props, filters=k)).json()["total"]
    assert f(max_price="100") == 2 and f(min_price="100") == 2
    assert f(amenities=["pool"]) == 2 and f(property_types=["resort"]) == 1 and f(min_rating=9) == 1


def test_ranking_prefers_quality_and_value_and_is_deterministic():
    props = [prop("a", "A", rating=9.0, reviews=500, price="100.00"), prop("b", "B", rating=9.0, reviews=500, price="200.00"), prop("c", "C", rating=5.0, reviews=500, price="100.00")]
    r1 = client.post("/v1/search", json=req(props)).json()
    assert [x["property"]["id"] for x in r1["results"]] == ["a", "b", "c"] or [x["property"]["id"] for x in r1["results"]][0] == "a"
    assert r1 == client.post("/v1/search", json=req(props)).json()


def test_bayesian_rating_dampens_few_reviews():
    props = [prop("a", "A", rating=10, reviews=1), prop("b", "B", rating=9.0, reviews=800)]
    ids = [x["property"]["id"] for x in client.post("/v1/search", json=req(props, sort="recommended")).json()["results"]]
    assert ids[0] == "b"


def test_sort_and_pagination():
    props = [prop(str(i), f"P{i}", price=f"{100 + i}.00") for i in range(5)]
    r = client.post("/v1/search", json=req(props, sort="price_desc", page=2, page_size=2)).json()
    assert r["total"] == 5 and [x["property"]["id"] for x in r["results"]] == ["2", "1"]


def test_validation():
    assert client.post("/v1/search", json=req([], check_out="2027-05-01")).status_code == 422
    assert client.post("/v1/search", json=req([], guests=0)).status_code == 422
    assert client.post("/v1/search", json=req([], filters={"min_price": "10", "max_price": "5"})).status_code == 422
    assert client.post("/v1/search", json=req([], sort="random")).status_code == 422


def test_recommend_and_analytics():
    t = {"id": "t", "destination": "Goa", "property_type": "hotel", "amenities": ["wifi"], "from_price": "100.00"}
    c = [{"id": "x", "destination": "Goa", "property_type": "hotel", "amenities": ["wifi"], "from_price": "100.00"},
         {"id": "y", "destination": "Rome", "property_type": "villa", "amenities": [], "from_price": "400.00"}, t]
    r = client.post("/v1/recommend", json={"target": t, "candidates": c, "limit": 5}).json()["recommendations"]
    assert [x["id"] for x in r] == ["x", "y"]
    a = client.post("/v1/analytics/destinations", json={"rows": [
        {"destination": "Goa", "from_price": "100.00", "rating": 8, "room_nights_booked": 5, "room_nights_available": 20, "bookings": 2},
        {"destination": "Goa", "from_price": "200.00", "rating": 9, "room_nights_booked": 5, "room_nights_available": 20, "bookings": 1}]}).json()
    d = a["destinations"][0]
    assert d["avg_from_price"] == "150.00" and d["occupancy_pct"] == 25.0 and d["bookings"] == 3
