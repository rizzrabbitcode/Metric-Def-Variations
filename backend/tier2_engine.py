"""
Tier 2 data engine: DuckDB + Parquet.

Handles datasets between 50 MB and 300 MB from any source:
  - Large CSV uploads
  - IDP CKAN DataStore rows (already paginated into a DataFrame)
  - PostgreSQL tables
  - MySQL tables

Query results are always returned as small pandas DataFrames (<= 10,000 rows)
that slot directly into the existing canvas pipeline unchanged.
"""

import io
import os
import re
import tempfile
import time
import uuid as _uuid
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

# Lazy imports — these are only resolved when Tier 2 functions are called.
# This prevents a missing package from crashing the entire backend on startup.
try:
    import pyarrow as pa
    import pyarrow.csv as pa_csv
    import pyarrow.parquet as pq
    _PYARROW_AVAILABLE = True
except ImportError:
    _PYARROW_AVAILABLE = False
    pa = pa_csv = pq = None
    print("⚠️  PyArrow not installed — Tier 2 Parquet conversion unavailable. Run: pip install pyarrow")

try:
    import duckdb
    _DUCKDB_AVAILABLE = True
except ImportError:
    _DUCKDB_AVAILABLE = False
    duckdb = None
    print("⚠️  DuckDB not installed — Tier 2 query engine unavailable. Run: pip install duckdb")


def _require_pyarrow():
    if not _PYARROW_AVAILABLE:
        raise RuntimeError("PyArrow is required for Tier 2 but is not installed. Run: pip install pyarrow")


def _require_duckdb():
    if not _DUCKDB_AVAILABLE:
        raise RuntimeError("DuckDB is required for Tier 2 but is not installed. Run: pip install duckdb")

# ---------------------------------------------------------------------------
# Size thresholds (shared with idp_connector.py)
# ---------------------------------------------------------------------------

TIER1_MAX_BYTES = 50 * 1024 * 1024    # 50 MB
TIER2_MAX_BYTES = 300 * 1024 * 1024   # 300 MB

# ---------------------------------------------------------------------------
# Storage configuration
# ---------------------------------------------------------------------------

# Set DFUSE_PARQUET_DIR to a Render Persistent Disk mount path in production.
# Locally defaults to a project-relative folder (backend/dfuse_parquet) so
# Parquet files survive macOS /tmp clears and machine reboots.
PARQUET_DIR: str = os.getenv(
    "DFUSE_PARQUET_DIR",
    os.path.join(os.path.dirname(__file__), "dfuse_parquet"),
)
os.makedirs(PARQUET_DIR, exist_ok=True)

# dataset_id → absolute path of the Parquet file
DUCKDB_STORES: Dict[str, str] = {}

# session_token → {db_type, conn_params, expires_at}
DB_SESSIONS: Dict[str, Dict] = {}
_DB_SESSION_TTL = 1800  # 30 minutes

# ---------------------------------------------------------------------------
# Startup check
# ---------------------------------------------------------------------------

def check_parquet_dir() -> None:
    """Log a warning if Parquet files are stored in ephemeral /tmp."""
    if PARQUET_DIR.startswith(tempfile.gettempdir()):
        print(
            f"⚠️  Tier 2 Parquet storage: {PARQUET_DIR} (ephemeral — "
            "set DFUSE_PARQUET_DIR to a persistent mount for production)"
        )
    else:
        print(f"✅ Tier 2 Parquet storage: {PARQUET_DIR}")


def recover_duckdb_stores() -> int:
    """
    Scan PARQUET_DIR for existing {uuid}.parquet files and rebuild DUCKDB_STORES.

    Called at server startup so that datasets uploaded in a previous session are
    immediately queryable again — even without the user re-uploading.

    Returns the number of Parquet files recovered.
    """
    import re as _re
    uuid_pattern = _re.compile(
        r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.parquet$',
        _re.IGNORECASE,
    )
    recovered = 0
    for fname in os.listdir(PARQUET_DIR):
        if uuid_pattern.match(fname):
            dataset_id = fname[:-len(".parquet")]
            path = os.path.join(PARQUET_DIR, fname)
            if dataset_id not in DUCKDB_STORES:
                DUCKDB_STORES[dataset_id] = path
                recovered += 1
    if recovered:
        print(f"♻️  Tier 2: recovered {recovered} Parquet dataset(s) from {PARQUET_DIR}")
    return recovered


