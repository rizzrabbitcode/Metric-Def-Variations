"""
SUM(col) metric expression validator for Semantic Layer v2.
"""
from __future__ import annotations

import re
from difflib import SequenceMatcher
from typing import Any, Dict, List, Optional, Set, Tuple

AGG_FUNCS = {"SUM", "AVG", "MIN", "MAX", "COUNT"}
NUMERIC_AGG = {"SUM", "AVG", "MIN", "MAX"}
NUMERIC_TYPES = {
    "int64", "int32", "float64", "float32", "int", "float", "number", "double", "decimal"
}


def _is_numeric_col(col: dict) -> bool:
    if col.get("col_type") == "measure":
        return True
    ctype = str(col.get("type", "")).lower()
    return any(t in ctype for t in NUMERIC_TYPES)


def _col_map(columns: List[dict]) -> Dict[str, dict]:
    return {c["name"]: c for c in columns if c.get("name")}


def _extract_agg_calls(expression: str) -> List[Tuple[str, str, int, int]]:
    """Return list of (func, field, start, end) for AGG(field) calls."""
    results = []
    pattern = re.compile(
        r"\b(SUM|AVG|MIN|MAX|COUNT)\s*\(\s*(\*|[a-zA-Z_][a-zA-Z0-9_]*)\s*\)",
        re.IGNORECASE,
    )
    for m in pattern.finditer(expression):
        results.append((m.group(1).upper(), m.group(2), m.start(2), m.end(2)))
    return results


def _extract_identifiers(expression: str) -> Set[str]:
    """Bare identifiers outside of function calls."""
    # Remove function calls first
    stripped = re.sub(
        r"\b(SUM|AVG|MIN|MAX|COUNT)\s*\(\s*(\*|[a-zA-Z_][a-zA-Z0-9_]*)\s*\)",
        " ",
        expression,
        flags=re.IGNORECASE,
    )
    ids = set(re.findall(r"\b[a-zA-Z_][a-zA-Z0-9_]*\b", stripped))
    ids -= AGG_FUNCS
    return ids


def _check_syntax(expression: str) -> List[dict]:
    errors = []
    if not expression or not expression.strip():
        return [{"message": "Expression is empty", "start": 0, "end": 0}]

    # Bracket balance
    depth = 0
    for i, ch in enumerate(expression):
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth < 0:
                errors.append({"message": "Unmatched closing parenthesis", "start": i, "end": i + 1})
                break
    if depth > 0:
        errors.append({"message": "Missing closing parenthesis", "start": len(expression) - 1, "end": len(expression)})

    # Invalid operators
    if re.search(r"[+\-*/]{2,}", expression.replace(" ", "")):
        errors.append({"message": "Invalid consecutive operators", "start": 0, "end": len(expression)})

    # Incomplete expression trailing operator
    if re.search(r"[+\-*/]\s*$", expression.strip()):
        errors.append({"message": "Incomplete expression: trailing operator", "start": len(expression.strip()) - 1, "end": len(expression)})

    return errors


def _fuzzy_column(name: str, columns: List[str], threshold: float = 0.75) -> Optional[str]:
    best = None
    best_score = 0
    lower = name.lower()
    for col in columns:
        score = SequenceMatcher(None, lower, col.lower()).ratio()
        if score > best_score and score >= threshold:
            best_score = score
            best = col
    return best


def _normalize_name(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (name or "").lower()).strip()


def _name_similarity(a: str, b: str) -> float:
    return SequenceMatcher(None, _normalize_name(a), _normalize_name(b)).ratio()


def _expression_field_refs(expression: str) -> Set[str]:
    refs = set()
    for _, field, _, _ in _extract_agg_calls(expression):
        if field != "*":
            refs.add(field)
    refs |= _extract_identifiers(expression)
    return refs


