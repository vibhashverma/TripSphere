from __future__ import annotations

import logging
import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

from . import ranking

logging.basicConfig(level=logging.INFO, format='{"level":"%(levelname)s","svc":"search","msg":"%(message)s"}')
log = logging.getLogger("search")
app = FastAPI(title="TripSphere Search & Recommendation Service", version="1.0.0")

Rate = Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=2)]


class NightAvail(BaseModel):
    date: date
    available_units: int = Field(ge=0)


class RoomIn(BaseModel):
    room_type_id: str
    name: str
    max_occupancy: int = Field(ge=1)
    base_rate: Rate
    rate_plan_id: str
    nights: list[NightAvail]


class PropertyIn(BaseModel):
    id: str
    name: str
    destination: str
    property_type: str
    rating: float = Field(ge=0, le=10)
    review_count: int = Field(ge=0)
    amenities: list[str] = []
    rooms: list[RoomIn]


class Filters(BaseModel):
    min_price: Decimal | None = Field(default=None, ge=0)
    max_price: Decimal | None = Field(default=None, ge=0)
    property_types: list[str] = []
    amenities: list[str] = []
    min_rating: float = Field(default=0, ge=0, le=10)

    @model_validator(mode="after")
    def _range(self):
        if self.min_price is not None and self.max_price is not None and self.min_price > self.max_price:
            raise ValueError("min_price > max_price")
        return self


class SearchIn(BaseModel):
    check_in: date
    check_out: date
    guests: int = Field(ge=1, le=40)
    rooms: int = Field(ge=1, le=10, default=1)
    filters: Filters = Filters()
    sort: Literal["recommended", "price_asc", "price_desc", "rating"] = "recommended"
    page: int = Field(ge=1, default=1)
    page_size: int = Field(ge=1, le=50, default=10)
    properties: list[PropertyIn] = Field(max_length=2000)

    @model_validator(mode="after")
    def _dates(self):
        n = (self.check_out - self.check_in).days
        if n < 1 or n > 60:
            raise ValueError("stay must be 1-60 nights")
        return self


class RecoProp(BaseModel):
    id: str
    destination: str
    property_type: str
    amenities: list[str] = []
    from_price: Rate


class RecoIn(BaseModel):
    target: RecoProp
    candidates: list[RecoProp] = Field(max_length=2000)
    limit: int = Field(ge=1, le=20, default=5)


class DestRow(BaseModel):
    destination: str
    from_price: Rate
    rating: float = Field(ge=0, le=10)
    room_nights_booked: int = Field(ge=0)
    room_nights_available: int = Field(ge=0)
    bookings: int = Field(ge=0)


class DestIn(BaseModel):
    rows: list[DestRow] = Field(max_length=5000)


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    resp = await call_next(request)
    resp.headers["x-request-id"] = rid
    log.info("%s %s %s rid=%s", request.method, request.url.path, resp.status_code, rid)
    return resp


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):
    log.exception("unhandled")
    return JSONResponse(status_code=500, content={"error": {"code": "internal_error", "message": "Internal error"}})


@app.get("/health")
def health():
    return {"status": "ok", "service": "search"}


@app.get("/ready")
def ready():
    return {"status": "ready"}


def _jsonable(o):
    if isinstance(o, Decimal):
        return str(o)
    if isinstance(o, dict):
        return {k: _jsonable(v) for k, v in o.items()}
    if isinstance(o, list):
        return [_jsonable(v) for v in o]
    if isinstance(o, date):
        return o.isoformat()
    return o


@app.post("/v1/search")
def search(body: SearchIn):
    return _jsonable(ranking.search(body.model_dump()))


@app.post("/v1/recommend")
def recommend(body: RecoIn):
    return {"recommendations": _jsonable(ranking.recommend(body.target.model_dump(), [c.model_dump() for c in body.candidates], body.limit))}


@app.post("/v1/analytics/destinations")
def analytics(body: DestIn):
    return {"destinations": _jsonable(ranking.destination_analytics([r.model_dump() for r in body.rows]))}