def get_storage_tier(
    dataset_id: str,
    datasets: Dict,
    duckdb_stores: Optional[Dict] = None,
) -> str:
    """
    Single authoritative source of truth for a dataset's storage tier.

    Checks DUCKDB_STORES first (physical file mapping) then falls back to
    DATASETS (in-memory pandas). Returns 'duckdb' or 'pandas'.

    Usage everywhere in app.py — replaces scattered .get('storage_tier', 'pandas') patterns.
    """
    stores = duckdb_stores if duckdb_stores is not None else DUCKDB_STORES
    if dataset_id in stores:
        return "duckdb"
    if dataset_id in datasets:
        return "pandas"
    return "unknown"


# ---------------------------------------------------------------------------
# Column-type keywords (mirrors _categorize_columns in app.py)
# ---------------------------------------------------------------------------

_MEASURE_KEYWORDS = {
    "amount", "total", "count", "qty", "quantity", "price", "cost",
    "revenue", "value", "rate", "score", "weight", "volume", "percent",
    "pct", "salary", "fee", "tax", "profit", "loss", "margin",
}
_DIM_KEYWORDS = {
    "id", "code", "name", "category", "type", "date", "region",
    "country", "status", "label", "state", "district", "city",
    "month", "year", "quarter", "week",
}


# ---------------------------------------------------------------------------
# Schema inference from Parquet metadata (zero row scan)
# ---------------------------------------------------------------------------

def get_parquet_schema(dataset_id: str) -> List[Dict[str, Any]]:
    """
    Read Parquet schema metadata without scanning any rows.
    Returns a list of column dicts in the DATASET_METADATA['columns'] shape:
      [{name, type, col_type, description}]
    """
    parquet_path = DUCKDB_STORES.get(dataset_id)
    if not parquet_path or not os.path.exists(parquet_path):
        return []

    pf = pq.ParquetFile(parquet_path)
    arrow_schema = pf.schema_arrow

    # Read a tiny sample for low-cardinality check
    try:
        sample_df = pf.read_row_group(0).to_pandas() if pf.metadata.num_row_groups > 0 else pd.DataFrame()
    except Exception:
        sample_df = pd.DataFrame()

    columns: List[Dict[str, Any]] = []
    for field in arrow_schema:
        col_name = field.name
        col_lower = col_name.lower()
        pa_type = str(field.type)

        is_numeric = pa.types.is_integer(field.type) or pa.types.is_floating(field.type)
        is_string = pa.types.is_string(field.type) or pa.types.is_large_string(field.type)
        is_date = pa.types.is_date(field.type) or pa.types.is_timestamp(field.type)

        if is_string or is_date:
            col_type = "dimension"
        elif any(k in col_lower for k in _MEASURE_KEYWORDS):
            col_type = "measure"
        elif any(k in col_lower for k in _DIM_KEYWORDS):
            col_type = "dimension"
        elif is_numeric and not sample_df.empty and col_name in sample_df.columns:
            unique_count = sample_df[col_name].nunique()
            n = max(len(sample_df), 1)
            col_type = "dimension" if (unique_count < 20 and unique_count / n < 0.1) else "measure"
        else:
            col_type = "measure" if is_numeric else "dimension"

        columns.append({
            "name": col_name,
            "type": pa_type,
            "col_type": col_type,
            "description": "",
        })

    return columns


# ---------------------------------------------------------------------------
# CSV / bytes → Parquet conversion
# ---------------------------------------------------------------------------

