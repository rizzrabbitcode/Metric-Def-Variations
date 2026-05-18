"""
Hexalog Shipments Dataset Generator
Produces a realistic 10,000+ row cross-border shipments CSV.
"""

import csv
import random
import uuid
from datetime import datetime, timedelta

random.seed(42)

# ── Reference data ────────────────────────────────────────────────────────────

TRADE_LANES = [
    # (origin_country, origin_city, destination_country, destination_city, weight)
    ("IN", "Mumbai",    "US", "Los Angeles",    0.18),
    ("IN", "Delhi",     "US", "New York",       0.12),
    ("IN", "Bangalore", "GB", "London",         0.10),
    ("IN", "Chennai",   "DE", "Frankfurt",      0.08),
    ("IN", "Hyderabad", "AE", "Dubai",          0.10),
    ("CN", "Shanghai",  "US", "New York",       0.15),
    ("CN", "Shenzhen",  "DE", "Hamburg",        0.08),
    ("CN", "Guangzhou", "GB", "Birmingham",     0.07),
    ("CN", "Beijing",   "AU", "Sydney",         0.05),
    ("DE", "Hamburg",   "IN", "Mumbai",         0.04),
    ("DE", "Frankfurt", "US", "Chicago",        0.05),
    ("US", "New York",  "IN", "Delhi",          0.03),
    ("US", "Los Angeles","JP","Tokyo",          0.04),
    ("GB", "London",    "IN", "Bangalore",      0.03),
    ("AE", "Dubai",     "IN", "Chennai",        0.04),
    ("SG", "Singapore", "IN", "Mumbai",         0.03),
    ("SG", "Singapore", "AU", "Melbourne",      0.02),
    ("JP", "Tokyo",     "US", "San Francisco",  0.03),
    ("NL", "Amsterdam", "IN", "Delhi",          0.02),
    ("HK", "Hong Kong", "US", "Los Angeles",    0.03),
]

# Normalise weights
_total = sum(r[4] for r in TRADE_LANES)
TRADE_LANES = [(r[0], r[1], r[2], r[3], r[4] / _total) for r in TRADE_LANES]

CARRIERS = [
    ("CAR-001", "DHL Express"),
    ("CAR-002", "FedEx International"),
    ("CAR-003", "UPS Worldwide"),
    ("CAR-004", "Maersk Logistics"),
    ("CAR-005", "MSC Cargo"),
    ("CAR-006", "Air India Cargo"),
    ("CAR-007", "Emirates SkyCargo"),
    ("CAR-008", "Kuehne+Nagel"),
    ("CAR-009", "DB Schenker"),
    ("CAR-010", "Nippon Express"),
]

SERVICE_TYPES = ["air", "sea", "road", "express"]
# air/sea/road/express – realistic distribution
SERVICE_WEIGHTS = [0.30, 0.35, 0.15, 0.20]

PRODUCT_CATEGORIES = [
    ("electronics",  0.22),
    ("apparel",      0.18),
    ("pharma",       0.12),
    ("FMCG",         0.15),
    ("automotive",   0.10),
    ("machinery",    0.08),
    ("food",         0.07),
    ("cosmetics",    0.05),
    ("chemicals",    0.03),
]

STATUSES = ["scheduled", "in_transit", "customs_clearance", "delivered", "delayed"]
STATUS_WEIGHTS = [0.08, 0.20, 0.07, 0.58, 0.07]

DELAY_REASONS = [
    "document_missing",
    "port_congestion",
    "customs_inspection",
    "weather",
    "carrier_capacity",
    "regulatory_hold",
    "address_error",
]

CUSTOMERS = [f"CUST-{str(i).zfill(4)}" for i in range(1, 501)]


# ── Helper functions ──────────────────────────────────────────────────────────

def weighted_choice(options, weights):
    return random.choices(options, weights=weights, k=1)[0]


def pick_trade_lane():
    lanes = [r[:4] for r in TRADE_LANES]
    weights = [r[4] for r in TRADE_LANES]
    return random.choices(lanes, weights=weights, k=1)[0]


def pick_carrier():
    return random.choice(CARRIERS)


def pick_product_category():
    cats = [c[0] for c in PRODUCT_CATEGORIES]
    wts  = [c[1] for c in PRODUCT_CATEGORIES]
    return weighted_choice(cats, wts)


def transit_days(service_type, origin_country, dest_country):
    """Return (min_days, max_days) for a service / lane combo."""
    same_region = origin_country == dest_country
    base = {
        "express": (1, 3),
        "air":     (2, 5),
        "road":    (3, 10),
        "sea":     (14, 35),
    }[service_type]
    if same_region:
        base = (max(1, base[0] - 1), max(2, base[1] - 3))
    return base


def customs_hours(service_type, product_category):
    """Realistic customs clearance hours."""
    base = {
        "express": (2, 12),
        "air":     (4, 48),
        "road":    (6, 72),
        "sea":     (24, 120),
    }[service_type]
    # Pharma & chemicals take longer
    if product_category in ("pharma", "chemicals"):
        base = (base[0] * 2, base[1] * 2)
    return round(random.uniform(*base), 1)