def validate_metric_expression(
    expression: str,
    columns: List[dict],
    existing_metrics: Optional[List[dict]] = None,
) -> Dict[str, Any]:
    """
    Validate a SUM(col) style metric expression.

    Returns:
        {
          "valid": bool,
          "errors": [{"message", "start", "end"}],
          "warnings": [{"message"}],
          "suggestions": [{"message", "fix", "explanation"}],
        }
    """
    errors: List[dict] = []
    warnings: List[dict] = []
    suggestions: List[dict] = []

    errors.extend(_check_syntax(expression))
    if errors:
        return {"valid": False, "errors": errors, "warnings": warnings, "suggestions": suggestions}

    cmap = _col_map(columns)
    col_names = list(cmap.keys())

    # Validate aggregation calls
    for func, field, start, end in _extract_agg_calls(expression):
        if field == "*":
            if func != "COUNT":
                errors.append({
                    "message": f"{func} requires a column name, not *",
                    "start": start,
                    "end": end,
                })
            continue

        if field not in cmap:
            fuzzy = _fuzzy_column(field, col_names)
            if fuzzy:
                suggestions.append({
                    "message": f"Did you mean {func}({fuzzy})?",
                    "fix": expression[:start] + fuzzy + expression[end:],
                    "explanation": f"Column '{field}' was not found. '{fuzzy}' is the closest match.",
                })
            errors.append({
                "message": f"Unknown field: {field}",
                "start": start,
                "end": end,
            })
            continue

        col = cmap[field]
        if func in NUMERIC_AGG and not _is_numeric_col(col):
            errors.append({
                "message": f"{func} requires numeric input. '{field}' is not numeric.",
                "start": start,
                "end": end,
            })

    # Bare identifiers
    for ident in _extract_identifiers(expression):
        if ident not in cmap:
            fuzzy = _fuzzy_column(ident, col_names)
            if fuzzy:
                suggestions.append({
                    "message": f"Did you mean {fuzzy}?",
                    "fix": re.sub(rf"\b{re.escape(ident)}\b", fuzzy, expression),
                    "explanation": f"Field '{ident}' was not found.",
                })
            errors.append({
                "message": f"Unknown field: {ident}",
                "start": 0,
                "end": len(expression),
            })
        else:
            col = cmap[ident]
            # Check if used in numeric context with text field (heuristic: adjacent to operator)
            if not _is_numeric_col(col):
                if re.search(rf"[+\-*/]\s*{re.escape(ident)}|{re.escape(ident)}\s*[+\-*/]", expression):
                    errors.append({
                        "message": f"Numeric and text values cannot be combined ('{ident}' is text).",
                        "start": 0,
                        "end": len(expression),
                    })

    # Cross-field type mixing inside arithmetic without aggregates
    numeric_ids = {n for n in _extract_identifiers(expression) if n in cmap and _is_numeric_col(cmap[n])}
    text_ids = {n for n in _extract_identifiers(expression) if n in cmap and not _is_numeric_col(cmap[n])}
    if numeric_ids and text_ids and re.search(r"[+\-*/]", expression):
        errors.append({
            "message": "Numeric and text values cannot be combined.",
            "start": 0,
            "end": len(expression),
        })

    # Existing metric suggestions
    if existing_metrics:
        expr_refs = _expression_field_refs(expression)
        for m in existing_metrics:
            mname = m.get("name", "")
            mexpr = m.get("expression", "")
            if mname and _name_similarity(mname, expression) > 0.6:
                suggestions.append({
                    "message": f"Existing metric available: {mname}.",
                    "fix": mexpr,
                    "explanation": f"A similar metric '{mname}' is already defined.",
                })
            # Suggest better column if similar name exists
            for ref in expr_refs:
                for col in col_names:
                    if col != ref and _name_similarity(ref, col) > 0.8 and "net" in col.lower():
                        suggestions.append({
                            "message": f"Use {col} instead of {ref}.",
                            "fix": expression.replace(ref, col),
                            "explanation": f"'{col}' may be a more precise measure than '{ref}'.",
                        })

    valid = len(errors) == 0
    if valid and suggestions:
        warnings.append({"message": "Suggestions available — review before saving."})

    return {
        "valid": valid,
        "errors": errors,
        "warnings": warnings,
        "suggestions": suggestions,
    }


def find_similar_metrics(
    name: str,
    expression: str,
    existing_metrics: List[dict],
    threshold: float = 0.55,
) -> List[dict]:
    """Return top similar metrics sorted by score."""
    if not existing_metrics:
        return []

    candidate_refs = _expression_field_refs(expression)
    results = []

    for m in existing_metrics:
        mname = m.get("name", "")
        mexpr = m.get("expression", "")
        name_score = _name_similarity(name, mname) if name else 0
        mrefs = _expression_field_refs(mexpr)
        ref_overlap = len(candidate_refs & mrefs) / max(len(candidate_refs | mrefs), 1) if candidate_refs or mrefs else 0
        expr_score = SequenceMatcher(None, (expression or "").lower(), (mexpr or "").lower()).ratio()
        score = max(name_score * 0.5 + expr_score * 0.3 + ref_overlap * 0.2, name_score, expr_score)
        if score >= threshold:
            results.append({
                "id": m.get("id"),
                "name": mname,
                "expression": mexpr,
                "score": round(score, 3),
            })

    results.sort(key=lambda x: x["score"], reverse=True)
    return results[:3]