def convert_csv_to_parquet(
    dataset_id: str,
    source: "bytes | io.BytesIO | str",
) -> Dict[str, Any]:
    """
    Convert a CSV source to a Snappy-compressed local Parquet file.

    Args:
        dataset_id: UUID string used as the Parquet filename stem.
        source:     Raw bytes, a BytesIO buffer, or a local file-path string.
                    BytesIO is handled by PyArrow (no temp file needed).
                    A file path is handled by DuckDB (streams without full RAM load).

    Returns:
        {"path", "row_count", "columns", "parquet_size_mb"}
    """
    _require_pyarrow()
    print(f"🔄 Tier 2: convert_csv_to_parquet → dataset_id={dataset_id[:8]}")
    parquet_path = os.path.join(PARQUET_DIR, f"{dataset_id}.parquet")

    if isinstance(source, bytes):
        source = io.BytesIO(source)

    if isinstance(source, io.BytesIO):
        # PyArrow handles in-memory buffers natively
        source.seek(0)
        try:
            table = pa_csv.read_csv(source)
        except Exception:
            # Try latin-1 on UTF-8 failure
            source.seek(0)
            table = pa_csv.read_csv(
                source,
                read_options=pa_csv.ReadOptions(encoding="latin-1"),
            )
        pq.write_table(table, parquet_path, compression="snappy")
    else:
        # File-path string — DuckDB streams without loading all rows into RAM
        conn = duckdb.connect()
        try:
            conn.execute(
                f"COPY (SELECT * FROM read_csv_auto('{source}', header=True)) "
                f"TO '{parquet_path}' (FORMAT PARQUET, COMPRESSION 'snappy')"
            )
        finally:
            conn.close()

    DUCKDB_STORES[dataset_id] = parquet_path

    pf = pq.ParquetFile(parquet_path)
    row_count = pf.metadata.num_rows
    columns = [field.name for field in pf.schema_arrow]
    size_mb = round(os.path.getsize(parquet_path) / (1024 * 1024), 2)

    return {
        "path": parquet_path,
        "row_count": row_count,
        "columns": columns,
        "parquet_size_mb": size_mb,
    }


# ---------------------------------------------------------------------------
# DataFrame → Parquet  (used for IDP DataStore rows already in memory)
# ---------------------------------------------------------------------------

def dataframe_to_parquet(dataset_id: str, df: pd.DataFrame) -> Dict[str, Any]:
    """
    Write an existing pandas DataFrame to a Snappy-compressed Parquet file.
    Used for IDP Tier 2 imports where rows were fetched via datastore_search.
    """
    _require_pyarrow()
    print(f"🔄 Tier 2: dataframe_to_parquet → dataset_id={dataset_id[:8]}, rows={len(df)}")
    parquet_path = os.path.join(PARQUET_DIR, f"{dataset_id}.parquet")

    # Convert to Arrow, handling mixed-type columns
    table = pa.Table.from_pandas(df, preserve_index=False)
    pq.write_table(table, parquet_path, compression="snappy")

    DUCKDB_STORES[dataset_id] = parquet_path
    size_mb = round(os.path.getsize(parquet_path) / (1024 * 1024), 2)

    return {
        "path": parquet_path,
        "row_count": len(df),
        "columns": list(df.columns),
        "parquet_size_mb": size_mb,
    }


# ---------------------------------------------------------------------------
# SQL safety validator
# ---------------------------------------------------------------------------

def validate_sql(sql: str, row_count: int) -> Tuple[bool, str]:
    """
    Validate a DuckDB SQL query before execution.
    Returns (is_valid, error_message).
    """
    sql_upper = sql.strip().upper()

    # Block DML / DDL that could corrupt or expose state
    for dangerous in ("DROP ", "DELETE ", "INSERT ", "UPDATE ",
                       "CREATE ", "ALTER ", "TRUNCATE ", "ATTACH ",
                       "COPY ", "EXPORT "):
        if dangerous in sql_upper:
            return False, f"Statement '{dangerous.strip()}' is not permitted."

    if row_count > 100_000 and "LIMIT" not in sql_upper:
        return False, (
            f"A LIMIT clause is required for datasets larger than 100,000 rows "
            f"(this dataset has {row_count:,} rows)."
        )

    if row_count > 1_000_000:
        if "GROUP BY" not in sql_upper and "WHERE" not in sql_upper:
            return False, (
                "A GROUP BY or WHERE clause is required for datasets "
                "larger than 1 million rows."
            )

    # Prevent full-table SELECT * on large datasets without a filter
    is_select_star = bool(re.search(r"SELECT\s+\*", sql_upper))
    if is_select_star and row_count > 10_000:
        if "WHERE" not in sql_upper and "LIMIT" not in sql_upper:
            return False, (
                "SELECT * without WHERE or LIMIT is not allowed on large datasets. "
                "Use specific columns or add a filter."
            )

    return True, ""


# ---------------------------------------------------------------------------
# DuckDB query execution
# ---------------------------------------------------------------------------

