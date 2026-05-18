"""
IDP (India Data Portal) CKAN connector.

Pure-Python, no FastAPI — all functions are called from app.py endpoints.
Resolves an IDP dataset URL to a CKAN resource, downloads the CSV, and
builds enriched metadata that slots directly into DATASET_METADATA.
"""

import io
import re
import uuid
from typing import Optional
from urllib.parse import urlparse

import pandas as pd
import requests

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

CKAN_API_BASE = "https://ckandev.indiadataportal.com/en_GB/api/3/action"
HTTP_TIMEOUT = 60          # seconds for metadata calls
DOWNLOAD_TIMEOUT = 120     # seconds for CSV stream

TIER1_MAX_BYTES = 50  * 1024 * 1024   # 50 MB  → pandas in-memory
TIER2_MAX_BYTES = 300 * 1024 * 1024   # 300 MB → DuckDB (future)

_IDP_HOSTS = {"indiadataportal.com", "www.indiadataportal.com",
               "ckandev.indiadataportal.com"}

# ---------------------------------------------------------------------------
# URL parsing
# ---------------------------------------------------------------------------

def parse_idp_url(url: str) -> dict:
    """
    Parse an IDP dataset page URL into its constituent parts.

    Supported patterns:
      https://indiadataportal.com/p/<package_slug>/r/<sku>
      https://ckandev.indiadataportal.com/...  (same path convention)

    Returns:
      {"package_slug": str, "sku": str}

    Raises:
      ValueError if the URL doesn't match expected IDP format.
    """
    try:
        parsed = urlparse(url.strip())
    except Exception as exc:
        raise ValueError(f"Invalid URL: {exc}") from exc

    host = parsed.netloc.lstrip("www.")
    if not any(host == h or host.endswith("." + h) for h in _IDP_HOSTS):
        raise ValueError(
            "URL does not appear to be an India Data Portal link "
            f"(host={parsed.netloc!r}). Expected indiadataportal.com."
        )

    parts = [p for p in parsed.path.split("/") if p]
    try:
        p_idx = parts.index("p")
        r_idx = parts.index("r")
    except ValueError:
        raise ValueError(
            "URL is missing /p/<package>/ or /r/<sku>/ segments. "
            "Expected format: https://indiadataportal.com/p/<package>/r/<sku>"
        )

    if r_idx != p_idx + 2:
        raise ValueError(
            f"Unexpected URL structure — /p/ at position {p_idx}, "
            f"/r/ at position {r_idx}. Expected /p/<slug>/r/<sku>."
        )

    return {
        "package_slug": parts[p_idx + 1],
        "sku": parts[r_idx + 1],
    }


# ---------------------------------------------------------------------------
# CKAN resolution
# ---------------------------------------------------------------------------

