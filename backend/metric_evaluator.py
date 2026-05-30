"""
Metric preview evaluator for SUM(col) expressions.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

import pandas as pd

NUMERIC_TYPES = {"int64", "int32", "float64", "float32", "int", "float"}


def _format_value(value: float, fmt: str = "number") -> str:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return "—"
    try:
        v = float(value)
    except (TypeError, ValueError):
        return str(value)

    if fmt == "currency":
        if abs(v) >= 1_000_000:
            return f"${v / 1_000_000:.1f}M"
        if abs(v) >= 1_000:
            return f"${v / 1_000:.1f}K"
        return f"${v:,.2f}"
    if fmt == "percentage":
        return f"{v * 100:.1f}%"
    if fmt == "decimal":
        return f"{v:.2f}"
    if abs(v) >= 1_000_000:
        return f"{v / 1_000_000:.1f}M"
    if abs(v) >= 1_000:
        return f"{v / 1_000:.1f}K"
    return f"{v:,.0f}"


def _apply_filters(df: pd.DataFrame, filters: Optional[List[dict]]) -> pd.DataFrame:
    if not filters:
        return df
    result = df.copy()
    for f in filters:
        field = f.get("field")
        op = f.get("operator", "=")
        val = f.get("value")
        if not field or field not in result.columns:
            continue
        col = result[field]
        if op == "=":
            result = result[col.astype(str) == str(val)]
        elif op == "!=":
            result = result[col.astype(str) != str(val)]
        elif op == ">":
            result = result[pd.to_numeric(col, errors="coerce") > float(val)]
        elif op == "<":
            result = result[pd.to_numeric(col, errors="coerce") < float(val)]
        elif op == ">=":
            result = result[pd.to_numeric(col, errors="coerce") >= float(val)]
        elif op == "<=":
            result = result[pd.to_numeric(col, errors="coerce") <= float(val)]
        elif op == "contains":
            result = result[col.astype(str).str.contains(str(val), case=False, na=False)]
    return result


def _agg_series(series: pd.Series, func: str):
    func = func.upper()
    if func == "SUM":
        return pd.to_numeric(series, errors="coerce").sum()
    if func == "AVG":
        return pd.to_numeric(series, errors="coerce").mean()
    if func == "MIN":
        return pd.to_numeric(series, errors="coerce").min()
    if func == "MAX":
        return pd.to_numeric(series, errors="coerce").max()
    if func == "COUNT":
        return series.count()
    return None


def _eval_expression_pandas(df: pd.DataFrame, expression: str) -> float:
    """Evaluate SUM(col) style expression on a dataframe."""
    expr = expression.strip()

    def replacer(match):
        func = match.group(1).upper()
        field = match.group(2)
        if field == "*":
            val = len(df)
        else:
            val = _agg_series(df[field], func)
        return str(float(val) if val is not None and not pd.isna(val) else 0)

    py_expr = re.sub(
        r"\b(SUM|AVG|MIN|MAX|COUNT)\s*\(\s*(\*|[a-zA-Z_][a-zA-Z0-9_]*)\s*\)",
        replacer,
        expr,
        flags=re.IGNORECASE,
    )
    try:
        result = eval(py_expr, {"__builtins__": {}}, {})  # noqa: S307 — controlled numeric expr
        return float(result)
    except Exception:
        return 0.0


def _find_date_column(df: pd.DataFrame, columns: List[dict]) -> Optional[str]:
    for col in columns:
        name = col.get("name", "")
        if name not in df.columns:
            continue
        ctype = str(col.get("type", "")).lower()
        if "date" in ctype or "time" in ctype:
            return name
        if re.search(r"date|time|created|closed", name, re.I):
            return name
    return None


def _time_bucket(series: pd.Series, grain: str) -> pd.Series:
    dt = pd.to_datetime(series, errors="coerce")
    grain = (grain or "month").lower()
    if grain == "day":
        return dt.dt.to_period("D").astype(str)
    if grain == "week":
        return dt.dt.to_period("W").astype(str)
    if grain == "quarter":
        return dt.dt.to_period("Q").astype(str)
    if grain == "year":
        return dt.dt.to_period("Y").astype(str)
    return dt.dt.to_period("M").astype(str)


def preview_metric_pandas(
    df: pd.DataFrame,
    expression: str,
    columns: List[dict],
    filters: Optional[List[dict]] = None,
    time_grain: Optional[str] = None,
    breakdown_dimension: Optional[str] = None,
    fmt: str = "number",
) -> Dict[str, Any]:
    filtered = _apply_filters(df, filters)
    sample_value = _eval_expression_pandas(filtered, expression)

    trend = []
    date_col = _find_date_column(filtered, columns)
    if time_grain and date_col and len(filtered) > 0:
        filtered = filtered.copy()
        filtered["_period"] = _time_bucket(filtered[date_col], time_grain)
        periods = filtered["_period"].dropna().unique()
        periods = sorted(periods)[-12:]
        for p in periods:
            subset = filtered[filtered["_period"] == p]
            trend.append({"period": str(p), "value": _eval_expression_pandas(subset, expression)})

    breakdown = []
    if breakdown_dimension and breakdown_dimension in filtered.columns:
        grouped = filtered.groupby(breakdown_dimension, dropna=False)
        for label, group in grouped:
            breakdown.append({
                "label": str(label) if label is not None else "(null)",
                "value": _eval_expression_pandas(group, expression),
            })
        breakdown.sort(key=lambda x: x["value"], reverse=True)
        breakdown = breakdown[:5]

    underlying_rows = []
    if len(filtered) > 0:
        sample = filtered.head(10)
        underlying_rows = sample.where(pd.notna(sample), None).to_dict(orient="records")

    return {
        "sample_value": sample_value,
        "formatted_value": _format_value(sample_value, fmt),
        "trend": trend,
        "breakdown": breakdown,
        "underlying_rows": underlying_rows,
    }


def preview_metric_duckdb(
    dataset_id: str,
    expression: str,
    duckdb_stores: dict,
    columns: List[dict],
    filters: Optional[List[dict]] = None,
    time_grain: Optional[str] = None,
    breakdown_dimension: Optional[str] = None,
    fmt: str = "number",
) -> Dict[str, Any]:
    """Simplified DuckDB preview — aggregate total only when full SQL translation unavailable."""
    try:
        import duckdb
        parquet_path = duckdb_stores.get(dataset_id)
        if not parquet_path:
            raise ValueError("Parquet path not found for dataset")
        con = duckdb.connect(":memory:")
        con.execute(f"CREATE VIEW df AS SELECT * FROM read_parquet('{parquet_path}')")

        where_clauses = []
        if filters:
            for f in filters:
                field = f.get("field")
                op = f.get("operator", "=")
                val = f.get("value")
                if not field:
                    continue
                safe_val = str(val).replace("'", "''")
                if op == "=":
                    where_clauses.append(f'"{field}" = \'{safe_val}\'')
                elif op == "contains":
                    where_clauses.append(f'"{field}" ILIKE \'%{safe_val}%\'')
        where_sql = (" WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

        # Simple single-aggregate preview
        agg_match = re.match(
            r"\s*(SUM|AVG|MIN|MAX|COUNT)\s*\(\s*(\*|[a-zA-Z_][a-zA-Z0-9_]*)\s*\)\s*$",
            expression.strip(),
            re.I,
        )
        if agg_match:
            func = agg_match.group(1).upper()
            field = agg_match.group(2)
            if field == "*":
                sql = f"SELECT COUNT(*) AS val FROM df{where_sql}"
            else:
                sql = f'SELECT {func}("{field}") AS val FROM df{where_sql}'
            row = con.execute(sql).fetchone()
            sample_value = float(row[0]) if row and row[0] is not None else 0.0
        else:
            sample_value = 0.0

        con.close()
        return {
            "sample_value": sample_value,
            "formatted_value": _format_value(sample_value, fmt),
            "trend": [],
            "breakdown": [],
            "underlying_rows": [],
        }
    except Exception as exc:
        return {
            "sample_value": None,
            "formatted_value": "—",
            "trend": [],
            "breakdown": [],
            "underlying_rows": [],
            "error": str(exc),
        }