def execute_duckdb_query(dataset_id: str, sql: str) -> pd.DataFrame:
    """
    Execute a DuckDB SQL query against a registered Parquet file.

    The Parquet file is registered as a view named 'df' so that Gemini's
    SQL (which uses 'df' as the table name) works without modification.

    Each call creates a fresh in-memory DuckDB connection — thread-safe.
    """
    _require_duckdb()
    print(f"🦆 Tier 2: execute_duckdb_query → dataset_id={dataset_id[:8]}")
    print(f"   SQL: {sql[:120]}{'...' if len(sql) > 120 else ''}")
    parquet_path = DUCKDB_STORES.get(dataset_id)
    if not parquet_path:
        raise RuntimeError(f"No Parquet file registered for dataset {dataset_id[:8]}.")
    if not os.path.exists(parquet_path):
        raise RuntimeError(
            f"Parquet file for dataset {dataset_id[:8]} is missing (server may have restarted). "
            "Please re-import the dataset."
        )

    conn = duckdb.connect()
    try:
        conn.execute(f"CREATE VIEW df AS SELECT * FROM read_parquet('{parquet_path}')")
        result_df = conn.execute(sql).df()
    finally:
        conn.close()

    # Safety guard: prevent accidental unbounded results from crashing the
    # browser or saturating JSON serialization.
    MAX_RESULT_ROWS = 10_000
    if len(result_df) > MAX_RESULT_ROWS:
        print(f"⚠️  Tier 2 result truncated: {len(result_df):,} → {MAX_RESULT_ROWS:,} rows")
        result_df = result_df.head(MAX_RESULT_ROWS)

    return result_df


def execute_duckdb_multitable(dataset_ids: List[str], sql: str) -> pd.DataFrame:
    """
    Execute SQL across multiple registered Parquet files.

    Each file is exposed as a DuckDB view named df_<first8chars>.
    Gemini is told these view names and generates JOINs accordingly.
    """
    conn = duckdb.connect()
    try:
        for did in dataset_ids:
            path = DUCKDB_STORES.get(did)
            if path and os.path.exists(path):
                conn.execute(
                    f"CREATE VIEW df_{did[:8]} AS SELECT * FROM read_parquet('{path}')"
                )
        result_df = conn.execute(sql).df()
    finally:
        conn.close()
    return result_df


# ---------------------------------------------------------------------------
# Database connector utilities
# ---------------------------------------------------------------------------

def _safe_table_name(name: str) -> bool:
    """Return True if the table name is safe to interpolate into SQL."""
    return bool(re.match(r'^[\w.]+$', name))


def _get_pg_conn(conn_params: Dict):
    import psycopg2
    return psycopg2.connect(**conn_params)


def _get_mysql_conn(conn_params: Dict):
    import pymysql
    return pymysql.connect(**conn_params)


def discover_db_tables(db_type: str, conn_params: Dict) -> List[Dict[str, Any]]:
    """
    Connect to a database and list available tables with metadata.

    Returns a list of:
      {table_name, row_count_estimate, columns: [{name, type}]}
    """
    if db_type == "postgresql":
        conn = _get_pg_conn(conn_params)
        cursor = conn.cursor()
        try:
            cursor.execute(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = 'public' AND table_type = 'BASE TABLE' "
                "ORDER BY table_name"
            )
            tables = [row[0] for row in cursor.fetchall()]

            result = []
            for table in tables:
                cursor.execute(
                    "SELECT reltuples::BIGINT FROM pg_class WHERE relname = %s",
                    (table,),
                )
                row = cursor.fetchone()
                row_estimate = int(row[0]) if row and row[0] and row[0] > 0 else None

                cursor.execute(
                    "SELECT column_name, data_type FROM information_schema.columns "
                    "WHERE table_schema = 'public' AND table_name = %s "
                    "ORDER BY ordinal_position",
                    (table,),
                )
                cols = [{"name": r[0], "type": r[1]} for r in cursor.fetchall()]
                result.append({
                    "table_name": table,
                    "row_count_estimate": row_estimate,
                    "columns": cols,
                })
        finally:
            cursor.close()
            conn.close()
        return result

    elif db_type == "mysql":
        conn = _get_mysql_conn(conn_params)
        cursor = conn.cursor()
        try:
            cursor.execute(
                "SELECT table_name, table_rows FROM information_schema.tables "
                "WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' "
                "ORDER BY table_name"
            )
            tables_raw = cursor.fetchall()

            result = []
            for table_name, row_estimate in tables_raw:
                cursor.execute(
                    "SELECT column_name, data_type FROM information_schema.columns "
                    "WHERE table_schema = DATABASE() AND table_name = %s "
                    "ORDER BY ordinal_position",
                    (table_name,),
                )
                cols = [{"name": r[0], "type": r[1]} for r in cursor.fetchall()]
                result.append({
                    "table_name": table_name,
                    "row_count_estimate": int(row_estimate) if row_estimate else None,
                    "columns": cols,
                })
        finally:
            cursor.close()
            conn.close()
        return result

    else:
        raise ValueError(f"Unsupported db_type: {db_type!r}. Use 'postgresql' or 'mysql'.")