def resolve_resource(package_slug: str, sku: str, api_base: str = CKAN_API_BASE) -> dict:
    """
    Call CKAN package_show and locate the resource matching *sku*.

    Returns a dict with the keys the rest of this module cares about:
      id, name, url, size, datastore_active, format,
      additional_info, geo_columns, data_insights,
      years_covered, granularity, sector, description
    """
    endpoint = f"{api_base}/package_show?id={package_slug}"
    try:
        resp = requests.get(endpoint, timeout=HTTP_TIMEOUT)
        resp.raise_for_status()
    except requests.RequestException as exc:
        raise RuntimeError(f"CKAN package_show failed: {exc}") from exc

    body = resp.json()
    if not body.get("success"):
        err = body.get("error", {})
        raise RuntimeError(f"CKAN returned error: {err.get('message', body)}")

    result = body["result"]
    resources: list = result.get("resources", [])

    # Prefer exact sku match; fall back to partial name match.
    resource = next((r for r in resources if r.get("sku") == sku), None)
    if resource is None:
        slug_part = sku.split("-")[-1] if "-" in sku else sku
        resource = next(
            (r for r in resources
             if slug_part.lower() in (r.get("name") or "").lower()),
            None,
        )
    if resource is None and resources:
        resource = resources[0]
    if resource is None:
        raise RuntimeError(
            f"No resources found in package '{package_slug}'. "
            "The dataset may have been removed or the URL is incorrect."
        )

    # Pull package-level extras into a flat dict for easy access.
    extras: dict = {}
    for item in result.get("extras", []):
        extras[item.get("key", "")] = item.get("value", "")

    # additional_info lives on the resource as a JSON string or list.
    raw_info = resource.get("additional_info") or extras.get("additional_info") or []
    additional_info = _parse_json_field(raw_info, default=[])

    # geo_columns and data_insights follow the same pattern.
    geo_columns = _parse_json_field(
        resource.get("geo_columns") or extras.get("geo_columns"), default=[]
    )
    data_insights = _parse_json_field(
        resource.get("data_insights") or extras.get("data_insights"), default=[]
    )

    size_bytes = _safe_int(resource.get("size"))

    return {
        "id":               resource.get("id", ""),
        "name":             resource.get("name") or result.get("title") or package_slug,
        "url":              resource.get("url", ""),
        "size":             size_bytes,
        "datastore_active": bool(resource.get("datastore_active")),
        "format":           (resource.get("format") or "CSV").upper(),
        "additional_info":  additional_info,
        "geo_columns":      geo_columns,
        "data_insights":    data_insights,
        "years_covered":    resource.get("years_covered") or extras.get("years_covered", ""),
        "granularity":      resource.get("granularity") or extras.get("granularity", ""),
        "sector":           result.get("sector") or extras.get("sector", ""),
        "description":      result.get("notes") or result.get("description") or "",
        "package_id":       result.get("id") or package_slug,
        "package_slug":     package_slug,
    }


# ---------------------------------------------------------------------------
# Tier classification
# ---------------------------------------------------------------------------

def determine_tier(size_bytes: Optional[int]) -> str:
    """
    Classify a resource by file size into a processing tier.

    Returns:
      "pandas"   → download CSV, load into pandas (< 50 MB)
      "duckdb"   → download CSV, convert to Parquet (50–300 MB, future)
      "zerocopy" → query-only via CKAN SQL / DuckDB httpfs (> 300 MB, future)
      "unknown"  → size metadata missing; optimistically try pandas
    """
    if size_bytes is None or size_bytes <= 0:
        return "unknown"
    if size_bytes <= TIER1_MAX_BYTES:
        return "pandas"
    if size_bytes <= TIER2_MAX_BYTES:
        return "duckdb"
    return "zerocopy"


# ---------------------------------------------------------------------------
# CSV download
# ---------------------------------------------------------------------------

def download_csv_as_dataframe(resource_url: str, max_bytes: int = TIER1_MAX_BYTES) -> pd.DataFrame:
    """
    Stream the CSV at *resource_url* into a pandas DataFrame.

    Aborts the download if received bytes exceed *max_bytes* to protect
    against accidentally importing a large file in a pandas flow.

    Tries UTF-8 first; falls back to latin-1 on decode errors.
    """
    session = requests.Session()
    session.headers["User-Agent"] = "Dfuse-IDP-Connector/1.0"

    try:
        resp = session.get(resource_url, stream=True, timeout=DOWNLOAD_TIMEOUT)
        resp.raise_for_status()
    except requests.RequestException as exc:
        raise RuntimeError(f"Failed to download CSV from IDP: {exc}") from exc

    chunks = []
    received = 0
    for chunk in resp.iter_content(chunk_size=256 * 1024):
        received += len(chunk)
        if received > max_bytes:
            resp.close()
            size_mb = max_bytes // (1024 * 1024)
            raise RuntimeError(
                f"Dataset exceeds the {size_mb} MB limit for in-memory import. "
                "Larger dataset support (Tier 2) is coming soon."
            )
        chunks.append(chunk)

    raw = b"".join(chunks)

    # Try UTF-8, fall back to latin-1.
    for enc in ("utf-8", "latin-1"):
        try:
            df = pd.read_csv(io.BytesIO(raw), encoding=enc, low_memory=False)
            return df
        except UnicodeDecodeError:
            continue
        except pd.errors.ParserError as exc:
            raise RuntimeError(f"CSV parse error: {exc}") from exc

    raise RuntimeError("Could not decode the CSV file (tried utf-8 and latin-1).")