def compute_costs(weight_kg, volume_cbm, service_type, declared_value_usd, product_category):
    """Return (total, freight, customs) in USD."""
    rate = {"air": 5.5, "express": 9.0, "sea": 0.8, "road": 1.8}[service_type]
    freight = round(weight_kg * rate + volume_cbm * 120 * random.uniform(0.8, 1.2), 2)

    duty_rate = {
        "electronics": 0.05,
        "apparel": 0.12,
        "pharma": 0.04,
        "FMCG": 0.08,
        "automotive": 0.10,
        "machinery": 0.06,
        "food": 0.15,
        "cosmetics": 0.10,
        "chemicals": 0.07,
    }.get(product_category, 0.08)

    customs = round(declared_value_usd * duty_rate * random.uniform(0.85, 1.15), 2)
    total = round(freight + customs + random.uniform(20, 150), 2)  # handling fees
    return total, freight, customs


def random_date(start: datetime, end: datetime) -> datetime:
    delta = end - start
    return start + timedelta(seconds=random.randint(0, int(delta.total_seconds())))


# ── Row generator ─────────────────────────────────────────────────────────────

def generate_row(seq: int) -> dict:
    # Shipment ID
    year = random.randint(2023, 2025)
    shipment_id = f"HEX-SH-{year}-{str(seq).zfill(5)}"

    # Trade lane
    orig_country, orig_city, dest_country, dest_city = pick_trade_lane()

    # Service & carrier
    service_type = weighted_choice(SERVICE_TYPES, SERVICE_WEIGHTS)
    carrier_id, carrier_name = pick_carrier()

    # Product
    product_category = pick_product_category()

    # Physical specs
    weight_kg  = round(random.lognormvariate(3.0, 1.2), 2)   # ~20 kg median
    weight_kg  = max(0.1, min(weight_kg, 5000))
    volume_cbm = round(weight_kg / random.uniform(200, 400), 4)

    # Value
    declared_value_usd = round(random.lognormvariate(6.5, 1.3), 2)  # ~$665 median
    declared_value_usd = max(10, min(declared_value_usd, 500_000))

    # Status
    status = weighted_choice(STATUSES, STATUS_WEIGHTS)

    # Dates
    created_at = random_date(datetime(2023, 1, 1), datetime(2026, 3, 31))
    min_d, max_d = transit_days(service_type, orig_country, dest_country)
    transit = timedelta(days=random.randint(min_d, max_d))
    est_delivery = created_at + transit

    # Customs window — happens during transit
    customs_start = None
    customs_end   = None
    clearance_hours = None

    if status in ("customs_clearance", "delivered", "delayed", "in_transit"):
        c_offset = random.uniform(0.3, 0.7)  # fraction into transit
        customs_start = created_at + timedelta(days=transit.days * c_offset)
        clearance_hours = customs_hours(service_type, product_category)
        customs_end = customs_start + timedelta(hours=clearance_hours)

    # Actual delivery
    actual_delivery = None
    delay_reason    = None

    if status == "delivered":
        delay_offset = random.choices(
            [0, random.randint(1, 5)],
            weights=[0.70, 0.30]
        )[0]
        actual_delivery = est_delivery + timedelta(days=delay_offset)
        if delay_offset > 0:
            delay_reason = random.choice(DELAY_REASONS)

    elif status == "delayed":
        delay_days = random.randint(1, 14)
        actual_delivery = None  # still delayed
        delay_reason = random.choice(DELAY_REASONS)

    # Costs
    total_usd, freight_usd, customs_usd = compute_costs(
        weight_kg, volume_cbm, service_type, declared_value_usd, product_category
    )

    customer_id = random.choice(CUSTOMERS)

    def fmt_ts(dt):
        return dt.strftime("%Y-%m-%d %H:%M:%S") if dt else ""

    return {
        "shipment_id":                shipment_id,
        "status":                     status,
        "origin_country":             orig_country,
        "destination_country":        dest_country,
        "origin_city":                orig_city,
        "destination_city":           dest_city,
        "carrier_id":                 carrier_id,
        "carrier_name":               carrier_name,
        "service_type":               service_type,
        "product_category":           product_category,
        "weight_kg":                  weight_kg,
        "volume_cbm":                 volume_cbm,
        "declared_value_usd":         declared_value_usd,
        "estimated_delivery":         fmt_ts(est_delivery),
        "actual_delivery":            fmt_ts(actual_delivery),
        "customs_clearance_start":    fmt_ts(customs_start),
        "customs_clearance_end":      fmt_ts(customs_end),
        "customs_clearance_time_hours": clearance_hours if clearance_hours else "",
        "delay_reason":               delay_reason if delay_reason else "",
        "cost_total_usd":             total_usd,
        "cost_freight_usd":           freight_usd,
        "cost_customs_usd":           customs_usd,
        "customer_id":                customer_id,
        "created_at":                 fmt_ts(created_at),
    }


# ── Main ──────────────────────────────────────────────────────────────────────

FIELDNAMES = [
    "shipment_id", "status",
    "origin_country", "destination_country", "origin_city", "destination_city",
    "carrier_id", "carrier_name", "service_type", "product_category",
    "weight_kg", "volume_cbm", "declared_value_usd",
    "estimated_delivery", "actual_delivery",
    "customs_clearance_start", "customs_clearance_end", "customs_clearance_time_hours",
    "delay_reason",
    "cost_total_usd", "cost_freight_usd", "cost_customs_usd",
    "customer_id", "created_at",
]

NUM_ROWS = 12_000
OUTPUT   = "shipments.csv"

if __name__ == "__main__":
    import os
    out_path = os.path.join(os.path.dirname(__file__), OUTPUT)
    with open(out_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDNAMES)
        writer.writeheader()
        for i in range(1, NUM_ROWS + 1):
            writer.writerow(generate_row(i))
    print(f"Written {NUM_ROWS:,} rows → {out_path}")