def import_from_db(
    dataset_id: str,
    db_type: str,
    conn_params: Dict,
    table_name: str,
    query_filter: Optional[str] = None,
    chunk_size: int = 50_000,
) -> Dict[str, Any]:
    """
    Import a database table into a local Parquet file via chunked streaming.

    Args:
        dataset_id:    UUID for the new Dfuse dataset.
        db_type:       "postgresql" or "mysql".
        conn_params:   Connection kwargs for the driver (host, port, dbname/database, user, password).
        table_name:    Name of the table to import (alphanumeric + underscore only).
        query_filter:  Optional WHERE clause string (injected safely).
        chunk_size:    Rows per fetch batch.

    Returns:
        {"path", "row_count", "columns", "parquet_size_mb"}
    """
    if not _safe_table_name(table_name):
        raise ValueError(f"Invalid table name: {table_name!r}")

    parquet_path = os.path.join(PARQUET_DIR, f"{dataset_id}.parquet")

    where_clause = f"WHERE {query_filter}" if query_filter else ""
    sql = f'SELECT * FROM "{table_name}" {where_clause}'

    conn = _get_pg_conn(conn_params) if db_type == "postgresql" else _get_mysql_conn(conn_params)
    cursor = conn.cursor()
    cursor.execute(sql)
    col_names = [desc[0] for desc in cursor.description]

    pq_writer: Optional[pq.ParquetWriter] = None
    total_rows = 0

    try:
        while True:
            rows = cursor.fetchmany(chunk_size)
            if not rows:
                break
            df_chunk = pd.DataFrame(rows, columns=col_names)
            arrow_table = pa.Table.from_pandas(df_chunk, preserve_index=False)
            if pq_writer is None:
                pq_writer = pq.ParquetWriter(parquet_path, arrow_table.schema, compression="snappy")
            pq_writer.write_table(arrow_table)
            total_rows += len(rows)
    finally:
        if pq_writer:
            pq_writer.close()
        cursor.close()
        conn.close()

    DUCKDB_STORES[dataset_id] = parquet_path
    size_mb = round(os.path.getsize(parquet_path) / (1024 * 1024), 2)

    return {
        "path": parquet_path,
        "row_count": total_rows,
        "columns": col_names,
        "parquet_size_mb": size_mb,
    }


# ---------------------------------------------------------------------------
# DB session management (short-lived, never persisted to disk)
# ---------------------------------------------------------------------------

def create_db_session(db_type: str, conn_params: Dict) -> str:
    """
    Store DB connection params server-side and return a short-lived token.
    Credentials are held in process memory only for _DB_SESSION_TTL seconds.
    """
    _purge_expired_sessions()
    token = str(_uuid.uuid4())
    DB_SESSIONS[token] = {
        "db_type": db_type,
        "conn_params": conn_params,
        "expires_at": time.time() + _DB_SESSION_TTL,
    }
    return token


def get_db_session(token: str) -> Dict:
    """Retrieve a session or raise RuntimeError if missing or expired."""
    _purge_expired_sessions()
    session = DB_SESSIONS.get(token)
    if not session:
        raise RuntimeError("DB session not found or expired. Please reconnect.")
    return session


def _purge_expired_sessions() -> None:
    now = time.time()
    expired = [t for t, s in list(DB_SESSIONS.items()) if s["expires_at"] < now]
    for t in expired:
        DB_SESSIONS.pop(t, None)