# ---------------------------------------------------------------------------
# Row count from CKAN (lightweight — no data download)
# ---------------------------------------------------------------------------

def fetch_row_count(resource_id: str, api_base: str = CKAN_API_BASE) -> Optional[int]:
    """
    Return the total row count via a zero-row datastore_search call.
    Returns None if DataStore is unavailable or the request times out.
    """
    try:
        resp = requests.get(
            f"{api_base}/datastore_search",
            params={"resource_id": resource_id, "limit": 0},
            timeout=15,
        )
        if resp.ok:
            body = resp.json()
            if body.get("success"):
                return body["result"].get("total")
    except Exception:
        pass
    return None


def fetch_via_datastore(
    resource_id: str,
    api_base: str = CKAN_API_BASE,
    max_rows: int = 200_000,
    page_size: int = 1000,
) -> pd.DataFrame:
    """
    Fetch all rows from CKAN DataStore via paginated datastore_search calls
    and return as a pandas DataFrame.

    Used as a fallback when the direct CSV download URL is unavailable
    (e.g., ckandev file storage returning 500).

    Args:
        resource_id: CKAN resource UUID.
        api_base:    CKAN action API base URL.
        max_rows:    Safety cap — raises RuntimeError if the dataset exceeds
                     this count, to protect against loading huge datasets.
        page_size:   Number of records per API request.
    """
    records = []
    offset = 0
    total: Optional[int] = None
    fields = []

    while True:
        try:
            resp = requests.get(
                f"{api_base}/datastore_search",
                params={"resource_id": resource_id, "limit": page_size, "offset": offset},
                timeout=HTTP_TIMEOUT,
            )
            resp.raise_for_status()
        except requests.RequestException as exc:
            raise RuntimeError(
                f"DataStore fetch failed at offset {offset}: {exc}"
            ) from exc

        body = resp.json()
        if not body.get("success"):
            err = body.get("error", {})
            raise RuntimeError(f"datastore_search returned error: {err}")

        result = body["result"]

        if total is None:
            total = result.get("total", 0)
            if total > max_rows:
                raise RuntimeError(
                    f"Dataset has {total:,} rows, which exceeds the {max_rows:,} row "
                    "safety limit for DataStore import. Large dataset support is coming soon."
                )
            # Capture field metadata on the first page.
            fields = [f["id"] for f in result.get("fields", []) if f["id"] != "_id"]

        batch = result.get("records", [])
        records.extend(batch)
        offset += len(batch)

        if not batch or (total is not None and offset >= total):
            break

    df = pd.DataFrame(records)

    # Drop the CKAN internal row-number column.
    if "_id" in df.columns:
        df = df.drop(columns=["_id"])

    # Enforce column order from field metadata when available.
    if fields:
        ordered = [c for c in fields if c in df.columns]
        extras = [c for c in df.columns if c not in set(ordered)]
        df = df[ordered + extras]

    return df


# ---------------------------------------------------------------------------
# Metadata enrichment
# ---------------------------------------------------------------------------

def build_idp_metadata(
    resource: dict,
    df: pd.DataFrame,
    idp_url: str,
) -> dict:
    """
    Build the DATASET_METADATA payload for an IDP-imported dataset.

    Merges IDP's own column descriptions (additional_info) with the
    DataFrame's actual columns, so the AI analysis step is pre-populated.
    """
    # Map IDP column name → description (case-insensitive key).
    desc_map: dict[str, str] = {}
    for item in resource.get("additional_info") or []:
        col_name = (item.get("name") or item.get("field") or "").strip()
        desc = (item.get("description") or item.get("desc") or "").strip()
        if col_name:
            desc_map[col_name.lower()] = desc

    # Build the columns list in the same shape as analyze-dataset produces.
    columns_meta = []
    for col in df.columns:
        dtype = df[col].dtype
        if pd.api.types.is_numeric_dtype(dtype):
            col_type = "measure"
        else:
            col_type = "dimension"

        columns_meta.append({
            "name":        col,
            "type":        str(dtype),
            "col_type":    col_type,
            "description": desc_map.get(col.lower(), ""),
        })

    # Build a brief dataset summary from IDP metadata fields.
    parts = []
    if resource.get("description"):
        parts.append(resource["description"].strip())
    if resource.get("sector"):
        parts.append(f"Sector: {resource['sector']}.")
    if resource.get("granularity"):
        parts.append(f"Granularity: {resource['granularity']}.")
    if resource.get("years_covered"):
        parts.append(f"Years covered: {resource['years_covered']}.")
    if resource.get("geo_columns"):
        geo_names = [
            g.get("column") or g.get("name") or str(g) if isinstance(g, dict) else str(g)
            for g in resource["geo_columns"]
        ]
        parts.append(f"Geographic columns: {', '.join(geo_names)}.")
    dataset_summary = " ".join(parts) if parts else ""

    # Suggested insights from IDP (used by agent-query prompt later).
    data_insights = resource.get("data_insights") or []
    suggested_questions = []
    for item in data_insights:
        q = item.get("question") or item.get("insight") or ""
        if q:
            suggested_questions.append(q)

    return {
        "filename":          f"{resource['name']}.csv",
        "dataset_name":      resource["name"],
        "upload_timestamp":  pd.Timestamp.now().isoformat(),
        "file_type":         "csv",
        "source":            "idp-ckan",
        "idp_url":           idp_url,
        "idp_resource_id":   resource["id"],
        "idp_package_id":    resource.get("package_id", ""),
        "idp_package_slug":  resource.get("package_slug", ""),
        "idp_tier":          determine_tier(resource.get("size")),
        "years_covered":     resource.get("years_covered", ""),
        "granularity":       resource.get("granularity", ""),
        "sector":            resource.get("sector", ""),
        "geo_columns":       resource.get("geo_columns", []),
        "suggested_questions": suggested_questions,
        # Shape that /analyze-dataset and the AI analysis editor expect:
        "columns":           columns_meta,
        "dataset_summary":   dataset_summary,
    }


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _parse_json_field(value, default=None):
    """
    Parse a field that may be a JSON string, a list, or already None.
    Returns *default* on any parse failure.
    """
    if value is None:
        return default
    if isinstance(value, (list, dict)):
        return value
    if isinstance(value, str):
        import json
        try:
            return json.loads(value)
        except (json.JSONDecodeError, ValueError):
            return default
    return default


def _safe_int(value) -> Optional[int]:
    """Convert a value to int, returning None if not possible."""
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------------------
# Tier 2: IDP DataStore rows → Parquet
# ---------------------------------------------------------------------------

def import_idp_tier2(resource: dict, dataset_id: str) -> dict:
    """
    Import an IDP dataset into Tier 2 DuckDB storage.

    Strategy:
    1. If the resource has a working download URL (CSV), stream it directly
       through DuckDB's read_csv_auto → Parquet (fastest, no RAM spike).
    2. If direct CSV download fails, fall back to paginated datastore_search,
       assemble rows into a DataFrame, and write to Parquet via PyArrow.
       This path is capped at 200K rows to keep memory bounded.

    Args:
        resource:   CKAN resource dict (from resolve_resource).
        dataset_id: UUID for the new Dfuse dataset.

    Returns:
        {"path", "row_count", "columns", "parquet_size_mb"}
    """
    from tier2_engine import dataframe_to_parquet, convert_csv_to_parquet

    download_url = resource.get("url", "")

    # Path 1 — try direct CSV streaming via DuckDB
    if download_url:
        try:
            result = convert_csv_to_parquet(dataset_id, download_url)
            print(f"✅ IDP Tier 2: direct CSV stream → {result['parquet_size_mb']} MB Parquet")
            return result
        except Exception as exc:
            print(f"⚠️  IDP Tier 2: direct CSV failed ({exc}) — falling back to DataStore pagination")

    # Path 2 — paginated datastore_search → PyArrow Parquet
    resource_id = resource.get("id", "")
    if not resource_id:
        raise RuntimeError("Cannot import IDP resource: no resource ID and no download URL.")

    MAX_ROWS = 200_000
    df = fetch_via_datastore(resource_id, max_rows=MAX_ROWS)
    result = dataframe_to_parquet(dataset_id, df)
    print(f"✅ IDP Tier 2: DataStore pagination → {len(df):,} rows → {result['parquet_size_mb']} MB Parquet")
    return result
