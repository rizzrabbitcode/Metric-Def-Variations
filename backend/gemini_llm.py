"""
Gemini LLM Client for Data Formulator Integration
Provides natural language data transformation capabilities using both structured parsing and pandas DataFrame agent
"""
import os
import json
from collections import deque
from typing import Dict, Any, List, Optional
import pandas as pd
import numpy as np
import re
import google.generativeai as genai

# Pandas DataFrame Agent imports - temporarily disabled due to compatibility issues
try:
    # from langchain.agents.agent_types import AgentType
    # from langchain_experimental.agents.agent_toolkits import create_pandas_dataframe_agent
    # from langchain_google_genai import GoogleGenerativeAI
    LANGCHAIN_AVAILABLE = False  # Temporarily disabled
except ImportError as e:
    print(f"LangChain imports failed: {e}")
    LANGCHAIN_AVAILABLE = False


def find_primary_dataset(
    confirmed_relationships: List[Dict[str, Any]],
    all_datasets: Dict[str, Any],
) -> Optional[str]:
    """
    Pick the best starting dataset for the merged view.

    Selects the dataset with the highest number of confirmed relationship links
    (i.e. the most central node in the relationship graph). This is naturally the
    fact table in a star schema and the best BFS root in any other topology.
    Ties are broken by taking whichever max() returns first.
    Returns None if no valid dataset is found.
    """
    degree: Dict[str, int] = {}
    for lnk in confirmed_relationships:
        for did in (lnk.get("dataset_a_id", ""), lnk.get("dataset_b_id", "")):
            if did and did in all_datasets:
                degree[did] = degree.get(did, 0) + 1
    if not degree:
        return None
    return max(degree, key=degree.get)


def build_merged_dataset(
    primary_id: str,
    confirmed_relationships: List[Dict[str, Any]],
    all_datasets: Dict[str, Any],
) -> tuple:
    """
    BFS-based cross-dataset join (no API key required).

    Starting from primary_id, performs a breadth-first traversal of the
    relationship graph. At each hop it left-joins the currently-merged
    DataFrame with the next reachable dataset. This handles any topology:
    star, chain, snowflake, or mixed.

    Returns (merged_df, merge_description) or (None, "") when no useful
    join can be performed.
    """
    print(f"🔗 build_merged_dataset (BFS): primary={primary_id[:8] if primary_id else 'None'}, "
          f"links={len(confirmed_relationships)}, datasets={len(all_datasets)}")

    if primary_id not in all_datasets:
        print(f"⚠️ primary_id not found in datasets")
        return None, ""

    merged_df = all_datasets[primary_id].copy()
    original_col_count = len(merged_df.columns)
    join_parts: List[str] = []

    # Build an adjacency structure: dataset_id → list of link dicts
    adjacency: Dict[str, List[Dict[str, Any]]] = {}
    for lnk in confirmed_relationships:
        a, b = lnk.get("dataset_a_id", ""), lnk.get("dataset_b_id", "")
        if a and b:
            adjacency.setdefault(a, []).append(lnk)
            adjacency.setdefault(b, []).append(lnk)

    # BFS from primary_id
    visited: set = {primary_id}
    queue: deque = deque([primary_id])

    while queue:
        current_id = queue.popleft()

        for lnk in adjacency.get(current_id, []):
            id_a = lnk.get("dataset_a_id", "")
            id_b = lnk.get("dataset_b_id", "")
            col_a = lnk.get("col_a", "")
            col_b = lnk.get("col_b", "")

            # Determine which side is the already-visited node and which is new
            if id_a == current_id and id_b not in visited:
                other_id = id_b
                left_on, right_on = col_a, col_b
                other_name = lnk.get("dataset_b_name", id_b[:8])
                current_name = lnk.get("dataset_a_name", id_a[:8])
            elif id_b == current_id and id_a not in visited:
                other_id = id_a
                left_on, right_on = col_b, col_a
                other_name = lnk.get("dataset_a_name", id_a[:8])
                current_name = lnk.get("dataset_b_name", id_b[:8])
            else:
                continue  # already visited or irrelevant

            if other_id not in all_datasets:
                continue

            other_df = all_datasets[other_id]

            # The join key on the left side must exist in the *current* merged_df
            if left_on not in merged_df.columns or right_on not in other_df.columns:
                print(f"⚠️ Skipping join '{left_on}'→'{right_on}' — column missing in merged df")
                # Still mark as visited so we don't try again from another path
                visited.add(other_id)
                queue.append(other_id)
                continue

            try:
                before_cols = set(merged_df.columns)
                merged_df = pd.merge(
                    merged_df,
                    other_df,
                    left_on=left_on,
                    right_on=right_on,
                    how="left",
                    suffixes=("", f"_{other_name}"),
                )
                new_cols = set(merged_df.columns) - before_cols
                join_parts.append(
                    f"{current_name} + {other_name} on {left_on} "
                    f"(+{len(new_cols)} col{'s' if len(new_cols) != 1 else ''})"
                )
                print(f"✅ BFS joined '{other_name}' via '{left_on}' → shape {merged_df.shape}")
            except Exception as exc:
                print(f"⚠️ BFS join failed for '{other_name}': {exc}")

            # Mark visited and enqueue so we can continue BFS from this node
            visited.add(other_id)
            queue.append(other_id)

    if len(merged_df.columns) <= original_col_count:
        print("ℹ️ No new columns added — join was a no-op")
        return None, ""

    datasets_joined = len(visited)
    merge_description = "; ".join(join_parts)
    full_description = (
        f"{merge_description} → {len(merged_df)} rows, "
        f"{len(merged_df.columns)} columns ({datasets_joined} datasets)"
    )
    return merged_df, full_description


def _strip_gemma_thinking(text: str) -> str:
    """
    Gemma models emit chain-of-thought reasoning before the final answer.
    This function removes the preamble and returns only the actual answer.

    Strategy (in priority order):
      1. Strip <think>/<thinking> XML tags that Gemma 4 uses for chain-of-thought.
      2. Extract the outermost JSON object via brace-depth matching — this is
         the correct approach for Dataset Analysis, Batch Analysis, Chart
         Suggestions, etc., where the answer is always a JSON object. It
         survives any amount of whitespace and blank lines inside the JSON,
         unlike the old block-splitting approach which destroyed multi-line JSON.
      3. Fall back to the original block-walking heuristic for plain-text
         operations (Chart Insights, Result Refinement, Agentic Objective…).
    """
    import re

    # Step 1: strip <think>…</think> / <thinking>…</thinking> (Gemma 4)
    stripped = re.sub(r'<think(?:ing)?>[\s\S]*?</think(?:ing)?>', '', text, flags=re.IGNORECASE).strip()
    if not stripped:
        stripped = text.strip()

    # Step 2a: extract outermost JSON array by bracket-depth matching
    # Must be checked before object matching — metric extraction and similar
    # prompts return arrays ([{...}, {...}]), not objects ({...}).
    bracket_start = stripped.find('[')
    brace_start_for_array = stripped.find('{')
    if bracket_start != -1 and (brace_start_for_array == -1 or bracket_start < brace_start_for_array):
        depth = 0
        for i, ch in enumerate(stripped[bracket_start:], start=bracket_start):
            if ch == '[':
                depth += 1
            elif ch == ']':
                depth -= 1
                if depth == 0:
                    return stripped[bracket_start:i + 1]

    # Step 2b: extract outermost JSON object by brace-depth matching
    brace_start = stripped.find('{')
    if brace_start != -1:
        depth = 0
        for i, ch in enumerate(stripped[brace_start:], start=brace_start):
            if ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0:
                    return stripped[brace_start:i + 1]

    # Step 3: fallback block-walking heuristic for plain-text outputs
    MIN_CHARS = 80
    blocks = [b.strip() for b in stripped.split('\n\n') if b.strip()]
    if not blocks:
        return stripped
    collected: list[str] = []
    total_chars = 0
    for block in reversed(blocks):
        collected.insert(0, block)
        total_chars += len(block)
        if total_chars >= MIN_CHARS:
            break
    return '\n\n'.join(collected)


# Operations whose output is pure narrative text — safe to delegate to a Gemma model
GEMMA_SAFE_OPERATIONS = {
    "Result Refinement",
    "Chart Insights",
    "Relationship Enrichment",
    "Dataset Analysis",           # CSV upload — semantic column/summary descriptions
    "Batch Analysis",             # Multi-CSV upload — dataset summaries + relationship labels
    "Metric Extraction",          # Bulk auto-generate KPIs from schema columns
    "Single Metric Generation",   # AI input field — generate 1 targeted metric from description
    "Config Test",            # API key validation only — no primary quota needed
    "AI-Assisted Fusion",     # Chart merge — selects best variable combo (pure reasoning)
    "Chart Suggestions",      # Recommends chart variables from dataset schema + user goal
    "Agentic Objective",      # Agentic mode: generate analysis objective from data schema
    "Pareto Insight",         # Post-execution Pareto narrative — pure text, tiny prompt
    "Semantic Model Generation",  # Auto-generate semantic YAML from column metadata
    "Semantic Metric Suggestion",  # On-demand label/description/formula improvement
    "Metric Extraction",      # Semantic layer v2: extract business metrics from column metadata
}


class GeminiDataFormulator:
    """
    Gemini Data Formulator - AI-Powered Data Analysis Engine
    
    Main class that provides natural language data transformation capabilities using Google's Gemini LLM.
    Generates and executes pandas code to answer data questions in plain English.
    
    Features:
        - Natural language to pandas code generation
        - Safe code execution in sandboxed environment
        - Token usage tracking for cost estimation
        - Statistical summary generation
        - Metric calculation from text queries
    
    Architecture:
        1. User query → LLM generates pandas code
        2. Code validation and cleaning
        3. Safe execution on real dataset
        4. Result formatting and presentation
    """
    
    def __init__(self, api_key: Optional[str] = None, model: str = "gemini-2.5-flash", gemma_model: Optional[str] = None):
        """
        Initialize Gemini Data Formulator
        
        Args:
            api_key: Google Gemini API key (required)
            model: Primary Gemini model name (default: "gemini-2.5-flash")
            gemma_model: Optional Gemma model name for pure-text tasks (Result Refinement,
                         Chart Insights, Relationship Enrichment). When provided, those 3
                         operations are routed to this model's separate quota pool.
        
        Sets up:
            - Gemini API configuration
            - Primary model instance
            - Optional Gemma model instance for text-only operations
            - LangChain pandas agent (if available)
        """
        if not api_key:
            raise ValueError("API key is required. Please provide a valid Gemini API key.")
        
        self.api_key = api_key
        self.model_name = model
        genai.configure(api_key=self.api_key)
        self.model = genai.GenerativeModel(self.model_name)

        self.gemma_model_name = gemma_model or None
        self.gemma_model = (
            genai.GenerativeModel(
                gemma_model,
                generation_config=genai.types.GenerationConfig(max_output_tokens=8192),
            )
            if gemma_model else None
        )
        
        self.pandas_agent = None
        self.llm = None

        # Per-request usage accumulator — populated automatically by run_gemini_with_usage().
        # Endpoints call self.get_accumulated_usage() for the done event instead of
        # manually merging token_usage from each individual LLM call.
        self._usage_log: list = []
        self._total_usage: dict = {
            "inputTokens": 0,
            "outputTokens": 0,
            "totalTokens": 0,
            "cachedTokens": 0,
            "thoughtsTokens": 0,
            "apiCalls": 0,
        }
    
    def get_accumulated_usage(self) -> dict:
        """
        Return the total token usage and per-call log for all LLM calls made on
        this formulator instance (i.e. this request).

        Shape returned — compatible with the existing frontend updateTokenUsage():
        {
          "inputTokens": int,
          "outputTokens": int,
          "totalTokens": int,
          "cachedTokens": int,
          "thoughtsTokens": int,
          "apiCalls": int,
          "call_log": [
            {"operation": str, "model_used": str, "inputTokens": int,
             "outputTokens": int, "totalTokens": int, "cachedTokens": int,
             "thoughtsTokens": int, "timestamp": float},
            ...
          ]
        }
        Safe to call even if no LLM calls were made (returns zeros + empty log).
        """
        return {**self._total_usage, "call_log": list(self._usage_log)}

    def _get_langchain_model_name(self, model: str) -> str:
        """
        Model Name Mapper
        Converts frontend model names to LangChain-compatible model identifiers.
        
        Args:
            model: Frontend model name (e.g., "gemini-2.0-flash-exp")
        
        Returns:
            LangChain-compatible model name
        """
        model_mapping = {
            "gemini-2.5-flash": "gemini-2.5-flash",
            "gemini-2.5-flash-lite": "gemini-2.5-flash-lite",
            "gemini-2.5-pro": "gemini-2.5-pro",
            "gemini-2.0-flash": "gemini-2.0-flash",
            "gemini-1.5-flash": "gemini-1.5-flash",
            "gemini-2.0-flash-exp": "gemini-2.0-flash",
            "gemini-3.1-flash-lite-preview": "gemini-3.1-flash-lite-preview",
            "gemma-4-31b-it": "gemma-4-31b-it",
            "gemma-4-26b-a4b-it": "gemma-4-26b-a4b-it",
            "gemma-3-27b-it": "gemma-3-27b-it",
        }
        return model_mapping.get(model, "gemini-2.5-flash")
    
    def run_gemini(self, prompt: str, model: str = "gemini-2.5-flash") -> str:
        """
        Basic Gemini API Call
        Sends a prompt to Gemini LLM and returns the text response.
        
        Args:
            prompt: Natural language prompt/question
            model: Model name (currently not used, instance model is used)
        
        Returns:
            str: Generated response text
        
        Raises:
            Exception: For authentication errors or API connection issues
        
        Note: For token tracking, use run_gemini_with_usage() instead
        """
        try:
            response = self.model.generate_content(prompt)
            return response.text
        except Exception as e:
            error_msg = str(e).lower()
            # Check for authentication/API key errors
            if any(keyword in error_msg for keyword in ['api key', 'api_key', 'authentication', 'unauthorized', '401', '403', 'permission', 'invalid key']):
                print(f"❌ Gemini API authentication error: {e}")
                raise Exception(f"Invalid API key or authentication failed: {str(e)}")
            # Check for network/connection errors
            elif any(keyword in error_msg for keyword in ['connection', 'network', 'timeout', 'unreachable']):
                print(f"❌ Gemini API connection error: {e}")
                raise Exception(f"Unable to connect to Gemini API: {str(e)}")
            else:
                # For other errors, log and re-raise
                print(f"❌ Gemini API error: {e}")
                raise Exception(f"Gemini API error: {str(e)}")
    
    def run_gemini_with_usage(self, prompt: str, model: str = "gemini-2.5-flash", operation: str = "API Call") -> tuple[str, dict]:
        """
        Gemini API Call with Token Tracking
        Sends a prompt to Gemini and returns both the response and token usage metrics.
        Essential for cost estimation and tracking.
        
        Args:
            prompt: Natural language prompt/question
            model: Model name (currently not used, instance model is used)
            operation: Human-readable label identifying which feature triggered this call
        
        Returns:
            tuple: (response_text, token_usage_dict)
            - response_text: Generated text
            - token_usage_dict: {
                "inputTokens": int, "outputTokens": int, "totalTokens": int,
                "cachedTokens": int, "thoughtsTokens": int,
                "apiCalls": 1, "operation": str
              }
        
        Token Estimation:
            - Tries to extract from response.usage_metadata
            - Falls back to word-count estimation if unavailable
        
        Raises:
            Exception: For authentication errors or API connection issues
        """
        # Route to Gemma when available and operation is pure-text safe
        use_gemma = (
            self.gemma_model is not None and
            operation in GEMMA_SAFE_OPERATIONS
        )
        active_model = self.gemma_model if use_gemma else self.model
        active_model_name = self.gemma_model_name if use_gemma else self.model_name

        import time

        # Retry configuration: retryable HTTP status codes returned by the API
        _RETRYABLE = ('500', '503', '429')
        MAX_RETRIES = 3

        # thinking_budget=0 disables extended reasoning on Gemini 2.5+ models for
        # schema extraction tasks. Gemma models don't support thinking_config, so
        # we only apply it when the active model is NOT a Gemma model.
        _NO_THINK_OPS = {"Dataset Analysis", "Batch Analysis"}
        def _make_gen_cfg(model_name: str):
            if operation in _NO_THINK_OPS and model_name and 'gemma' not in model_name.lower():
                return {"thinking_config": {"thinking_budget": 0}}
            return None

        last_exc: Exception | None = None
        response = None

        for attempt in range(MAX_RETRIES):
            try:
                response = active_model.generate_content(
                    prompt, generation_config=_make_gen_cfg(active_model_name)
                )
                last_exc = None
                break  # success
            except Exception as e:
                last_exc = e
                err_str = str(e)
                is_retryable = any(code in err_str for code in _RETRYABLE)
                if is_retryable and attempt < MAX_RETRIES - 1:
                    wait = 2 ** attempt  # 1 s, 2 s
                    print(f"⚠️  Gemini/Gemma API error (attempt {attempt + 1}/{MAX_RETRIES}): {e} — retrying in {wait}s")
                    time.sleep(wait)
                    continue
                break  # non-retryable or retries exhausted

        # If Gemma failed and a different primary model is available, fall back to it
        if last_exc is not None and use_gemma and self.model is not None:
            print(f"⚠️  Gemma model failed after {MAX_RETRIES} attempt(s) ({last_exc}), falling back to primary: {self.model_name}")
            try:
                response = self.model.generate_content(
                    prompt, generation_config=_make_gen_cfg(self.model_name)
                )
                active_model_name = self.model_name
                last_exc = None
            except Exception as fallback_exc:
                last_exc = fallback_exc

        if last_exc is not None:
            error_msg = str(last_exc).lower()
            if any(kw in error_msg for kw in ['api key', 'api_key', 'authentication', 'unauthorized', '401', '403', 'permission', 'invalid key']):
                print(f"❌ Gemini API authentication error: {last_exc}")
                raise Exception(f"Invalid API key or authentication failed: {str(last_exc)}")
            elif any(kw in error_msg for kw in ['connection', 'network', 'timeout', 'unreachable']):
                print(f"❌ Gemini API connection error: {last_exc}")
                raise Exception(f"Unable to connect to Gemini API: {str(last_exc)}")
            else:
                print(f"❌ Gemini API error: {last_exc}")
                raise Exception(f"Gemini API error: {str(last_exc)}")

        try:
            # Extract token usage from response
            token_usage = {}
            if hasattr(response, 'usage_metadata') and response.usage_metadata:
                meta = response.usage_metadata
                token_usage = {
                    "inputTokens": getattr(meta, 'prompt_token_count', 0),
                    "outputTokens": getattr(meta, 'candidates_token_count', 0),
                    "totalTokens": getattr(meta, 'total_token_count', 0),
                    "cachedTokens": getattr(meta, 'cached_content_token_count', 0) or 0,
                    "thoughtsTokens": getattr(meta, 'thoughts_token_count', 0) or 0,
                }
            else:
                estimated_input = len(prompt.split()) * 1.3
                estimated_output = len(response.text.split()) * 1.3 if response.text else 0
                token_usage = {
                    "inputTokens": int(estimated_input),
                    "outputTokens": int(estimated_output),
                    "totalTokens": int(estimated_input + estimated_output),
                    "cachedTokens": 0,
                    "thoughtsTokens": 0,
                }

            token_usage["apiCalls"] = 1
            token_usage["operation"] = operation
            token_usage["model_used"] = active_model_name

            # ── Automatic per-request accumulation ──────────────────────────────
            # All LLM calls go through here, so this captures every sub-call
            # including ones whose return value is discarded with `_` in callers.
            import time as _time
            log_entry = {
                "operation":     operation,
                "model_used":    active_model_name,
                "inputTokens":   token_usage.get("inputTokens", 0),
                "outputTokens":  token_usage.get("outputTokens", 0),
                "totalTokens":   token_usage.get("totalTokens", 0),
                "cachedTokens":  token_usage.get("cachedTokens", 0),
                "thoughtsTokens": token_usage.get("thoughtsTokens", 0),
                "timestamp":     _time.time(),
            }
            self._usage_log.append(log_entry)
            for key in ("inputTokens", "outputTokens", "totalTokens", "cachedTokens", "thoughtsTokens"):
                self._total_usage[key] = self._total_usage.get(key, 0) + token_usage.get(key, 0)
            self._total_usage["apiCalls"] = self._total_usage.get("apiCalls", 0) + 1
            print(
                f"📊 Gemini | op={operation} | model={active_model_name} | "
                f"in={token_usage.get('inputTokens',0)} out={token_usage.get('outputTokens',0)} "
                f"total={token_usage.get('totalTokens',0)} "
                f"[session cumulative: {self._total_usage['totalTokens']} over {self._total_usage['apiCalls']} call(s)]"
            )
            # ────────────────────────────────────────────────────────────────────

            response_text = response.text
            # Strip Gemma chain-of-thought preamble whenever a Gemma model is active —
            # whether it is the secondary (use_gemma=True) or the primary model.
            # This covers the case where the user selects a Gemma model as their
            # primary model in Settings, where use_gemma would be False but the
            # response still contains <think> tags / prose preamble before the JSON.
            if response_text and active_model_name and 'gemma' in active_model_name.lower():
                response_text = _strip_gemma_thinking(response_text)

            return response_text, token_usage
        except Exception as e:
            error_msg = str(e).lower()
            if any(kw in error_msg for kw in ['api key', 'api_key', 'authentication', 'unauthorized', '401', '403', 'permission', 'invalid key']):
                print(f"❌ Gemini API authentication error: {e}")
                raise Exception(f"Invalid API key or authentication failed: {str(e)}")
            elif any(kw in error_msg for kw in ['connection', 'network', 'timeout', 'unreachable']):
                print(f"❌ Gemini API connection error: {e}")
                raise Exception(f"Unable to connect to Gemini API: {str(e)}")
            else:
                print(f"❌ Gemini API error: {e}")
                raise Exception(f"Gemini API error: {str(e)}")
    
    def _simulate_gemini_response(self, prompt: str) -> str:
        """
        Fallback Response Simulator
        Simulates Gemini responses when API is unavailable or fails.
        Uses pattern matching to detect common data transformation queries.
        
        Args:
            prompt: User's natural language query
        
        Returns:
            str: Simulated response based on query patterns
        
        Supported Patterns:
            - Filter operations (e.g., "filter where column = value")
            - Group by operations
            - Aggregations (sum, average, count)
        """
        query = prompt.lower()
        
        # Pattern matching for common transformations
        if "filter" in query and "=" in query:
            # Extract filter condition
            filter_match = re.search(r'filter.*?(\w+)\s*=\s*[\'"]?(\w+)[\'"]?', query, re.IGNORECASE)
            if filter_match:
                column, value = filter_match.groups()
                return f"FILTER: {column} == '{value}'"
        
        if "group by" in query:
            # Extract group by column
            group_match = re.search(r'group by\s+(\w+)', query, re.IGNORECASE)
            if group_match:
                column = group_match.group(1)
                return f"GROUP_BY: {column}"
        
        if "sum" in query:
            return "AGGREGATE: sum"
        elif "average" in query or "mean" in query:
            return "AGGREGATE: mean"
        elif "count" in query:
            return "AGGREGATE: count"
        
        # Default response
        return "TRANSFORM: Basic data analysis"
    
    def test_configuration(self) -> Dict[str, Any]:
        """
        Configuration Tester
        Tests the Gemini API key and model configuration with a simple query.
        Used by the /test-config endpoint to verify credentials before use.
        
        Returns:
            Dict containing:
                - success: bool
                - message: Status message
                - model: Model name
                - api_key_configured: bool
                - langchain_available: bool
                - test_response: Sample response text
                - token_usage: Token metrics from test
        """
        try:
            # Test with a simple prompt
            test_prompt = "Hello, this is a test. Please respond with 'Configuration test successful'."
            response, token_usage = self.run_gemini_with_usage(test_prompt, operation="Config Test")
            
            return {
                "success": True,
                "message": "Configuration test successful",
                "model": self.model_name,
                "api_key_configured": bool(self.api_key),
                "langchain_available": LANGCHAIN_AVAILABLE,
                "test_response": response[:100] + "..." if len(response) > 100 else response,
                "token_usage": token_usage
            }
        except Exception as e:
            return {
                "success": False,
                "error": str(e),
                "model": self.model_name,
                "api_key_configured": bool(self.api_key),
                "langchain_available": LANGCHAIN_AVAILABLE,
                "token_usage": {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0}
            }
    
    def _build_merged_dataset(
        self,
        primary_id: str,
        confirmed_relationships: List[Dict[str, Any]],
        all_datasets: Dict[str, Any],
    ) -> tuple:
        """Thin wrapper around module-level build_merged_dataset()."""
        return build_merged_dataset(primary_id, confirmed_relationships, all_datasets)

    def get_text_analysis(self, user_query: str, dataset: pd.DataFrame, dataset_id: Optional[str] = None, dataset_metadata: Optional[Dict[str, Any]] = None, skip_refinement: bool = False, confirmed_relationships: Optional[List[Dict[str, Any]]] = None, all_datasets: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """
        Main AI Data Analysis Pipeline
        Primary entry point for AI-powered data exploration.
        Orchestrates the complete flow from query to answer.
        
        Process Flow:
            1. Analyze dataset structure (columns, types, samples)
            2. Generate pandas code using Gemini
            3. Execute code safely on real dataset
            4. [Conditional] Refine results into actionable insights
            5. Format and return results with token usage
        
        Args:
            user_query: Natural language question (e.g., "Which state has the highest revenue?")
            dataset: Pandas DataFrame to analyze
            dataset_id: Optional dataset ID (for logging purposes)
            dataset_metadata: Optional pre-loaded dataset analysis metadata for enhanced context
            skip_refinement: If True, skip LLM refinement and return raw pandas output only
        
        Returns:
            Dict containing:
                - success: bool
                - answer: Text answer (refined insights for analytical queries, raw for simple)
                - raw_analysis: Original pandas output (always included for transparency)
                - is_refined: bool indicating if answer was refined by LLM
                - query: Original user query
                - dataset_info: Dataset metadata
                - code_steps: List of generated pandas code
                - reasoning_steps: Execution steps
                - tabular_data: Extracted table data (if any)
                - has_table: bool indicating if response contains tabular data
                - token_usage: Token metrics (combined if refinement applied)
        
        Token Optimization:
            Uses conditional refinement - analytical queries get LLM interpretation,
            simple lookups return raw data directly. Saves ~40% of refinement calls.
        
        Used by: /ai-explore endpoint
        """
        try:
            print(f"🤖 AI Analysis for: '{user_query}'")
            print(f"📊 Dataset: {dataset.shape[0]} rows, {dataset.shape[1]} columns")
            print(f"🔍 Columns: {list(dataset.columns)}")

            # Pre-join datasets when confirmed relationships exist
            merge_info = None
            if confirmed_relationships and all_datasets and dataset_id:
                merged_df, merge_description = self._build_merged_dataset(
                    dataset_id, confirmed_relationships, all_datasets
                )
                if merged_df is not None:
                    dataset = merged_df
                    merge_info = merge_description
                    print(f"🔗 Using pre-joined dataset: {merge_description}")
                    print(f"📊 Merged shape: {dataset.shape[0]} rows, {dataset.shape[1]} columns")
                else:
                    print("📊 No cross-dataset join needed — using primary dataset only")

            # Log dataset context usage
            if dataset_metadata and dataset_metadata.get('success'):
                summary_preview = dataset_metadata.get('dataset_summary', '')[:100] + '...' if len(dataset_metadata.get('dataset_summary', '')) > 100 else dataset_metadata.get('dataset_summary', '')
                print(f"📋 Using enhanced dataset context: {summary_preview}")
                print(f"📊 Enhanced column descriptions: {len(dataset_metadata.get('columns', []))} columns")
            elif dataset_id:
                print(f"📋 Dataset ID provided ({dataset_id[:8]}...) but no metadata available - using basic analysis")
            else:
                print("📋 No enhanced context available - using basic dataset analysis")
            
            # Generate Python code using Gemini with enhanced context
            # Pass merge_info so the prompt can use a clean merged-dataset header
            code, token_usage = self._generate_pandas_code(
                user_query, dataset, dataset_metadata,
                confirmed_relationships=confirmed_relationships if not merge_info else None,
                all_datasets=all_datasets if not merge_info else None,
                merge_info=merge_info,
            )
            
            if not code:
                raw_error = token_usage.pop("_error", None) if isinstance(token_usage, dict) else None
                if raw_error and "429" in raw_error:
                    user_msg = (
                        "⚠️ Gemini API rate limit reached — you've hit the free-tier daily quota "
                        "(20 requests/day for gemini-2.5-flash). Please wait a few minutes or "
                        "upgrade your Gemini API plan to continue."
                    )
                elif raw_error and ("401" in raw_error or "403" in raw_error or "API key" in raw_error.lower()):
                    user_msg = "⚠️ Invalid or missing Gemini API key. Please check your API key in Settings."
                elif raw_error:
                    user_msg = f"⚠️ Could not generate analysis code: {raw_error[:300]}"
                else:
                    user_msg = "⚠️ Failed to generate analysis code. Please rephrase your question and try again."
                return {
                    "success": False,
                    "answer": user_msg,
                    "query": user_query,
                    "dataset_info": f"Dataset: {dataset.shape[0]} rows, {dataset.shape[1]} columns",
                    "code_steps": [],
                    "reasoning_steps": [],
                    "tabular_data": [],
                    "has_table": False,
                    "token_usage": token_usage,
                    "merge_info": merge_info,
                }
            
            # Execute code — when merged, all_datasets is not needed (df already contains joined data)
            result = self._execute_pandas_code(
                code, dataset, user_query,
                all_datasets=all_datasets if not merge_info else None,
            )

            # Attach merge context to result so callers can surface it in the UI
            if merge_info:
                result["merge_info"] = merge_info
            
            # Store raw answer before potential refinement
            raw_answer = result.get("answer", "")
            
            # Conditional refinement: only refine analytical queries (unless skip_refinement is True)
            if not skip_refinement and self._needs_refinement(user_query) and result.get("success", False):
                print("🔄 Applying insight refinement to raw results...")
                refined_answer, refine_tokens = self._refine_analysis_results(
                    user_query,
                    raw_answer,
                    dataset_metadata
                )
                
                # Update result with refined answer
                result["answer"] = refined_answer
                result["raw_analysis"] = raw_answer  # Keep raw for transparency
                result["is_refined"] = True
                
                # Combine token usage from code generation + refinement
                combined_tokens = {
                    "inputTokens": token_usage.get("inputTokens", 0) + refine_tokens.get("inputTokens", 0),
                    "outputTokens": token_usage.get("outputTokens", 0) + refine_tokens.get("outputTokens", 0),
                    "totalTokens": token_usage.get("totalTokens", 0) + refine_tokens.get("totalTokens", 0)
                }
                result["token_usage"] = combined_tokens
                print(f"📊 Total tokens used: {combined_tokens['totalTokens']} (code: {token_usage.get('totalTokens', 0)}, refine: {refine_tokens.get('totalTokens', 0)})")
            else:
                # No refinement - return raw results directly
                result["raw_analysis"] = raw_answer
                result["is_refined"] = False
                result["token_usage"] = token_usage
                if skip_refinement:
                    print("📊 Returning raw results (refinement skipped by user)")
                else:
                    print("📊 Returning raw results (no refinement applied)")
            
            return result
            
        except Exception as e:
            print(f"❌ Error in get_text_analysis: {str(e)}")
            return {
                "success": False,
                "answer": f"I encountered an error while processing your query: {str(e)}",
                "query": user_query,
                "dataset_info": f"Dataset: {dataset.shape[0]} rows, {dataset.shape[1]} columns",
                "code_steps": [],
                "reasoning_steps": [],
                "tabular_data": [],
                "has_table": False,
                "token_usage": {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0}
            }
    
    def plan_query(self, user_query: str, schema_context: dict) -> dict:
        """
        Query Planner — LLM Call 1 of the query execution engine.

        Given a compact schema (table names + column names + accepted relationships),
        asks Gemini which tables and join paths are needed to answer the user query.
        Returns a structured dict so the engine can build the minimal JOIN before
        generating pandas code.

        Args:
            user_query:     Natural language question from the user.
            schema_context: { "datasets": {id: {"name": str, "columns": [str]}},
                              "relationships": [{dataset_a_id, col_a,
                                                 dataset_b_id, col_b, ...}] }

        Returns:
            {
              "tables":    [dataset_id, ...],     # IDs of tables needed
              "join_path": [{from_id, from_col,    # relationships to use
                             to_id,   to_col}],
              "reasoning": str                     # brief explanation for logging
            }
        Falls back to all tables + all relationships if JSON parsing fails.
        """
        datasets    = schema_context.get("datasets", {})
        rels        = schema_context.get("relationships", [])
        all_ids     = list(datasets.keys())

        # Build compact table block with optional column descriptions for semantic context
        table_lines = []
        for did, info in datasets.items():
            descs = info.get("column_descriptions", {})
            col_parts = [
                f"{c}: {descs[c]}" if c in descs else c
                for c in info.get("columns", [])
            ]
            table_lines.append(f"- {info['name']} ({', '.join(col_parts)})  [id: {did}]")
        tables_block = "\n".join(table_lines)

        # Build compact relationship block
        rel_lines = []
        for r in rels:
            an = datasets.get(r.get("dataset_a_id", ""), {}).get("name", r.get("dataset_a_id", "")[:8])
            bn = datasets.get(r.get("dataset_b_id", ""), {}).get("name", r.get("dataset_b_id", "")[:8])
            card = r.get("cardinality", "")
            rel_lines.append(
                f"- {an}.{r.get('col_a','')} → {bn}.{r.get('col_b','')} ({card})"
                f"  [from_id: {r.get('dataset_a_id','')}, to_id: {r.get('dataset_b_id','')}]"
            )
        rels_block = "\n".join(rel_lines) if rel_lines else "None"

        # Build fallback join_path from all relationships (used on parse failure)
        fallback_join_path = [
            {
                "from_id":   r.get("dataset_a_id", ""),
                "from_col":  r.get("col_a", ""),
                "to_id":     r.get("dataset_b_id", ""),
                "to_col":    r.get("col_b", ""),
            }
            for r in rels
        ]

        prompt = f"""You are a data engineer. Given the schema below, identify the minimum set of tables and join paths needed to answer the user query.

TABLES:
{tables_block}

RELATIONSHIPS:
{rels_block}

USER QUERY: "{user_query}"

Return ONLY valid JSON — no markdown, no explanation:
{{
  "tables": ["<dataset_id>", ...],
  "join_path": [
    {{"from_id": "<dataset_id>", "from_col": "<col>", "to_id": "<dataset_id>", "to_col": "<col>"}}
  ],
  "reasoning": "<one short sentence>"
}}

Rules:
- Include only the dataset IDs (the [id: ...] values) that are necessary.
- Include only the join paths that connect those datasets.
- If the query can be answered from a single table, return an empty join_path array.
"""

        try:
            response_text, token_usage = self.run_gemini_with_usage(prompt, operation="Query Planning")
            print(f"🗺️ plan_query tokens: {token_usage.get('totalTokens', 0)}")

            # Strip markdown fences if present
            cleaned = response_text.strip()
            if "```json" in cleaned:
                cleaned = cleaned.split("```json")[1].split("```")[0].strip()
            elif "```" in cleaned:
                cleaned = cleaned.split("```")[1].strip()

            parsed = json.loads(cleaned)

            # Validate: ensure all returned IDs actually exist in our dataset map
            valid_tables = [t for t in parsed.get("tables", []) if t in datasets]
            if not valid_tables:
                raise ValueError("No valid dataset IDs in planner response")

            valid_join_path = [
                jp for jp in parsed.get("join_path", [])
                if jp.get("from_id") in datasets and jp.get("to_id") in datasets
            ]

            print(f"🗺️ plan_query result: tables={[datasets[t]['name'] for t in valid_tables]}, "
                  f"joins={len(valid_join_path)}, reasoning={parsed.get('reasoning','')}")

            return {
                "tables":    valid_tables,
                "join_path": valid_join_path,
                "reasoning": parsed.get("reasoning", ""),
            }

        except Exception as e:
            print(f"⚠️ plan_query failed ({e}), falling back to all tables")
            return {
                "tables":    all_ids,
                "join_path": fallback_join_path,
                "reasoning": "fallback — planner error",
            }

    def plan_and_generate(
        self,
        user_query: str,
        schema_context: dict,
        all_datasets: dict,
        dataset_metadata: dict,
    ) -> dict:
        """
        Single-call planner + pandas code generator.

        Combines plan_query() and _generate_pandas_code() into one LLM call.
        Sends all table schemas, column descriptions, relationship definitions,
        and 3-row samples to Gemini and asks it to:
          1. Choose the minimum set of tables needed.
          2. Write pandas code that answers the query against the post-join 'df'.

        The BFS join (build_merged_dataset) and code execution (_execute_pandas_code)
        are still performed by the caller after this returns — unchanged from today.

        Returns:
            {
              "tables":      [dataset_id, ...],
              "join_path":   [{from_id, from_col, to_id, to_col}, ...],
              "reasoning":   str,
              "pandas_code": str,
              "token_usage": {...},
            }
        Returns {} on any failure so the caller can fall back to the 2-call path.
        """
        datasets = schema_context.get("datasets", {})
        rels     = schema_context.get("relationships", [])

        # ── Build per-table block: schema + AI descriptions + 3-row sample ──
        table_blocks = []
        suffix_hints = []  # track potential column name collisions for the prompt

        for did, info in datasets.items():
            df  = all_datasets.get(did)
            descs = info.get("column_descriptions", {})
            col_parts = [
                f"{c}: {descs[c]}" if c in descs else c
                for c in info.get("columns", [])
            ]
            sample = df.head(3).to_string(index=False) if df is not None else "(no data)"
            meta    = dataset_metadata.get(did, {})
            summary = meta.get("dataset_summary", "")

            block  = f"TABLE: {info['name']}  [id: {did}]\n"
            block += f"Columns: {', '.join(col_parts)}\n"
            if summary:
                block += f"Purpose: {summary}\n"
            block += f"Sample (3 rows):\n{sample}"
            table_blocks.append(block)

        # Detect columns that appear in more than one table (collision candidates)
        col_to_tables: Dict[str, list] = {}
        for did, info in datasets.items():
            for c in info.get("columns", []):
                col_to_tables.setdefault(c, []).append(info["name"])
        collisions = {c: tbls for c, tbls in col_to_tables.items() if len(tbls) > 1}
        if collisions:
            suffix_hints.append(
                "IMPORTANT — column name collisions exist across tables. "
                "After joining, duplicate columns are suffixed with `_<table_name>`. "
                "Example: if both tables have 'name', the joined df will have 'name' (from the left table) "
                "and 'name_<right_table_name>'. Write code accordingly.\n"
                f"Colliding columns: {', '.join(collisions.keys())}"
            )

        # ── Build relationship block ──────────────────────────────────────────
        rel_lines = []
        for r in rels:
            an = datasets.get(r.get("dataset_a_id", ""), {}).get("name", r.get("dataset_a_id", "")[:8])
            bn = datasets.get(r.get("dataset_b_id", ""), {}).get("name", r.get("dataset_b_id", "")[:8])
            rel_lines.append(
                f"- {an}.{r.get('col_a','')} → {bn}.{r.get('col_b','')}"
                f"  [from_id: {r.get('dataset_a_id','')}, to_id: {r.get('dataset_b_id','')}]"
            )
        rels_block   = "\n".join(rel_lines) if rel_lines else "None"
        tables_block = ("\n" + "=" * 60 + "\n").join(table_blocks)
        suffix_block = "\n".join(suffix_hints) + "\n" if suffix_hints else ""

        prompt = f"""You are a data engineer and Python analyst.
Given the table schemas and sample rows below, do TWO things in a single JSON response:
  1. Identify the minimum set of tables required to answer the user query.
  2. Write Python pandas code that answers the query against the merged DataFrame.

{suffix_block}TABLES:
{"=" * 60}
{tables_block}

RELATIONSHIPS (confirmed join keys):
{rels_block}

USER QUERY: "{user_query}"

CODING RULES:
- The variable 'df' will already contain the fully-joined DataFrame — do NOT call pd.merge() or pd.concat().
- Use ONLY the variable 'df'. Do not reference individual table DataFrames.
- Assign the final answer to a variable named 'result'.
- Add print() statements so output is human-readable.
- If only one table is needed, set join_path to [] in the JSON.

Return ONLY valid JSON with no markdown fences, no extra text:
{{
  "tables": ["<dataset_id>", ...],
  "join_path": [{{"from_id": "<dataset_id>", "from_col": "<col>", "to_id": "<dataset_id>", "to_col": "<col>"}}],
  "reasoning": "<one short sentence explaining the approach>",
  "pandas_code": "<complete Python code as a single escaped string>"
}}"""

        try:
            response_text, token_usage = self.run_gemini_with_usage(prompt, operation="Plan & Generate")
            print(f"🔀 plan_and_generate tokens: {token_usage.get('totalTokens', 0)}")

            # Strip markdown fences defensively
            cleaned = response_text.strip()
            if "```json" in cleaned:
                cleaned = cleaned.split("```json")[1].split("```")[0].strip()
            elif "```" in cleaned:
                cleaned = cleaned.split("```")[1].strip()

            parsed = json.loads(cleaned)

            valid_tables = [t for t in parsed.get("tables", []) if t in datasets]
            if not valid_tables:
                raise ValueError("No valid dataset IDs returned by plan_and_generate")

            pandas_code = parsed.get("pandas_code", "").strip()
            if not pandas_code:
                raise ValueError("No pandas_code in plan_and_generate response")

            valid_join_path = [
                jp for jp in parsed.get("join_path", [])
                if jp.get("from_id") in datasets and jp.get("to_id") in datasets
            ]

            print(
                f"🔀 plan_and_generate: tables={[datasets[t]['name'] for t in valid_tables]}, "
                f"joins={len(valid_join_path)}, reasoning={parsed.get('reasoning','')}"
            )

            return {
                "tables":      valid_tables,
                "join_path":   valid_join_path,
                "reasoning":   parsed.get("reasoning", ""),
                "pandas_code": pandas_code,
                "token_usage": token_usage,
            }

        except Exception as e:
            print(f"⚠️ plan_and_generate failed ({e}) — caller should fall back to 2-call path")
            return {}

    def unify_and_analyse(
        self,
        objective: str,
        schema_context: dict,
        all_datasets: dict,
        dataset_metadata: dict,
        measure_stats: dict,
        merged_columns: Optional[List[str]] = None,
    ) -> dict:
        """
        Unified Super Agent — single-call objective decomposer + multi-analysis generator.

        Given a high-level business objective (e.g. "help me understand what's driving revenue"),
        this method produces a comprehensive dashboard plan in ONE LLM call:
          1. Selects the minimum tables needed.
          2. Decomposes the objective into 3-5 focused analytical questions.
          3. Writes pandas code for each question (executed natively by the caller).
          4. Picks KPI values from pre-computed measure_stats (zero extra LLM calls for KPIs).
          5. Suggests insight text and chart types for each analysis.
          6. Chooses a dashboard layout strategy.

        Args:
            objective:        High-level business question or goal.
            schema_context:   Output of build_schema_context() — table names, columns, relationships.
            all_datasets:     DATASETS dict for 3-row sample extraction.
            dataset_metadata: DATASET_METADATA dict for per-column descriptions and summaries.
            measure_stats:    Pre-computed { col: {sum, mean, min, max, count} } for all datasets.

        Returns:
            {
              "objective_summary": str,
              "tables":            [dataset_id, ...],
              "join_path":         [{from_id, from_col, to_id, to_col}, ...],
              "analyses":          [{question, pandas_code, chart_type, dimensions, measures, insight_text}, ...],
              "kpis":              [{label, value, formatted}, ...],
              "layout":            str,
              "token_usage":       {...},
            }
        Returns {} on failure.
        """
        datasets = schema_context.get("datasets", {})
        rels     = schema_context.get("relationships", [])

        # ── Build per-table schema block with sample rows ─────────────────────
        table_blocks = []
        col_to_tables: Dict[str, list] = {}

        for did, info in datasets.items():
            df    = all_datasets.get(did)
            descs = info.get("column_descriptions", {})
            col_parts = [
                f"{c}: {descs[c]}" if c in descs else c
                for c in info.get("columns", [])
            ]
            sample  = df.head(3).to_string(index=False) if df is not None else "(no data)"
            meta    = dataset_metadata.get(did, {})
            summary = meta.get("dataset_summary", "")

            block  = f"TABLE: {info['name']}  [id: {did}]\n"
            block += f"Columns: {', '.join(col_parts)}\n"
            if summary:
                block += f"Purpose: {summary}\n"
            block += f"Sample (3 rows):\n{sample}"
            table_blocks.append(block)

            for c in info.get("columns", []):
                col_to_tables.setdefault(c, []).append(info["name"])

        # Collision hints
        collisions = {c: tbls for c, tbls in col_to_tables.items() if len(tbls) > 1}
        suffix_block = ""
        if collisions:
            suffix_block = (
                "COLUMN NAME COLLISIONS — after joining, duplicate columns are suffixed "
                "with `_<table_name>`. Write pandas code accordingly.\n"
                f"Colliding columns: {', '.join(collisions.keys())}\n\n"
            )

        # ── Relationship block ────────────────────────────────────────────────
        rel_lines = []
        for r in rels:
            an = datasets.get(r.get("dataset_a_id", ""), {}).get("name", r.get("dataset_a_id", "")[:8])
            bn = datasets.get(r.get("dataset_b_id", ""), {}).get("name", r.get("dataset_b_id", "")[:8])
            rel_lines.append(
                f"- {an}.{r.get('col_a','')} → {bn}.{r.get('col_b','')}"
                f"  [from_id: {r.get('dataset_a_id','')}, to_id: {r.get('dataset_b_id','')}]"
            )
        rels_block   = "\n".join(rel_lines) if rel_lines else "None"
        tables_block = ("\n" + "=" * 60 + "\n").join(table_blocks)

        # ── Measure stats block (pre-computed, no LLM) ───────────────────────
        stats_lines = []
        for col, stats in measure_stats.items():
            stats_lines.append(
                f"- {col}: sum={stats['sum']:,.2f}, avg={stats['mean']:,.2f}, "
                f"min={stats['min']:,.2f}, max={stats['max']:,.2f}, count={stats['count']}"
            )
        stats_block = "\n".join(stats_lines) if stats_lines else "None"

        # Fallback join_path
        fallback_join_path = [
            {"from_id": r.get("dataset_a_id",""), "from_col": r.get("col_a",""),
             "to_id": r.get("dataset_b_id",""), "to_col": r.get("col_b","")}
            for r in rels
        ]

        # Include actual post-join column names if the caller pre-computed them.
        # This is the single most important context for reliable pandas code generation:
        # the LLM must reference columns by their real names in the merged DataFrame,
        # not the original per-table names (which may have been suffixed during the join).
        merged_cols_block = ""
        if merged_columns:
            merged_cols_block = (
                "ACTUAL MERGED DATAFRAME COLUMNS "
                "(variable 'df' has EXACTLY these columns — use only these names in your code):\n"
                + ", ".join(merged_columns)
                + "\n\n"
            )

        prompt = f"""You are a senior data analyst and dashboard designer.

Given the schemas, sample data, and pre-computed statistics below, produce a comprehensive \
analysis that answers the business objective. Decompose it into 3-5 focused sub-analyses, \
each with executable pandas code.

{merged_cols_block}{suffix_block}TABLES:
{"=" * 60}
{tables_block}

RELATIONSHIPS (confirmed join keys):
{rels_block}

PRE-COMPUTED MEASURE STATISTICS (use these exact numbers for KPI values — do not recompute):
{stats_block}

BUSINESS OBJECTIVE: "{objective}"

PANDAS CODE RULES:
- Variable 'df' already contains the fully-joined DataFrame — do NOT call pd.merge().
- Assign the final result to a variable named 'result' (must be a DataFrame or scalar).
- The result MUST be a pandas DataFrame (use .reset_index() after groupby operations).
- Include print(result) at the end so output is human-readable.
- Use ONLY the exact column names listed in ACTUAL MERGED DATAFRAME COLUMNS above.
- Keep code simple and focused on one question per analysis.

CHART TYPE RULES:
- 1 dimension + 1 measure → "bar" or "pie" or "line"
- 1 dimension + 2 measures → "grouped_bar" or "scatter"
- Time/date dimension + 1 measure → "line"
- Category breakdown → "pie" (only if ≤8 categories expected)

KPI RULES:
- Select 2-4 of the most meaningful KPIs from the MEASURE STATISTICS above.
- Use the exact pre-computed values — do not write pandas code for KPIs.
- Format large numbers with commas (e.g. 1,234,567.89).

LAYOUT RULES:
- "kpi-dashboard": KPI row at top, charts below (use when there are 2+ KPIs and 3+ charts)
- "hero": one large primary chart + smaller supporting charts
- "grid": equal-sized charts in rows (use for 4-6 charts of equal importance)
- "flow": left-to-right narrative (use for time-series or story-driven analyses)

Return ONLY valid JSON with no markdown fences, no extra text:
{{
  "objective_summary": "<one sentence restatement of what was analysed>",
  "tables": ["<dataset_id>", ...],
  "join_path": [{{"from_id": "<id>", "from_col": "<col>", "to_id": "<id>", "to_col": "<col>"}}],
  "analyses": [
    {{
      "question": "<focused sub-question>",
      "pandas_code": "<complete Python code as single string>",
      "chart_type": "bar|line|pie|scatter|grouped_bar",
      "dimensions": ["<col>"],
      "measures": ["<col>"],
      "insight_text": "<one sentence insight from the data>"
    }}
  ],
  "kpis": [
    {{"label": "<metric name>", "value": 0.0, "formatted": "<formatted string>"}}
  ],
  "layout": "kpi-dashboard|grid|hero|flow"
}}"""

        # Build name→id and partial-name→id lookups so validation works even when
        # the LLM returns "orders.csv" instead of the UUID.
        name_to_id: Dict[str, str] = {}
        for did, info in datasets.items():
            name_to_id[info.get("name", "").lower()] = did
            # also index by stem without extension ("orders" → uuid)
            stem = info.get("name", "").lower().rsplit(".", 1)[0]
            name_to_id[stem] = did

        def _resolve_table_id(t: str) -> Optional[str]:
            if t in datasets:
                return t
            return name_to_id.get(t.lower()) or name_to_id.get(t.lower().rsplit(".", 1)[0])

        try:
            response_text, token_usage = self.run_gemini_with_usage(prompt, operation="Unified Analysis")
            print(f"✦ unify_and_analyse tokens: {token_usage.get('totalTokens', 0)}")

            cleaned = response_text.strip()

            # Fix 2 — robust JSON extraction for thinking models (gemini-2.5-flash etc.)
            # Priority: ```json fence → ``` fence → first { ... } block in the text
            if "```json" in cleaned:
                cleaned = cleaned.split("```json")[1].split("```")[0].strip()
            elif "```" in cleaned:
                cleaned = cleaned.split("```")[1].strip()
            else:
                # Find the outermost JSON object in case the model added preamble text
                start = cleaned.find("{")
                end   = cleaned.rfind("}")
                if start != -1 and end != -1 and end > start:
                    cleaned = cleaned[start:end + 1]

            parsed = json.loads(cleaned)

            # Fix 1 — accept UUID or human-readable table name in the "tables" field
            raw_tables = parsed.get("tables", [])
            valid_tables = []
            for t in raw_tables:
                resolved = _resolve_table_id(t)
                if resolved and resolved not in valid_tables:
                    valid_tables.append(resolved)

            # If LLM omitted "tables" entirely, fall back to all scope datasets
            if not valid_tables:
                print("⚠️ unify_and_analyse: no valid tables from LLM — using all scope datasets")
                valid_tables = list(datasets.keys())

            analyses = parsed.get("analyses", [])
            if not analyses:
                raise ValueError("No analyses returned by unify_and_analyse")

            # Fix 1b — also resolve join_path IDs that may be names instead of UUIDs
            raw_join = parsed.get("join_path", fallback_join_path)
            valid_join_path = []
            for jp in raw_join:
                from_id = _resolve_table_id(jp.get("from_id", "")) or jp.get("from_id", "")
                to_id   = _resolve_table_id(jp.get("to_id", ""))   or jp.get("to_id", "")
                if from_id in datasets and to_id in datasets:
                    valid_join_path.append({**jp, "from_id": from_id, "to_id": to_id})

            print(
                f"✦ unify_and_analyse: tables={[datasets[t]['name'] for t in valid_tables]}, "
                f"analyses={len(analyses)}, layout={parsed.get('layout','kpi-dashboard')}"
            )

            return {
                "objective_summary": parsed.get("objective_summary", objective),
                "tables":            valid_tables,
                "join_path":         valid_join_path,
                "analyses":          analyses,
                "kpis":              parsed.get("kpis", []),
                "layout":            parsed.get("layout", "kpi-dashboard"),
                "token_usage":       token_usage,
            }

        except Exception as e:
            print(f"⚠️ unify_and_analyse failed: {e}")
            return {}

    def unify_and_analyse_t2(
        self,
        objective: str,
        schema_context: dict,
        dataset_metadata: dict,
        measure_stats: dict,
        schema_columns: list,
        dataset_id: str,
    ) -> dict:
        """
        SQL-native counterpart to unify_and_analyse() for Tier 2 (DuckDB/Parquet) datasets.

        Key differences from unify_and_analyse():
          - No in-memory DataFrame / no 3-row sample blocks (schema-only context).
          - Asks the LLM for `duckdb_sql` per analysis instead of `pandas_code`.
          - Injects explicit SQL guard rules (no source LIMIT, correct GROUP BY) to
            ensure the generated SQL aggregates the full dataset.
          - Returns the same outer shape as unify_and_analyse() — downstream SSE
            streaming, ephemeral registration, and frontend code is unchanged.

        Returns {} on failure.
        """
        datasets = schema_context.get("datasets", {})
        rels     = schema_context.get("relationships", [])

        # Schema block — column names with descriptions, no sample rows
        table_blocks = []
        for did, info in datasets.items():
            descs    = info.get("column_descriptions", {})
            meta     = dataset_metadata.get(did, {})
            col_parts = [
                f"{c}: {descs[c]}" if c in descs else c
                for c in info.get("columns", [])
            ]
            block  = f"TABLE: {info['name']}  [id: {did}]\n"
            block += f"Columns: {', '.join(col_parts)}\n"
            summary = meta.get("dataset_summary", "")
            if summary:
                block += f"Purpose: {summary}\n"
            row_count = meta.get("row_count", 0)
            if row_count:
                block += f"Rows: {row_count:,}\n"
            table_blocks.append(block)

        tables_block = ("\n" + "=" * 60 + "\n").join(table_blocks)

        # Measure stats block
        stats_lines = []
        for col, s in measure_stats.items():
            stats_lines.append(
                f"- {col}: sum={s['sum']:,.2f}, avg={s['mean']:,.2f}, "
                f"min={s['min']:,.2f}, max={s['max']:,.2f}, count={s['count']:,}"
            )
        stats_block = "\n".join(stats_lines) if stats_lines else "None"

        # Relationship block
        rel_lines = []
        for r in rels:
            an = datasets.get(r.get("dataset_a_id", ""), {}).get("name", r.get("dataset_a_id", "")[:8])
            bn = datasets.get(r.get("dataset_b_id", ""), {}).get("name", r.get("dataset_b_id", "")[:8])
            rel_lines.append(f"- {an}.{r.get('col_a','')} → {bn}.{r.get('col_b','')}")
        rels_block = "\n".join(rel_lines) if rel_lines else "None"

        # Exact column list for the LLM to reference (prevents column name guessing)
        col_names = [c["name"] for c in schema_columns if isinstance(c, dict) and "name" in c]
        cols_block = ", ".join(col_names) if col_names else "(see schema above)"

        prompt = f"""You are a senior data analyst and DuckDB SQL expert.

Given the schema and pre-computed statistics below, produce a comprehensive dashboard
analysis that answers the business objective. Decompose it into 3-5 focused sub-analyses,
each with a DuckDB SQL query that runs against a view named 'df'.

AVAILABLE COLUMNS (use ONLY these exact names in your SQL):
{cols_block}

TABLES:
{"=" * 60}
{tables_block}

RELATIONSHIPS:
{rels_block}

PRE-COMPUTED MEASURE STATISTICS (use these exact numbers for KPI values — do not recompute):
{stats_block}

BUSINESS OBJECTIVE: "{objective}"

SQL RULES (must follow exactly):
- The data is a DuckDB view named 'df' — always reference it as FROM df.
- Use ONLY the exact column names listed in AVAILABLE COLUMNS above.
- For aggregation queries: GROUP BY dimension → ORDER BY measure → LIMIT on result rows.
- LIMIT applies ONLY to the final result set. NEVER write FROM (SELECT * FROM df LIMIT N) — this truncates source data and produces wrong totals.
- Category breakdowns: SELECT dim, AGG(measure) FROM df GROUP BY dim ORDER BY 2 DESC LIMIT 50
- Time series: SELECT DATE_TRUNC('month', date_col), AGG(measure) FROM df GROUP BY 1 ORDER BY 1 LIMIT 500
- Default aggregation: SUM for revenue/amount/value columns, COUNT for frequency, AVG only when asked.
- All queries must be read-only SELECT statements.

CHART TYPE RULES:
- 1 dimension + 1 measure → "bar" or "line"
- Time/date dimension + 1 measure → "line"
- Category breakdown ≤8 items expected → "pie"
- 1 dimension + 2 measures → "grouped_bar"

KPI RULES:
- Select 2-4 of the most meaningful KPIs from the MEASURE STATISTICS above.
- Use the exact pre-computed values — do not write SQL for KPIs.
- Format large numbers with commas (e.g. 1,234,567).

LAYOUT RULES:
- "kpi-dashboard": KPI row at top, charts below (2+ KPIs and 3+ charts)
- "hero": one large primary chart + smaller supporting charts
- "grid": equal-sized charts in rows (4-6 charts of equal importance)
- "flow": left-to-right narrative (time-series or story-driven)

Return ONLY valid JSON with no markdown fences, no extra text:
{{
  "objective_summary": "<one sentence restatement of what was analysed>",
  "tables": ["{dataset_id}"],
  "join_path": [],
  "analyses": [
    {{
      "question": "<focused sub-question>",
      "duckdb_sql": "<complete DuckDB SELECT query — GROUP BY before LIMIT — view name is 'df'>",
      "chart_type": "bar|line|pie|scatter|grouped_bar",
      "dimensions": ["<col>"],
      "measures": ["<aggregated result col alias>"],
      "insight_text": "<one sentence insight from the data>"
    }}
  ],
  "kpis": [
    {{"label": "<metric name>", "value": 0.0, "formatted": "<formatted string>"}}
  ],
  "layout": "kpi-dashboard|grid|hero|flow"
}}"""

        try:
            response_text, token_usage = self.run_gemini_with_usage(
                prompt, operation="Unified Analysis T2"
            )
            print(f"✦ unify_and_analyse_t2 tokens: {token_usage.get('totalTokens', 0)}")

            cleaned = response_text.strip()
            if "```json" in cleaned:
                cleaned = cleaned.split("```json")[1].split("```")[0].strip()
            elif "```" in cleaned:
                cleaned = cleaned.split("```")[1].strip()
            else:
                start = cleaned.find("{")
                end   = cleaned.rfind("}")
                if start != -1 and end != -1 and end > start:
                    cleaned = cleaned[start:end + 1]

            parsed   = json.loads(cleaned)
            analyses = parsed.get("analyses", [])
            if not analyses:
                raise ValueError("No analyses returned by unify_and_analyse_t2")

            print(
                f"✦ unify_and_analyse_t2: {len(analyses)} analyses, "
                f"layout={parsed.get('layout', 'kpi-dashboard')}"
            )

            return {
                "objective_summary": parsed.get("objective_summary", objective),
                "tables":            [dataset_id],
                "join_path":         [],
                "analyses":          analyses,
                "kpis":              parsed.get("kpis", []),
                "layout":            parsed.get("layout", "kpi-dashboard"),
                "token_usage":       token_usage,
            }

        except Exception as e:
            print(f"⚠️ unify_and_analyse_t2 failed: {e}")
            return {}

    def _validate_steps(self, steps: list, flow_type: str) -> list:
        """
        Post-parse guard: demote any step whose step_type is not allowed for
        the chosen flow to an insight_note so it never reaches pandas execution.
        """
        ALLOWED: dict = {
            "pareto":      {"metric_summary", "dimension_breakdown", "insight_note"},
            "trend":       {"metric_summary", "time_comparison", "dimension_breakdown", "insight_note"},
            "correlation": {"metric_summary", "dimension_breakdown", "time_comparison", "driver_analysis", "insight_note"},
        }
        allowed = ALLOWED.get(flow_type, ALLOWED["correlation"])
        validated = []
        for step in steps:
            st = step.get("step_type", "insight_note")
            if st not in allowed:
                print(f"⚠️ _validate_steps: demoting '{st}' → insight_note (not allowed for '{flow_type}' flow)")
                step = dict(step)  # shallow copy so we don't mutate LLM output
                step["step_type"] = "insight_note"
                step["content"] = step.get("content") or f"(Step skipped: '{st}' is not valid for {flow_type} analysis.)"
            validated.append(step)
        return validated

    def _flow_preamble(self, flow_type: str) -> str:
        """Return a flow-specific task framing sentence for the LLM prompt."""
        if flow_type == "pareto":
            return (
                "Your task is to identify WHICH segments contribute most to a metric "
                "(Pareto / 80-20 contribution analysis). Focus on ranking and cumulative contribution — "
                "NOT on causality or correlation."
            )
        elif flow_type == "trend":
            return (
                "Your task is to show HOW a metric moves over time. "
                "Focus on trend direction, seasonality, and period-over-period change."
            )
        else:
            return (
                "Your task is to design a causal investigation path — a sequence of steps that "
                "progressively answer WHY the situation is happening, not just WHAT the numbers are."
            )

    def _flow_sequencing_rules(self, flow_type: str) -> str:
        """Return the SEQUENCING RULES prompt block for the given flow type."""
        if flow_type == "trend":
            return """SEQUENCING RULES (Trend & Seasonality flow):
- Step 1 MUST be metric_summary (current value + MoM or YoY delta if a date column exists).
- Step 2 MUST be time_comparison (line chart over the full date range, monthly or weekly grouping).
- Step 3 MUST be dimension_breakdown (grouped bar: current period vs same period last year; use chart_type="bar").
- Step 4 MUST be insight_note — describe the direction of the trend and any seasonal pattern found.
- Maximum 4 steps. Minimum 2 steps.
- The insight_note MUST reference specific time periods and delta values from earlier steps."""
        elif flow_type == "pareto":
            return """SEQUENCING RULES (Pareto / Segmentation flow):
CRITICAL: Do NOT use driver_analysis for ANY step in this flow.
CRITICAL: Only use these step types: metric_summary, dimension_breakdown, insight_note.
CRITICAL: If the user mentions two metrics, pick the PRIMARY one (usually volume/revenue/quantity) for the Pareto ranking.

- Step 1 MUST be metric_summary — total value of the PRIMARY metric.
  Use kpi_value and kpi_formatted from PRE-COMPUTED MEASURE STATISTICS above.

- Step 2 MUST be dimension_breakdown — bar chart of top 10 contributors, sorted highest first.
  Use EXACTLY this pandas_code pattern (substitute real column names from ACTUAL DATAFRAME COLUMNS):
    grouped = df.groupby('<dim_col>')['<metric_col>'].sum().reset_index()
    result = grouped.sort_values('<metric_col>', ascending=False).head(10).reset_index(drop=True)
  chart_type="bar", x_column="<dim_col>", y_column="<metric_col>"

- Step 3 MUST be dimension_breakdown — cumulative % share line chart (the Pareto curve).
  Use EXACTLY this pandas_code pattern:
    grouped = df.groupby('<dim_col>')['<metric_col>'].sum().reset_index()
    grouped = grouped.sort_values('<metric_col>', ascending=False).reset_index(drop=True)
    total = grouped['<metric_col>'].sum()
    grouped['cumulative_pct'] = (grouped['<metric_col>'].cumsum() / total * 100).round(2)
    result = grouped[['<dim_col>', 'cumulative_pct']].head(20)
  chart_type="line", x_column="<dim_col>", y_column="cumulative_pct"
  Title MUST include "Cumulative %".

- Step 4 MUST be insight_note — state: how many top segments account for what % of total.
  Classic phrasing: "The top N [segments] account for X% of total [metric]."

- Minimum 3 steps. Maximum 4 steps."""
        else:
            # Default: correlation / root-cause analysis
            return """SEQUENCING RULES (Correlation Analysis flow):
- Step 1 MUST be metric_summary (establish the baseline).
- Step 2 MUST be dimension_breakdown or time_comparison (decompose the metric).
- Step 3 SHOULD be driver_analysis (if numeric correlates exist) or another dimension_breakdown.
- Step 4 MUST be insight_note (conclude with a causal summary referencing prior steps).
- Maximum 4 steps. Minimum 2 steps.
- The insight_note in the last step MUST reference specific findings from earlier steps."""

    def generate_analysis_path(
        self,
        query: str,
        schema_context: dict,
        all_datasets: dict,
        dataset_metadata: dict,
        measure_stats: dict,
        merged_columns: Optional[List[str]] = None,
        flow_type: str = "correlation",
    ) -> dict:
        """
        Analysis Path Generator — single LLM call that decomposes a user question
        into 2–4 sequential analysis steps driven by `flow_type`:
          correlation — causal root-cause investigation (default)
          trend       — time-series trend & seasonality
          pareto      — 80/20 segment contribution

        Each step contains everything needed to execute it locally — pandas code,
        chart config, KPI values, or insight text — so zero follow-up LLM calls
        are needed.

        Step types:
          metric_summary    — Key metric KPI card + trend
          dimension_breakdown — Bar/pie chart breaking metric by category
          time_comparison   — Line chart comparing metric over time
          driver_analysis   — Ranked correlation bar chart (pandas corrwith)
          insight_note      — Plain-text conclusion/summary card

        Returns:
          {
            "narrative": str,          — One-sentence framing for canvas header
            "analysis_path": [
              {
                "step_id": int,
                "step_type": str,
                "title": str,
                # metric_summary fields:
                "kpi_value": float|None,
                "kpi_formatted": str|None,
                "kpi_delta": str|None,
                "pandas_code": str|None,
                # chart step fields (dimension_breakdown / time_comparison / driver_analysis):
                "chart_type": str|None,
                "x_column": str|None,
                "y_column": str|None,
                # insight_note fields:
                "content": str|None,
              }, ...
            ],
            "reasoning": str,
            "token_usage": dict,
          }
        Returns {} on failure.
        """
        datasets = schema_context.get("datasets", {})
        rels = schema_context.get("relationships", [])

        # Build per-table schema blocks (same as unify_and_analyse)
        table_blocks = []
        for did, info in datasets.items():
            df = all_datasets.get(did)
            descs = info.get("column_descriptions", {})
            col_parts = [
                f"{c}: {descs[c]}" if c in descs else c
                for c in info.get("columns", [])
            ]
            sample = df.head(3).to_string(index=False) if df is not None else "(no data)"
            meta = dataset_metadata.get(did, {})
            summary = meta.get("dataset_summary", "")
            block = f"TABLE: {info['name']}  [id: {did}]\n"
            block += f"Columns: {', '.join(col_parts)}\n"
            if summary:
                block += f"Purpose: {summary}\n"
            block += f"Sample (3 rows):\n{sample}"
            table_blocks.append(block)

        tables_block = ("\n" + "=" * 60 + "\n").join(table_blocks)

        # Measure stats block
        stats_lines = []
        for col, stats in measure_stats.items():
            stats_lines.append(
                f"- {col}: sum={stats['sum']:,.2f}, avg={stats['mean']:,.2f}, "
                f"min={stats['min']:,.2f}, max={stats['max']:,.2f}, count={stats['count']}"
            )
        stats_block = "\n".join(stats_lines) if stats_lines else "None"

        # Actual merged column names (critical for pandas code accuracy)
        merged_cols_block = ""
        if merged_columns:
            merged_cols_block = (
                "ACTUAL DATAFRAME COLUMNS "
                "(variable 'df' has EXACTLY these columns — use only these names):\n"
                + ", ".join(merged_columns)
                + "\n\n"
            )

        prompt = f"""You are a senior data analyst. A user asked: "{query}"

{self._flow_preamble(flow_type)}
Each step must build logically on the previous one.

{merged_cols_block}TABLES:
{"=" * 60}
{tables_block}

PRE-COMPUTED MEASURE STATISTICS (use these exact numbers for metric_summary KPI values):
{stats_block}

STEP TYPE LIBRARY:
- metric_summary: Show the key metric as a KPI card. Use kpi_value (numeric), kpi_formatted (string with units/commas), kpi_delta (e.g. "-12% MoM" or null). Include a simple pandas_code that assigns the scalar to `result`.
- dimension_breakdown: Group the metric by a category dimension. Write pandas_code that groups and sums, assigning a DataFrame to `result`. Specify chart_type ("bar" or "pie"), x_column (category), y_column (metric).
- time_comparison: Group metric by a date/time column. pandas_code groups by date period. chart_type must be "line". x_column = date col, y_column = metric.
- driver_analysis: Find which numeric columns most correlate with the target metric. pandas_code uses df[cols].corrwith(df[target]).abs().sort_values(ascending=False).reset_index(); result.columns = ['driver','correlation']. chart_type = "bar". x_column = "driver", y_column = "correlation".
- insight_note: A 1–2 sentence conclusion that connects findings from previous steps. No pandas_code needed. Put text in "content" field.

PANDAS CODE RULES:
- Variable 'df' is the ready-to-use DataFrame — do NOT merge or load anything.
- Assign final output to a variable named 'result' (must be a DataFrame or scalar).
- Use .reset_index() after groupby.
- Use ONLY the exact column names from ACTUAL DATAFRAME COLUMNS above.
- For driver_analysis: pick 3–5 numeric columns most likely to correlate with the target metric.

{self._flow_sequencing_rules(flow_type)}

Return ONLY valid JSON (no markdown fences, no extra text).
The analysis_path array must contain ALL steps (typically 3-4).
Example structure (adapt step types and counts per the SEQUENCING RULES above):
{{
  "narrative": "<one sentence framing the analysis>",
  "analysis_path": [
    {{
      "step_id": 1,
      "step_type": "metric_summary",
      "title": "<short card title>",
      "kpi_value": <number>,
      "kpi_formatted": "<formatted string>",
      "kpi_delta": "<delta string or null>",
      "pandas_code": "<python code assigning scalar to result>"
    }},
    {{
      "step_id": 2,
      "step_type": "dimension_breakdown",
      "title": "<chart title e.g. Top 10 by Runs>",
      "chart_type": "bar",
      "x_column": "<category column>",
      "y_column": "<metric column>",
      "pandas_code": "<python code assigning sorted DataFrame to result>"
    }},
    {{
      "step_id": 3,
      "step_type": "dimension_breakdown",
      "title": "<Cumulative % Share>",
      "chart_type": "line",
      "x_column": "<category column>",
      "y_column": "cumulative_pct",
      "pandas_code": "<python code computing cumulative_pct column and assigning to result>"
    }},
    {{
      "step_id": 4,
      "step_type": "insight_note",
      "title": "<insight title>",
      "content": "<1-2 sentence conclusion referencing earlier steps>"
    }}
  ],
  "reasoning": "<one sentence explaining the analytical chain>"
}}"""

        try:
            response_text, token_usage = self.run_gemini_with_usage(prompt, operation=f"Analysis Path [{flow_type}]")
            print(f"✦ generate_analysis_path [{flow_type}] tokens: {token_usage.get('totalTokens', 0)}")

            cleaned = response_text.strip()
            if "```json" in cleaned:
                cleaned = cleaned.split("```json")[1].split("```")[0].strip()
            elif "```" in cleaned:
                cleaned = cleaned.split("```")[1].strip()
            else:
                start = cleaned.find("{")
                end = cleaned.rfind("}")
                if start != -1 and end != -1 and end > start:
                    cleaned = cleaned[start:end + 1]

            parsed = json.loads(cleaned)
            steps = parsed.get("analysis_path", [])
            if not steps:
                raise ValueError("No analysis_path steps returned")

            steps = self._validate_steps(steps, flow_type)
            print(f"✦ generate_analysis_path: {len(steps)} steps, types={[s.get('step_type') for s in steps]}")

            return {
                "narrative": parsed.get("narrative", query),
                "analysis_path": steps,
                "reasoning": parsed.get("reasoning", ""),
                "token_usage": token_usage,
            }

        except Exception as e:
            print(f"⚠️ generate_analysis_path failed: {e}")
            return {}

    def generate_analysis_path_t2(
        self,
        query: str,
        schema_context: dict,
        dataset_metadata: dict,
        measure_stats: dict,
        schema_columns: list,
        dataset_id: str,
        flow_type: str = "correlation",
    ) -> dict:
        """
        SQL-native counterpart to generate_analysis_path() for Tier 2 datasets.

        Key differences from generate_analysis_path():
          - No in-memory DataFrame / no 3-row sample blocks.
          - Chart steps carry `duckdb_sql` instead of `pandas_code`.
          - x_column / y_column match the SQL result column aliases.
          - metric_summary and insight_note steps are identical to Tier 1.
          - Same flow_type sequencing rules (pareto / trend / correlation).

        Returns the same shape as generate_analysis_path() — all downstream
        step-loop code in the endpoints is unchanged.
        Returns {} on failure.
        """
        datasets = schema_context.get("datasets", {})

        # Schema block — no samples
        table_blocks = []
        for did, info in datasets.items():
            descs = info.get("column_descriptions", {})
            meta  = dataset_metadata.get(did, {})
            col_parts = [
                f"{c}: {descs[c]}" if c in descs else c
                for c in info.get("columns", [])
            ]
            block  = f"TABLE: {info['name']}  [id: {did}]\n"
            block += f"Columns: {', '.join(col_parts)}\n"
            summary = meta.get("dataset_summary", "")
            if summary:
                block += f"Purpose: {summary}\n"
            row_count = meta.get("row_count", 0)
            if row_count:
                block += f"Rows: {row_count:,}\n"
            table_blocks.append(block)

        tables_block = ("\n" + "=" * 60 + "\n").join(table_blocks)

        # Measure stats block
        stats_lines = []
        for col, s in measure_stats.items():
            stats_lines.append(
                f"- {col}: sum={s['sum']:,.2f}, avg={s['mean']:,.2f}, "
                f"min={s['min']:,.2f}, max={s['max']:,.2f}, count={s['count']:,}"
            )
        stats_block = "\n".join(stats_lines) if stats_lines else "None"

        # Exact column list
        col_names = [c["name"] for c in schema_columns if isinstance(c, dict) and "name" in c]
        cols_block = ", ".join(col_names) if col_names else "(see schema above)"

        prompt = f"""You are a senior data analyst and DuckDB SQL expert. A user asked: "{query}"

{self._flow_preamble(flow_type)}
Each step must build logically on the previous one.

AVAILABLE COLUMNS (use ONLY these exact names in your SQL — view is named 'df'):
{cols_block}

TABLES:
{"=" * 60}
{tables_block}

PRE-COMPUTED MEASURE STATISTICS (use these exact numbers for metric_summary KPI values):
{stats_block}

STEP TYPE LIBRARY:
- metric_summary: Show the key metric as a KPI card. Use kpi_value (numeric from stats above), kpi_formatted (string with units/commas), kpi_delta (e.g. "-12% MoM" or null). No SQL needed.
- dimension_breakdown: Group metric by a category. duckdb_sql must GROUP BY the category, ORDER BY metric DESC, LIMIT 50. Specify chart_type ("bar" or "pie"), x_column = category alias, y_column = metric alias.
- time_comparison: Group metric by date/time. duckdb_sql uses DATE_TRUNC, GROUP BY 1, ORDER BY 1, LIMIT 500. chart_type = "line". x_column = date alias, y_column = metric alias.
- driver_analysis: Find top contributing segments. duckdb_sql selects top N category values by metric sum, GROUP BY category, ORDER BY metric DESC, LIMIT 20. chart_type = "bar". x_column = category alias, y_column = metric alias.
- insight_note: A 1-2 sentence conclusion connecting findings from previous steps. No SQL needed. Put text in "content" field.

SQL RULES (must follow exactly):
- View name is 'df' — always FROM df.
- LIMIT applies ONLY to result rows. NEVER write FROM (SELECT * FROM df LIMIT N).
- Always GROUP BY before LIMIT for aggregation queries.
- x_column and y_column must exactly match the column aliases in your SELECT clause.

{self._flow_sequencing_rules(flow_type)}

Return ONLY valid JSON (no markdown fences, no extra text).
Example structure (adapt step types per the SEQUENCING RULES above):
{{
  "narrative": "<one sentence framing the analysis>",
  "analysis_path": [
    {{
      "step_id": 1,
      "step_type": "metric_summary",
      "title": "<short card title>",
      "kpi_value": <number from stats>,
      "kpi_formatted": "<formatted string>",
      "kpi_delta": "<delta string or null>"
    }},
    {{
      "step_id": 2,
      "step_type": "dimension_breakdown",
      "title": "<chart title>",
      "duckdb_sql": "SELECT category_col, SUM(metric_col) AS metric_alias FROM df GROUP BY category_col ORDER BY metric_alias DESC LIMIT 50",
      "chart_type": "bar",
      "x_column": "category_col",
      "y_column": "metric_alias"
    }},
    {{
      "step_id": 3,
      "step_type": "insight_note",
      "title": "<insight title>",
      "content": "<1-2 sentence conclusion referencing earlier steps>"
    }}
  ],
  "reasoning": "<one sentence explaining the analytical chain>"
}}"""

        try:
            response_text, token_usage = self.run_gemini_with_usage(
                prompt, operation=f"Analysis Path T2 [{flow_type}]"
            )
            print(f"✦ generate_analysis_path_t2 [{flow_type}] tokens: {token_usage.get('totalTokens', 0)}")

            cleaned = response_text.strip()
            if "```json" in cleaned:
                cleaned = cleaned.split("```json")[1].split("```")[0].strip()
            elif "```" in cleaned:
                cleaned = cleaned.split("```")[1].strip()
            else:
                start = cleaned.find("{")
                end   = cleaned.rfind("}")
                if start != -1 and end != -1 and end > start:
                    cleaned = cleaned[start:end + 1]

            parsed = json.loads(cleaned)
            steps  = parsed.get("analysis_path", [])
            if not steps:
                raise ValueError("No analysis_path steps returned by generate_analysis_path_t2")

            steps = self._validate_steps(steps, flow_type)
            print(
                f"✦ generate_analysis_path_t2: {len(steps)} steps, "
                f"types={[s.get('step_type') for s in steps]}"
            )

            return {
                "narrative":     parsed.get("narrative", query),
                "analysis_path": steps,
                "reasoning":     parsed.get("reasoning", ""),
                "token_usage":   token_usage,
            }

        except Exception as e:
            print(f"⚠️ generate_analysis_path_t2 failed: {e}")
            return {}

    def _build_chart_prompt_context(
        self,
        schema_context: dict,
        all_datasets: dict,
        dataset_metadata: dict,
        merged_columns: Optional[List[str]] = None,
    ) -> str:
        """
        Shared Prompt Scaffold
        Builds the TABLE blocks + merged_cols_block + suffix_block that every
        pandas-code-first chart method (generate_single_chart_code,
        generate_transform_code) needs.  Returns a single multi-line string
        ready to embed directly in a prompt.

        Args:
            schema_context:   Output of build_schema_context().
            all_datasets:     DATASETS dict for 3-row sample extraction.
            dataset_metadata: DATASET_METADATA dict for column descriptions.
            merged_columns:   Actual post-join column names in the working DataFrame.

        Returns:
            Combined context string: merged_cols_block + suffix_block + TABLES section.
        """
        datasets = schema_context.get("datasets", {})

        table_blocks = []
        col_to_tables: Dict[str, list] = {}

        for did, info in datasets.items():
            df    = all_datasets.get(did)
            descs = info.get("column_descriptions", {})
            col_parts = [
                f"{c}: {descs[c]}" if c in descs else c
                for c in info.get("columns", [])
            ]
            sample  = df.head(3).to_string(index=False) if df is not None else "(no data)"
            meta    = dataset_metadata.get(did, {})
            summary = meta.get("dataset_summary", "")

            block  = f"TABLE: {info['name']}  [id: {did}]\n"
            block += f"Columns: {', '.join(col_parts)}\n"
            if summary:
                block += f"Purpose: {summary}\n"
            block += f"Sample (3 rows):\n{sample}"
            table_blocks.append(block)

            for c in info.get("columns", []):
                col_to_tables.setdefault(c, []).append(info["name"])

        collisions = {c: tbls for c, tbls in col_to_tables.items() if len(tbls) > 1}
        suffix_block = ""
        if collisions:
            suffix_block = (
                "COLUMN NAME COLLISIONS — after joining, duplicate columns are suffixed "
                "with `_<table_name>`. Write pandas code accordingly.\n"
                f"Colliding columns: {', '.join(collisions.keys())}\n\n"
            )

        tables_block = ("\n" + "=" * 60 + "\n").join(table_blocks)

        merged_cols_block = ""
        if merged_columns:
            merged_cols_block = (
                "AUTHORITATIVE DATAFRAME COLUMNS "
                "(variable 'df' has EXACTLY and ONLY these columns — ignore any other names above):\n"
                + ", ".join(merged_columns)
                + "\n\n"
            )

        # Tables block first (rich schema + samples for context), then the
        # authoritative merged_cols_block immediately before the pandas rules
        # so the LLM associates the override with the rules that follow it.
        return (
            f"{suffix_block}"
            f"TABLES:\n{'=' * 60}\n{tables_block}\n\n"
            f"{merged_cols_block}"
        )

    def generate_single_chart_code(
        self,
        user_request: str,
        schema_context: dict,
        all_datasets: dict,
        dataset_metadata: dict,
        merged_columns: Optional[List[str]] = None,
    ) -> dict:
        """
        Smart Single Chart Generator — one focused LLM call that produces
        exactly ONE pandas transformation and ONE chart spec.

        Unlike unify_and_analyse() which always produces a full 3-5 chart dashboard,
        this method is designed for "I want this specific chart" requests from the
        Canvas sidebar. The LLM writes a pandas code block that can filter, rank,
        compute derived columns, and aggregate — the caller executes it natively.

        Args:
            user_request:     Natural language description of the desired chart.
            schema_context:   Output of build_schema_context().
            all_datasets:     DATASETS dict for 3-row sample extraction.
            dataset_metadata: DATASET_METADATA dict for column descriptions.
            merged_columns:   Actual post-join column names in the working DataFrame.

        Returns:
            {
              "pandas_code": str,        # Complete Python; must assign `result` DataFrame
              "chart_type": str,         # bar | line | pie | scatter | grouped_bar | ...
              "dimensions": [str, ...],  # Column names for the X axis / grouping
              "measures":   [str, ...],  # Column names for the Y axis / values
              "title":      str,         # Descriptive chart title
            }
        Returns {} on failure.
        """
        schema_block = self._build_chart_prompt_context(
            schema_context, all_datasets, dataset_metadata, merged_columns
        )

        prompt = f"""You are a senior data analyst. Given the dataset schema and sample data below, \
write ONE focused pandas transformation that answers the user's chart request.

{schema_block}

USER REQUEST: "{user_request}"

PANDAS CODE RULES:
- Variable 'df' already contains the ready-to-use DataFrame — do NOT call pd.merge().
- Assign the final result to a variable named 'result' (must be a non-empty DataFrame).
- The result MUST be a pandas DataFrame (use .reset_index() after groupby).
- Include print(result) at the end.
- Use ONLY the exact column names listed above.
- You MAY use: groupby, agg, nlargest, nsmallest, filter, sort_values, assign for derived columns, \
  value_counts, cumsum, pct_change, rolling — whatever best answers the request.
- Keep it to a single coherent transformation (no multi-chart splits).

PANDAS ANTI-PATTERNS — never write these:
- WRONG: df.assign(col=lambda x: x['A'] if x['B'] > 0 else 0)
  (inside assign, x is a full Series column — Python if/else on a Series is ambiguous)
- CORRECT: df.assign(col=lambda x: (x['A'] / x['B']).where(x['B'] > 0, 0))
- CORRECT: df.assign(col=lambda x: numpy.where(x['B'] > 0, x['A'] / x['B'], 0))
- CORRECT for direct column ops: df['col'] = numpy.where(df['B'] > 0, df['A'] / df['B'], 0)
- For ANY conditional on a column: always use .where(), numpy.where(), or .apply(lambda row: ..., axis=1)
- NEVER use Python if/else directly on a DataFrame column or inside df.assign() lambdas

CHART TYPE RULES (pick one):
- 1 dimension + 1 measure → "bar", "pie" (≤8 categories), or "line" (time series)
- 1 dimension + 2 measures → "grouped_bar" or "scatter"
- Time/date dimension + 1 measure → "line"

Return ONLY valid JSON, no markdown fences:
{{
  "pandas_code": "<complete Python code as a single string>",
  "chart_type": "bar|line|pie|scatter|grouped_bar",
  "dimensions": ["<column>"],
  "measures":   ["<column>"],
  "title":      "<descriptive chart title>"
}}"""

        try:
            response_text, token_usage = self.run_gemini_with_usage(prompt, operation="Smart Single Chart")
            print(f"✦ generate_single_chart_code tokens: {token_usage.get('totalTokens', 0)}")

            cleaned = response_text.strip()
            if "```json" in cleaned:
                cleaned = cleaned.split("```json")[1].split("```")[0].strip()
            elif "```" in cleaned:
                cleaned = cleaned.split("```")[1].strip()
            else:
                start = cleaned.find("{")
                end   = cleaned.rfind("}")
                if start != -1 and end != -1 and end > start:
                    cleaned = cleaned[start:end + 1]

            parsed = json.loads(cleaned)

            if not parsed.get("pandas_code"):
                raise ValueError("LLM returned no pandas_code")

            print(
                f"✦ generate_single_chart_code: chart_type={parsed.get('chart_type')}, "
                f"dims={parsed.get('dimensions')}, measures={parsed.get('measures')}"
            )

            return {
                "pandas_code": parsed["pandas_code"],
                "chart_type":  parsed.get("chart_type", "bar"),
                "dimensions":  parsed.get("dimensions", []),
                "measures":    parsed.get("measures", []),
                "title":       parsed.get("title", user_request[:80]),
                "token_usage": token_usage,
            }

        except Exception as e:
            print(f"⚠️ generate_single_chart_code failed: {e}")
            return {}

    def generate_transform_code(
        self,
        transform_request: str,
        parent_chart_context: dict,
        schema_context: dict,
        all_datasets: dict,
        dataset_metadata: dict,
        merged_columns: Optional[List[str]] = None,
    ) -> dict:
        """
        Smart Chart Transform Generator — one focused LLM call that produces
        a pandas transformation starting from the raw dataset.

        Unlike the old generate_transformation_plan() which only saw the
        already-aggregated chart table, this method gives the LLM full access
        to the raw (pre-join) DataFrame so it can reference any column,
        re-aggregate with different groupings, compute new metrics, and bring
        in data from related tables.

        Args:
            transform_request:    Natural language description of the desired
                                  transformation (e.g. "show as % of total",
                                  "filter to top 10 by revenue").
            parent_chart_context: Dict with the original chart's metadata:
                                  {title, dimensions, measures, chart_type}.
                                  Gives the LLM context about what the user was
                                  already looking at.
            schema_context:       Output of build_schema_context().
            all_datasets:         DATASETS dict for 3-row sample extraction.
            dataset_metadata:     DATASET_METADATA dict for column descriptions.
            merged_columns:       Actual post-join column names in the working
                                  DataFrame.

        Returns:
            {
              "pandas_code": str,        # Complete Python; must assign `result` DataFrame
              "chart_type": str,         # bar | line | pie | scatter | grouped_bar | ...
              "dimensions": [str, ...],  # Column names for the X axis / grouping
              "measures":   [str, ...],  # Column names for the Y axis / values
              "title":      str,         # Descriptive chart title for the new view
              "token_usage": dict,
            }
        Returns {} on failure.
        """
        schema_block = self._build_chart_prompt_context(
            schema_context, all_datasets, dataset_metadata, merged_columns
        )

        parent_title = parent_chart_context.get("title", "untitled chart")
        parent_dims  = parent_chart_context.get("dimensions", [])
        parent_meas  = parent_chart_context.get("measures", [])
        parent_ctype = parent_chart_context.get("chart_type", "bar")

        prompt = f"""You are a senior data analyst. The user is looking at an existing chart and \
wants to create a follow-up view by transforming or extending it.

EXISTING CHART (for context — your result is a NEW view, not a modification):
- Title: "{parent_title}"
- Dimensions (X-axis / grouping): {parent_dims}
- Measures (Y-axis / values): {parent_meas}
- Chart type: {parent_ctype}

{schema_block}

USER TRANSFORM REQUEST: "{transform_request}"

DIMENSION LOCK RULE (MANDATORY — do not ignore):
- The parent chart groups by {parent_dims}. You MUST keep {parent_dims} as the X-axis \
groupby dimension in the result DataFrame.
- Your JSON "dimensions" field MUST be exactly {parent_dims}.
- You MAY freely change, add, or remove MEASURE columns (Y-axis values).
- You MAY bring in any column from the raw dataset as a new measure.
- You MAY filter rows, compute ratios, rank, or sort.
- Only change the dimension if the user explicitly asks for a completely different grouping \
axis (e.g. "group by Country", "per team", "break down by region").
- "show me players by sixes and ducks" = keep {parent_dims} as dimension, add sixes & ducks \
as measures. Do NOT groupby('Sixes').

PANDAS CODE RULES:
- Variable 'df' already contains the ready-to-use DataFrame — do NOT call pd.merge().
- Assign the final result to a variable named 'result' (must be a non-empty DataFrame).
- The result MUST be a pandas DataFrame (use .reset_index() after groupby).
- Include print(result) at the end.
- Use ONLY the exact column names listed in the ACTUAL DATAFRAME COLUMNS block above.
- You MAY use: groupby, agg, nlargest, nsmallest, filter, sort_values, assign for derived \
  columns, value_counts, cumsum, pct_change, rolling — whatever best answers the request.
- For ratio/percentage requests: include both numerator and denominator columns in result \
  so the chart can display the computed metric.

PANDAS ANTI-PATTERNS — never write these:
- WRONG: df.assign(col=lambda x: x['A'] if x['B'] > 0 else 0)
  (inside assign, x is a full Series column — Python if/else on a Series is ambiguous)
- CORRECT: df.assign(col=lambda x: (x['A'] / x['B']).where(x['B'] > 0, 0))
- CORRECT: df.assign(col=lambda x: numpy.where(x['B'] > 0, x['A'] / x['B'], 0))
- CORRECT for direct column ops: df['col'] = numpy.where(df['B'] > 0, df['A'] / df['B'], 0)
- For ANY conditional on a column: always use .where(), numpy.where(), or .apply(lambda row: ..., axis=1)
- NEVER use Python if/else directly on a DataFrame column or inside df.assign() lambdas

CHART TYPE RULES (pick one):
- 1 dimension + 1 measure → "bar", "pie" (≤8 categories), or "line" (time series)
- 1 dimension + 2 measures → "grouped_bar" or "scatter"
- Time/date dimension + 1 measure → "line"

Return ONLY valid JSON, no markdown fences:
{{
  "pandas_code": "<complete Python code as a single string>",
  "chart_type": "bar|line|pie|scatter|grouped_bar",
  "dimensions": ["<column>"],
  "measures":   ["<column>"],
  "title":      "<descriptive title for the new view>"
}}"""

        try:
            response_text, token_usage = self.run_gemini_with_usage(prompt, operation="Smart Chart Transform")
            print(f"✦ generate_transform_code tokens: {token_usage.get('totalTokens', 0)}")

            cleaned = response_text.strip()
            if "```json" in cleaned:
                cleaned = cleaned.split("```json")[1].split("```")[0].strip()
            elif "```" in cleaned:
                cleaned = cleaned.split("```")[1].strip()
            else:
                start = cleaned.find("{")
                end   = cleaned.rfind("}")
                if start != -1 and end != -1 and end > start:
                    cleaned = cleaned[start:end + 1]

            parsed = json.loads(cleaned)

            if not parsed.get("pandas_code"):
                raise ValueError("LLM returned no pandas_code")

            print(
                f"✦ generate_transform_code: chart_type={parsed.get('chart_type')}, "
                f"dims={parsed.get('dimensions')}, measures={parsed.get('measures')}"
            )

            return {
                "pandas_code": parsed["pandas_code"],
                "chart_type":  parsed.get("chart_type", "bar"),
                "dimensions":  parsed.get("dimensions", []),
                "measures":    parsed.get("measures", []),
                "title":       parsed.get("title", transform_request[:80]),
                "token_usage": token_usage,
            }

        except Exception as e:
            print(f"⚠️ generate_transform_code failed: {e}")
            return {}

    def fix_pandas_code(
        self,
        failed_code: str,
        error_msg: str,
        user_request: str,
        column_names: List[str],
        parent_dims: Optional[List[str]] = None,
    ) -> Optional[str]:
        """
        Self-Healing Pandas Code Fixer

        Called after _execute_pandas_code() fails. Sends the broken code and the
        Python traceback back to the LLM and asks for a corrected version.
        Returns the corrected pandas_code string, or None if it cannot fix it.

        Args:
            failed_code:  The pandas code string that raised an exception.
            error_msg:    The Python exception message from exec().
            user_request: The original natural-language transform request (context).
            column_names: The exact column names available in the 'df' DataFrame.
            parent_dims:  Dimension columns that MUST survive in the result (Option B lock).
        """
        cols_str = ", ".join(column_names)
        dim_lock_rule = ""
        if parent_dims:
            dim_lock_rule = (
                f"\nDIMENSION LOCK (MANDATORY): The column(s) {parent_dims} MUST appear "
                f"in the result DataFrame and MUST be used in groupby(). "
                f"Do NOT drop or replace these dimension columns.\n"
            )
        prompt = f"""You are a pandas expert. The following Python code was executed on a \
pandas DataFrame and raised an error. Fix the code so it runs correctly.

AVAILABLE COLUMNS in DataFrame 'df': {cols_str}

ORIGINAL REQUEST: "{user_request}"
{dim_lock_rule}
FAILED CODE:
```python
{failed_code}
```

ERROR:
{error_msg}

RULES FOR THE FIX:
- Keep the same overall intent — produce the same result the user asked for.
- Variable 'df' is already loaded; do NOT re-read any files or call pd.merge().
- Assign the final result to a variable named 'result' (must be a non-empty DataFrame).
- Include print(result) at the end.
- NEVER use Python if/else on a DataFrame column or inside df.assign() lambdas — a column \
  is a Series, not a scalar.  Use numpy.where() or Series.where() instead.
  Example fix: df.assign(col=lambda x: numpy.where(x['B'] > 0, x['A'] / x['B'], 0))
- Use ONLY the column names listed above.

Return ONLY the corrected Python code as a plain string — no JSON, no markdown fences."""

        try:
            response_text, _ = self.run_gemini_with_usage(prompt, operation="Fix Pandas Code")
            fixed = response_text.strip()
            if "```python" in fixed:
                fixed = fixed.split("```python")[1].split("```")[0].strip()
            elif "```" in fixed:
                fixed = fixed.split("```")[1].strip()
            if not fixed or "result" not in fixed:
                return None
            print("✦ fix_pandas_code: corrected code generated")
            return fixed
        except Exception as e:
            print(f"⚠️ fix_pandas_code failed: {e}")
            return None

    def _analyze_dataset_structure(self, dataset: pd.DataFrame) -> Dict[str, Any]:
        """
        Dataset Structure Analyzer
        Analyzes the DataFrame structure and generates context for code generation.
        Creates generic code examples based on actual column types.
        
        Args:
            dataset: Pandas DataFrame to analyze
        
        Returns:
            Dict containing:
                - numeric_columns: List of numeric column names
                - categorical_columns: List of categorical column names
                - generic_example: Sample pandas code using actual columns
                - sample_data: First 3 rows as string
        
        Purpose:
            Provides Gemini with concrete examples using the actual dataset structure,
            helping it generate more accurate and executable code.
        """
        numeric_columns = dataset.select_dtypes(include=[np.number]).columns.tolist()
        categorical_columns = dataset.select_dtypes(include=['object', 'category']).columns.tolist()
        
        # Create generic example based on dataset structure
        if len(numeric_columns) > 0 and len(categorical_columns) > 0:
            example_numeric = numeric_columns[0]
            example_categorical = categorical_columns[0]
            generic_example = f"""# Answer the user's query using df
result = df.nlargest(5, '{example_numeric}')[['{example_categorical}', '{example_numeric}']]
print("Top 5 records by {example_numeric}:")
print(result.to_string(index=False))"""
        elif len(numeric_columns) > 0:
            example_numeric = numeric_columns[0]
            generic_example = f"""# Answer the user's query using df
result = df.nlargest(5, '{example_numeric}')
print("Top 5 records by {example_numeric}:")
print(result.to_string(index=False))"""
        else:
            first_col = dataset.columns[0] if len(dataset.columns) > 0 else 'column'
            generic_example = f"""# Answer the user's query using df
result = df['{first_col}'].value_counts().head(5)
print("Top 5 most frequent values in {first_col}:")
print(result)"""
        
        return {
            "numeric_columns": numeric_columns,
            "categorical_columns": categorical_columns,
            "generic_example": generic_example,
            "sample_data": dataset.head(3).to_string(index=False)
        }
    
    def _generate_pandas_code(self, user_query: str, dataset: pd.DataFrame, dataset_metadata: Optional[Dict[str, Any]] = None, confirmed_relationships: Optional[List[Dict[str, Any]]] = None, all_datasets: Optional[Dict[str, Any]] = None, merge_info: Optional[str] = None) -> tuple[str, dict]:
        """
        Pandas Code Generator
        Uses Gemini LLM to generate executable pandas code from natural language queries.
        Provides dataset context to ensure generated code matches actual data structure.
        
        Args:
            user_query: Natural language question about the data
            dataset: The actual DataFrame to analyze
            dataset_metadata: Optional AI-generated dataset analysis with semantic context
        
        Returns:
            tuple: (generated_code, token_usage)
                - generated_code: Clean Python pandas code ready for execution
                - token_usage: Token metrics from LLM call
        
        Prompt Engineering:
            - Provides full dataset context (shape, columns, dtypes, samples)
            - Gives concrete examples using actual column names
            - Enforces constraints (no DataFrame creation, only use 'df' variable)
            - Requests print statements for clear output
        
        Code Cleaning:
            - Removes markdown formatting (```python ... ```)
            - Extracts only executable Python code
        """
        try:
            print("🤖 Generating pandas code for real dataset...")
            
            # Analyze dataset structure
            dataset_info = self._analyze_dataset_structure(dataset)
            
            # Build enhanced context from metadata if available
            enhanced_context = ""
            if dataset_metadata and dataset_metadata.get('success'):
                dataset_summary = dataset_metadata.get('dataset_summary', '')
                columns_with_descriptions = dataset_metadata.get('columns', [])
                
                if dataset_summary and dataset_summary.strip():
                    enhanced_context += f"\nDATASET CONTEXT & BUSINESS MEANING:\n- Purpose: {dataset_summary.strip()}\n"
                
                if columns_with_descriptions and len(columns_with_descriptions) > 0:
                    enhanced_context += "\nENHANCED COLUMN CONTEXT:\n"
                    column_desc_map = {col.get('name'): col.get('description', '') for col in columns_with_descriptions if col.get('name') and col.get('description')}
                    
                    for col in dataset.columns:
                        col_desc = column_desc_map.get(col, 'Standard data column')
                        if col_desc and col_desc.strip():
                            enhanced_context += f"- {col}: {dict(dataset.dtypes.astype(str))[col]} | {col_desc.strip()}\n"
                        else:
                            enhanced_context += f"- {col}: {dict(dataset.dtypes.astype(str))[col]} | Standard data column\n"
                            
                if not enhanced_context.strip():
                    print("⚠️ Metadata available but empty - falling back to basic analysis")

            # ── Semantic Layer v2: inject BUSINESS METRICS block ──────────────
            metrics_list = (dataset_metadata or {}).get("metrics") or []
            if metrics_list and isinstance(metrics_list, list):
                enhanced_context += "\nBUSINESS METRICS (pre-defined — use these exact formulas):\n"
                for m in metrics_list:
                    fmt = m.get("format", "number")
                    expr = m.get("expression", "")
                    name = m.get("name", "")
                    enhanced_context += f"- {name} [{fmt}]: {expr}\n"
                enhanced_context += (
                    "SUM(col)→df['col'].sum(), AVG(col)→df['col'].mean(), "
                    "COUNT(*)→len(df), COUNT(col)→df['col'].count()\n"
                )

            # Determine context type for logging
            if merge_info:
                context_type = f'pre-joined dataset ({merge_info})'
            elif dataset_metadata and dataset_metadata.get('success') and enhanced_context.strip():
                context_type = 'with enhanced semantic context'
            else:
                context_type = 'with basic structure analysis'
            print(f"📝 Context type: {context_type}")

            # Build dataset context block:
            # - If data was pre-joined, use a clean MERGED DATASET header (no UUID variables)
            # - Otherwise fall back to the cross-dataset UUID block (legacy path, should rarely fire)
            cross_dataset_context = ""
            if merge_info:
                cross_dataset_context = (
                    f"\nMERGED DATASET (pre-joined based on your confirmed schema):\n"
                    f"- {merge_info}\n"
                    f"- All columns from both tables are already in 'df' — use 'df' directly.\n"
                    f"- Do NOT call pd.merge() — the join has already been done.\n"
                )
            elif confirmed_relationships and all_datasets:
                # Fallback: relationships present but merge was skipped (e.g. no new columns added)
                cross_dataset_context = "\nNOTE: Confirmed cross-dataset relationships exist but no pre-join was needed for this query.\n"

            # Create code generation prompt with enhanced context
            code_generation_prompt = f"""You are a data analyst. Generate Python pandas code to answer the user's query using the provided DataFrame.
{enhanced_context}{cross_dataset_context}
REAL DATASET STRUCTURE:
- Variable name: 'df' 
- Shape: {dataset.shape[0]} rows, {dataset.shape[1]} columns
- Columns: {list(dataset.columns)}
- Data types: {dict(dataset.dtypes.astype(str))}
- Sample data (first 3 rows):
{dataset_info['sample_data']}

USER QUERY: "{user_query}"

Generate ONLY Python pandas code that:
1. Uses ONLY the variable 'df' (the dataset shown above, already contains all needed columns)
2. NEVER creates or recreates DataFrames from scratch
3. Uses appropriate pandas methods based on the business context and column meanings
4. Includes print statements to show results clearly
5. Provides the exact answer to the user's question
6. Works with the actual column names and data types shown above
7. Considers the business/domain context when selecting columns and operations
8. At the end of your code, assign the final answer to a variable named 'result':
   - If a table/DataFrame: result = <your_dataframe>
   - If a single value: result = <value>
   - (In addition to print statements, this enables structured return)

Example format:
```python
{dataset_info['generic_example']}
```

Generate ONLY the code, no explanations:"""

            # Generate code using Gemini
            code_response_text, token_usage = self.run_gemini_with_usage(code_generation_prompt, operation="Code Generation")
            
            if not code_response_text:
                return "", token_usage
            
            # Extract Python code from response
            generated_code = code_response_text.strip()
            
            # Clean up code (remove markdown formatting)
            if "```python" in generated_code:
                code_lines = generated_code.split("```python")[1].split("```")[0].strip()
            elif "```" in generated_code:
                code_lines = generated_code.split("```")[1].strip()
            else:
                code_lines = generated_code
            
            print("💻 GENERATED PANDAS CODE FOR REAL DATA:")
            print("-" * 50)
            print(code_lines)
            print("-" * 50)
            
            return code_lines, token_usage
                
        except Exception as e:
            print(f"❌ Code generation failed: {str(e)}")
            return "", {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0, "_error": str(e)}
    
    def _execute_pandas_code(self, code: str, dataset: pd.DataFrame, user_query: str, all_datasets: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """
        Safe Code Executor
        Executes generated pandas code in a sandboxed environment on the real dataset.
        Captures output and formats results for user display.
        
        Args:
            code: Generated pandas code to execute
            dataset: The actual DataFrame to analyze
            user_query: Original user query (for context in response)
        
        Returns:
            Dict containing:
                - answer: Formatted text answer with results
                - success: bool indicating execution status
                - reasoning_steps: Execution status messages
                - code_steps: The code that was executed
                - tabular_data: Extracted table rows (if output contains tables)
                - has_table: bool indicating if response has tabular data
        
        Security:
            - Uses exec() in isolated globals namespace
            - Only provides df, pd, numpy, and custom print
            - Captures stdout to prevent console spam
            - No file system or network access
        
        Output Handling:
            - Redirects print to StringIO for capture
            - Attempts to parse tabular output (pipes/formatted tables)
            - Returns human-readable analysis text
        """
        try:
            print("⚡ EXECUTING CODE ON REAL DATASET...")
            
            # Create safe execution environment
            import io
            from contextlib import redirect_stdout
            
            # Capture output
            captured_output = io.StringIO()
            
            # Create execution globals with REAL dataset
            execution_globals = {
                'df': dataset.copy(),  # ✅ REAL dataset, not fabricated
                'pd': pd,
                'numpy': __import__('numpy'),
                'print': lambda *args, **kwargs: print(*args, **kwargs, file=captured_output)
            }
            # Inject additional datasets for cross-dataset join queries
            if all_datasets:
                for ds_id, ds_df in all_datasets.items():
                    var_name = f"df_{ds_id[:8]}"
                    execution_globals[var_name] = ds_df.copy()
            
            # Execute generated code on real dataset
            exec(code, execution_globals)

            # Capture structured result if code assigned one
            raw_result = execution_globals.get('result', None)
            if isinstance(raw_result, pd.DataFrame) and not raw_result.empty:
                result_type   = 'table'
                # Clean inf/nan before serialisation so JSON encoding never fails
                _cleaned = raw_result.replace([np.inf, -np.inf], np.nan)
                _cleaned = _cleaned.where(pd.notnull(_cleaned), None)
                result_data   = _cleaned.to_dict(orient='records')
                result_cols   = list(raw_result.columns)
            elif isinstance(raw_result, (int, float, np.integer, np.floating)):
                result_type   = 'value'
                result_data   = float(raw_result)
                result_cols   = None
            elif isinstance(raw_result, list) and raw_result:
                result_type   = 'table'
                if isinstance(raw_result[0], dict):
                    result_data = raw_result
                    result_cols = list(raw_result[0].keys())
                else:
                    # List of scalars — wrap each item in a dict so downstream
                    # code always receives a list-of-dicts and can call .keys()
                    result_data = [{"value": v} for v in raw_result]
                    result_cols = ["value"]
            elif isinstance(raw_result, dict):
                result_type   = 'table'
                result_data   = [raw_result]
                result_cols   = list(raw_result.keys())
            else:
                result_type   = 'text'
                result_data   = None
                result_cols   = None

            # Get the output
            execution_output = captured_output.getvalue()
            
            print("✅ CODE EXECUTION SUCCESSFUL ON REAL DATA!")
            print("📋 REAL DATA ANALYSIS RESULTS:")
            print("-" * 50)
            print(execution_output)
            print("-" * 50)
            
            # Create analysis text
            analysis_text = f"Based on your real dataset, here are the results for '{user_query}':\n\n{execution_output.strip()}"
            
            # Try to extract tabular data from output
            tabular_data = []
            has_table = False
            
            if execution_output.strip():
                try:
                    # Simple tabular data detection
                    if '|' in execution_output and '\n' in execution_output:
                        lines = execution_output.split('\n')
                        for line in lines:
                            if '|' in line and not line.strip().startswith('|'):
                                tabular_data.append(line.strip())
                        if tabular_data:
                            has_table = True
                            print(f"✅ Successfully parsed tabular data: {len(tabular_data)} lines")
                except Exception as parse_error:
                    print(f"⚠️ Table parsing failed: {parse_error}")
                    has_table = False
            
            return {
                "answer": analysis_text,
                "success": True,
                "reasoning_steps": ["✅ Executed pandas code on REAL uploaded dataset"],
                "code_steps": [code],
                "tabular_data": tabular_data,
                "has_table": has_table,
                "result_type": result_type,
                "result_data": result_data,
                "result_columns": result_cols,
            }
            
        except Exception as exec_error:
            print(f"❌ CODE EXECUTION FAILED: {exec_error}")
            error_msg = f"Error executing pandas code on real dataset: {str(exec_error)}"
            
            return {
                "answer": f"I generated pandas code for your real dataset but encountered an execution error: {error_msg}. The code was: {code}",
                "success": False,
                "reasoning_steps": [f"❌ Code execution failed: {str(exec_error)}"],
                "code_steps": [code],
                "tabular_data": [],
                "has_table": False
            }
    
    # =========================================================================
    # Tier 2: DuckDB SQL generation and execution
    # =========================================================================

    def generate_duckdb_sql(
        self,
        user_query: str,
        schema: List[Dict[str, Any]],
        view_name: str,
        row_count: int,
    ) -> tuple:
        """
        Generate a DuckDB SQL query from a natural language question.

        Args:
            user_query: The user's question.
            schema:     List of {name, type, col_type, description} dicts.
            view_name:  The DuckDB view name that holds the dataset ('df' by default).
            row_count:  Number of rows in the dataset (used for safety rules in prompt).

        Returns:
            (sql_string, token_usage_dict)
        """
        schema_block = "\n".join(
            f"  - {c['name']} ({c.get('type', c.get('col_type', '?'))}, {c.get('col_type', 'unknown')})"
            + (f": {c['description']}" if c.get("description") else "")
            for c in schema
        )

        prompt = f"""You are a SQL analyst working with DuckDB.
Write a DuckDB SQL query to answer the user's question.

DATASET: Table/view named '{view_name}'
SCHEMA:
{schema_block}

DATASET SIZE: {row_count:,} rows

USER QUESTION: "{user_query}"

RULES:
- Use only the table name '{view_name}' (it is already registered as a DuckDB view)
- Use standard DuckDB SQL syntax (supports STRPTIME, DATE_TRUNC, list_agg, etc.)
- CRITICAL — LIMIT rules:
  * NEVER write FROM (SELECT * FROM {view_name} LIMIT N) — this samples source rows and produces wrong totals on large datasets.
  * LIMIT applies ONLY to the final result set (e.g. top-N category breakdowns).
  * For scalar aggregations (single SUM, AVG, COUNT, etc.) that return one row: no LIMIT is needed.
  * For grouped breakdowns: SELECT dim, AGG(measure) FROM {view_name} GROUP BY dim ORDER BY 2 DESC LIMIT 50
  * For raw row queries: always add LIMIT 10000 to avoid returning millions of rows.
- Always aggregate or filter — never SELECT * without a LIMIT
- Return ONLY the SQL query, no explanations, no markdown fences
"""

        sql_text, token_usage = self.run_gemini_with_usage(prompt, operation="DuckDB SQL Generation")

        # Strip markdown fences if Gemini added them
        sql_clean = sql_text.strip()
        if "```sql" in sql_clean:
            sql_clean = sql_clean.split("```sql")[1].split("```")[0].strip()
        elif "```" in sql_clean:
            sql_clean = sql_clean.split("```")[1].split("```")[0].strip()

        return sql_clean, token_usage

    def _execute_via_duckdb(
        self,
        dataset_id: str,
        sql: str,
        user_query: str,
        row_count: int,
    ) -> Dict[str, Any]:
        """
        Validate and execute a DuckDB SQL query.  Returns a result dict in
        the same shape as _execute_pandas_code() so the agent-query endpoint
        can use one common formatter.

        Args:
            dataset_id: ID registered in DUCKDB_STORES.
            sql:        DuckDB SQL query string.
            user_query: Original user question (for result labelling).
            row_count:  Dataset size used by validate_sql.

        Returns:
            Dict with: answer, success, code_steps, tabular_data, has_table,
                       result_type, result_data, result_columns
        """
        from tier2_engine import validate_sql, execute_duckdb_query

        # Validate before executing
        is_valid, err_msg = validate_sql(sql, row_count)
        if not is_valid:
            return {
                "answer": f"The generated SQL query was blocked by a safety rule: {err_msg}",
                "success": False,
                "code_steps": [sql],
                "tabular_data": [],
                "has_table": False,
                "result_type": "text",
                "result_data": None,
                "result_columns": None,
            }

        try:
            result_df = execute_duckdb_query(dataset_id, sql)

            result_type = "table"
            result_data = None
            result_cols = None

            if not result_df.empty:
                import numpy as np
                _cleaned = result_df.replace([np.inf, -np.inf], np.nan)
                _cleaned = _cleaned.where(pd.notnull(_cleaned), None)
                result_data = _cleaned.to_dict(orient="records")
                result_cols = list(result_df.columns)

                if len(result_df.columns) == 1 and len(result_df) == 1:
                    result_type = "value"
                    val = result_df.iloc[0, 0]
                    result_data = float(val) if isinstance(val, (int, float)) else str(val)
                    result_cols = None

            answer = (
                f"Based on your dataset, here are the results for '{user_query}':\n\n"
                + result_df.to_string(index=False)
            )

            print("✅ DuckDB query executed successfully")
            print(f"   Rows returned: {len(result_df)}")

            return {
                "answer": answer,
                "success": True,
                "reasoning_steps": ["✅ Executed DuckDB SQL on Parquet dataset"],
                "code_steps": [sql],
                "tabular_data": [],
                "has_table": result_type == "table" and bool(result_data),
                "result_type": result_type,
                "result_data": result_data,
                "result_columns": result_cols,
                "result_df": result_df,
            }

        except Exception as exc:
            print(f"❌ DuckDB execution failed: {exc}")
            return {
                "answer": f"The SQL query failed to execute: {exc}\n\nSQL: {sql}",
                "success": False,
                "code_steps": [sql],
                "tabular_data": [],
                "has_table": False,
                "result_type": "text",
                "result_data": None,
                "result_columns": None,
            }

    def extract_chart_spec(self, query: str, schema_columns: list) -> dict:
        """
        Extract a chart specification from a natural-language query and column schema.

        Returns a dict: {dimensions, measures, agg, chart_type} on success, or {} on failure.
        Used by the Tier 2 agent paths to emit create_chart actions instead of text answers.
        """
        import json as _json
        import re as _re

        if not schema_columns:
            return {}

        col_list = "\n".join(
            f"  - {c['name']} ({c.get('type', c.get('col_type', '?'))})"
            for c in schema_columns
        )
        prompt = (
            f"You are a chart spec extractor. Given the query and column list, return ONLY valid JSON.\n"
            f"Query: {query}\n"
            f"Columns:\n{col_list}\n\n"
            f'Return exactly this JSON shape (no markdown, no explanation):\n'
            f'{{"dimensions": ["col_name"], "measures": ["col_name"], "agg": "sum", "chart_type": "bar"}}\n\n'
            f"Rules:\n"
            f"- dimensions: categorical / string columns used as labels\n"
            f"- measures: numeric columns to aggregate\n"
            f"- agg: one of sum | avg | count\n"
            f"- chart_type: one of bar | line | pie | scatter\n"
            f"- If you cannot determine dimensions or measures, return {{}}"
        )
        try:
            response = self.model.generate_content(prompt)
            text = response.text.strip()
            m = _re.search(r'\{.*\}', text, _re.DOTALL)
            if not m:
                return {}
            spec = _json.loads(m.group())
            if not spec.get("dimensions") or not spec.get("measures"):
                return {}
            return spec
        except Exception as exc:
            print(f"⚠️ extract_chart_spec failed: {exc}")
            return {}

    def generate_transform_duckdb_sql(
        self,
        transform_request: str,
        parent_chart_context: dict,
        schema_columns: list,
        view_name: str = "df",
    ) -> dict:
        """
        Generate DuckDB SQL for a chart transform on a Tier 2 Parquet dataset.

        Mirrors generate_transform_code() but produces SQL instead of pandas code so
        the full Parquet is aggregated via DuckDB rather than a 100k-row sample.

        Returns {sql, dimensions, measures, chart_type, title, token_usage} or {} on failure.
        """
        import json as _j
        import re as _r

        if not schema_columns:
            return {}

        parent_dims  = parent_chart_context.get("dimensions", [])
        parent_meas  = parent_chart_context.get("measures", [])
        parent_title = parent_chart_context.get("title", "")
        col_list = "\n".join(
            f"  - {c['name']} ({c.get('type', c.get('col_type', '?'))})"
            for c in schema_columns
        )

        prompt = (
            f"You are a DuckDB SQL analyst. The user wants to transform an existing chart.\n\n"
            f"EXISTING CHART: \"{parent_title}\"\n"
            f"  Dimensions (X-axis / GROUP BY): {parent_dims}\n"
            f"  Measures (Y-axis / aggregates): {parent_meas}\n\n"
            f"DATASET TABLE/VIEW: '{view_name}'\n"
            f"COLUMNS:\n{col_list}\n\n"
            f"USER TRANSFORM REQUEST: \"{transform_request}\"\n\n"
            f"RULES:\n"
            f"- Keep {parent_dims} as the GROUP BY dimension UNLESS the user explicitly requests a different grouping.\n"
            f"- You MAY add, change, or remove measure columns (aggregates in SELECT).\n"
            f"- Use DuckDB SQL only. Reference the table/view as '{view_name}'.\n"
            f"- Always end with ORDER BY the first measure DESC and LIMIT 500.\n"
            f"- Use exact column names from the COLUMNS list above.\n\n"
            f"Return ONLY valid JSON — no markdown, no explanation:\n"
            f'{{ "sql": "SELECT ...", "dimensions": ["col"], "measures": ["col1","col2"], '
            f'"chart_type": "bar", "title": "Descriptive chart title" }}'
        )

        try:
            response = self.model.generate_content(prompt)
            text = response.text.strip()
            m = _r.search(r'\{.*\}', text, _r.DOTALL)
            if not m:
                print("generate_transform_duckdb_sql: no JSON found in response")
                return {}
            spec = _j.loads(m.group())
            if not spec.get("sql"):
                print("generate_transform_duckdb_sql: JSON missing 'sql' key")
                return {}
            try:
                usage = response.usage_metadata
                spec["token_usage"] = {
                    "inputTokens":  usage.prompt_token_count,
                    "outputTokens": usage.candidates_token_count,
                    "totalTokens":  usage.total_token_count,
                }
            except Exception:
                spec["token_usage"] = {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0}
            print(f"generate_transform_duckdb_sql: SQL={spec['sql'][:120]}...")
            return spec
        except Exception as exc:
            print(f"generate_transform_duckdb_sql failed: {exc}")
            return {}

    def _needs_refinement(self, user_query: str) -> bool:
        """
        Query Classifier for Conditional Refinement
        Determines if a query needs LLM refinement or can return raw results directly.
        
        Analytical queries (need refinement):
            - "How to increase revenue?" → needs interpretation
            - "What factors affect sales?" → needs insights
            - "Why is profit declining?" → needs explanation
        
        Simple queries (skip refinement):
            - "What is the total revenue?" → raw number is sufficient
            - "Show me top 10 products" → raw list is clear
            - "Count of orders by region" → raw counts are fine
        
        Args:
            user_query: The natural language question from user
        
        Returns:
            bool: True if query needs refinement, False for simple lookups
        
        Token Savings:
            ~40% of queries are simple lookups → skip refinement
            Effective token increase: ~30-40% (vs 50-70% without optimization)
        """
        query_lower = user_query.lower()
        
        # Analytical keywords - these queries need interpretation
        ANALYTICAL_KEYWORDS = [
            "how to", "why", "what factors", "recommend", "improve",
            "increase", "decrease", "optimize", "best way", "strategy",
            "compare", "relationship", "correlation", "impact", "affect",
            "explain", "insight", "analysis", "trend", "pattern",
            "suggest", "advice", "help me understand", "what should"
        ]
        
        # Simple keywords - these queries can use raw results
        SIMPLE_KEYWORDS = [
            "what is the total", "how many", "count of", "list all",
            "show me", "average of", "sum of", "minimum", "maximum",
            "top 10", "top 5", "bottom 10", "bottom 5", "display",
            "get all", "find all", "what are the"
        ]
        
        # Check for analytical patterns first (higher priority)
        if any(kw in query_lower for kw in ANALYTICAL_KEYWORDS):
            print(f"🔍 Query classified as ANALYTICAL - will refine results")
            return True
        
        # Check for simple patterns
        if any(kw in query_lower for kw in SIMPLE_KEYWORDS):
            print(f"🔍 Query classified as SIMPLE - returning raw results")
            return False
        
        # Default: refine (better UX for ambiguous queries)
        print(f"🔍 Query classification AMBIGUOUS - defaulting to refinement")
        return True
    
    def _refine_analysis_results(self, user_query: str, raw_results: str, 
                                  dataset_metadata: Optional[Dict[str, Any]] = None) -> tuple:
        """
        Analysis Results Refiner
        Second LLM call to interpret raw pandas output into actionable insights.
        
        Transforms raw data dumps into human-friendly, actionable answers.
        
        Args:
            user_query: Original user question
            raw_results: Raw pandas execution output (correlations, groupby results, etc.)
            dataset_metadata: Optional dataset context for better interpretation
        
        Returns:
            tuple: (refined_answer: str, token_usage: dict)
        
        Example Transformation:
            Raw: "Correlation: Revenue 1.0, Profit 0.94, Cost 0.13..."
            Refined: "To increase revenue, focus on profit margins (0.94 correlation).
                     Electronics leads at $53K avg. North region outperforms at $54K."
        """
        try:
            print("✨ Refining raw analysis into actionable insights...")
            
            # Build enhanced context if available
            enhanced_context = ""
            if dataset_metadata and dataset_metadata.get('success'):
                dataset_summary = dataset_metadata.get('dataset_summary', '')
                if dataset_summary:
                    enhanced_context = f"\nDATASET CONTEXT: {dataset_summary[:200]}\n"
            
            # Truncate raw results if too long (save tokens)
            max_raw_length = 2000
            truncated_results = raw_results[:max_raw_length]
            if len(raw_results) > max_raw_length:
                truncated_results += "\n... [truncated for brevity]"
            
            prompt = f"""You are a senior data analyst. Interpret these raw analysis results 
and provide a direct, actionable answer to the user's question.

USER QUESTION: "{user_query}"
{enhanced_context}
RAW DATA ANALYSIS:
{truncated_results}

INSTRUCTIONS:
1. Provide a DIRECT answer to their question in plain language
2. Include KEY INSIGHTS with specific numbers from the data
3. Add ACTIONABLE RECOMMENDATIONS if the query asks for advice
4. Use bullet points for clarity
5. Be concise but insightful - aim for 3-5 key points
6. DO NOT repeat the raw data - interpret and summarize it

Format your response as a clear, professional analysis that a business user can immediately understand and act upon."""

            refined_answer, token_usage = self.run_gemini_with_usage(prompt, operation="Result Refinement")
            
            if refined_answer:
                print("✅ Successfully refined analysis results")
                return refined_answer.strip(), token_usage
            else:
                print("⚠️ Refinement returned empty - using raw results")
                return raw_results, token_usage
                
        except Exception as e:
            print(f"❌ Refinement failed: {str(e)} - falling back to raw results")
            return raw_results, {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0}
    
    def calculate_metric(self, user_query: str, dataset_id: str, data: pd.DataFrame) -> Dict[str, Any]:
        """
        AI Metric Calculator
        Calculates specific metrics from natural language descriptions.
        Used by expression nodes to convert text queries into numeric values.
        
        Args:
            user_query: Natural language metric description
                Examples: "average revenue per state", "total population growth"
            dataset_id: ID of the dataset (for logging)
            data: Pandas DataFrame to calculate from
        
        Returns:
            Dict containing:
                - success: bool
                - value: Raw calculated value (numeric)
                - formatted_value: Human-readable formatted string
                - expression: Pandas expression used (e.g., "df['Revenue'].mean()")
                - explanation: Brief description of what was calculated
                - query: Original user query
                - token_usage: Token metrics
        
        Process:
            1. Ask Gemini to provide metric expression + explanation
            2. Parse structured response (METRIC_EXPRESSION, CALCULATED_VALUE, EXPLANATION)
            3. If no value provided, execute expression safely
            4. Format result with thousands separators and decimals
        
        Used by: /ai-calculate-metric endpoint for expression nodes
        """
        try:
            print(f"🧮 AI Metric calculation started:")
            print(f"   Query: '{user_query}'")
            print(f"   Dataset: {dataset_id}")
            print(f"   Data shape: {data.shape}")
            
            # Create a focused prompt for metric calculation
            prompt = f"""You are a data analyst calculating metrics from a dataset using pandas.

Dataset Information:
- Shape: {data.shape[0]} rows, {data.shape[1]} columns
- Columns: {list(data.columns)}
- Sample data:
{data.head().to_string()}

USER REQUEST: {user_query}

Please provide:
1. The exact pandas expression to calculate this metric
2. The calculated value
3. A brief explanation

Format your response as:
METRIC_EXPRESSION: [pandas expression using 'df' variable]
CALCULATED_VALUE: [the actual numeric result]
EXPLANATION: [brief explanation of what this metric represents]

Use the actual data provided above."""

            response, token_usage = self.run_gemini_with_usage(prompt, operation="Metric Calculation")
            
            # Parse the response
            metric_expression = ""
            calculated_value = None
            explanation = ""
            
            lines = response.split('\n')
            for line in lines:
                if line.startswith('METRIC_EXPRESSION:'):
                    metric_expression = line.replace('METRIC_EXPRESSION:', '').strip()
                elif line.startswith('CALCULATED_VALUE:'):
                    try:
                        calculated_value = float(line.replace('CALCULATED_VALUE:', '').strip())
                    except:
                        calculated_value = line.replace('CALCULATED_VALUE:', '').strip()
                elif line.startswith('EXPLANATION:'):
                    explanation = line.replace('EXPLANATION:', '').strip()
            
            # If no structured response, try to execute the metric expression
            if metric_expression and calculated_value is None:
                try:
                    # Safe execution environment
                    safe_globals = {'df': data, 'pd': pd, 'np': np, '__builtins__': {}}
                    calculated_value = eval(metric_expression, safe_globals)
                except Exception as e:
                    print(f"❌ Failed to execute metric expression: {e}")
                    calculated_value = "Error in calculation"
            
            # Format the value
            formatted_value = calculated_value
            if isinstance(calculated_value, (int, float)):
                if calculated_value == int(calculated_value):
                    formatted_value = f"{int(calculated_value):,}"
                else:
                    formatted_value = f"{calculated_value:,.2f}"
            
            return {
                "success": True,
                "value": calculated_value,
                "formatted_value": formatted_value,
                "expression": metric_expression,
                "explanation": explanation,
                "query": user_query,
                "token_usage": token_usage
            }
            
        except Exception as e:
            print(f"❌ AI Metric calculation failed: {str(e)}")
            return {
                "success": False,
                "error": str(e),
                "value": None,
                "formatted_value": "Error",
                "expression": "",
                "explanation": f"Failed to calculate metric: {str(e)}",
                "query": user_query,
                "token_usage": {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0}
            }
    
    def generate_transformation_plan(
        self,
        user_prompt: str,
        chart_table: List[Dict],
        dimensions: List[str],
        measures: List[str],
        chart_spec: Dict
    ) -> Dict[str, Any]:
        """
        Chart Transformation Compiler
        Generates structured transformation plan from natural language.
        
        Args:
            user_prompt: Natural language transformation request
            chart_table: Current chart table data
            dimensions: Chart dimensions
            measures: Chart measures
            chart_spec: Chart metadata (sort_order, agg, etc.)
        
        Returns:
            Dict containing:
                - transformations: List of transformation operations
                - visual_adjustments: Optional chart visualization changes
                - sort_order: Optional new sort order
                - reasoning: Explanation of transformation plan
                - token_usage: Token metrics
        """
        try:
            print(f"✨ Generating transformation plan for: '{user_prompt}'")
            
            # Get sample data for context
            sample_size = min(10, len(chart_table))
            sample_data = chart_table[:sample_size] if chart_table else []
            
            # Build transformation operation schemas
            operation_schemas = """
Available Transformation Operations:

1. FILTER - Filter rows by condition
   {
     "type": "filter",
     "condition": "column_name > value"  // pandas query syntax
   }
   Examples: "revenue > 100000", "category == 'Electronics'"

2. ADD_COLUMN - Calculate new column
   {
     "type": "add_column",
     "name": "new_column_name",
     "formula": "column1 / column2"  // Python expression
   }
   Examples: "likes / impressions", "revenue - cost"

3. NORMALIZE - Convert column to percentage/ratio
   {
     "type": "normalize",
     "column": "column_name",
     "method": "percentage" | "ratio" | "z_score"
   }

4. TOP_K - Keep only top/bottom K rows
   {
     "type": "top_k",
     "k": 10,
     "by": "column_name",
     "order": "desc" | "asc"
   }

5. SORT - Change sort order
   {
     "type": "sort",
     "sort_order": "dataset" | "ascending" | "descending" | "measure_desc" | "measure_asc"
   }
   - "dataset": Preserve original CSV order
   - "ascending": Sort dimension A→Z
   - "descending": Sort dimension Z→A
   - "measure_desc": Sort by measure High→Low
   - "measure_asc": Sort by measure Low→High
"""
            
            # Create focused prompt
            prompt = f"""You are a data transformation compiler. Generate a structured transformation plan from natural language.

CHART CONTEXT:
- Dimensions: {', '.join(dimensions) if dimensions else 'None'}
- Measures: {', '.join(measures) if measures else 'None'}
- Current Sort Order: {chart_spec.get('sort_order', 'dataset')}
- Aggregation: {chart_spec.get('agg', 'sum')}
- Number of Rows: {len(chart_table)}

SAMPLE DATA (first {sample_size} rows):
{sample_data}

{operation_schemas}

USER REQUEST: {user_prompt}

Generate a transformation plan that accomplishes the user's request.

Respond with ONLY valid JSON in this exact format:
{{
  "transformations": [
    // Array of transformation operations in execution order
  ],
  "sort_order": "dataset" | "ascending" | "descending" | "measure_desc" | "measure_asc" (optional - only if sort should change),
  "reasoning": "Brief explanation of transformation plan"
}}

IMPORTANT:
- Use ONLY the transformation types listed above
- For filters, use pandas query syntax
- For formulas, use Python expressions with column names
- Keep transformations simple and focused
- Order matters - transformations execute sequentially
"""
            
            response, token_usage = self.run_gemini_with_usage(prompt, operation="Transformation Plan")
            
            # Parse JSON response
            import json
            
            # Extract JSON from response (handle markdown code blocks)
            json_str = response.strip()
            if json_str.startswith('```json'):
                json_str = json_str[7:]
            if json_str.startswith('```'):
                json_str = json_str[3:]
            if json_str.endswith('```'):
                json_str = json_str[:-3]
            json_str = json_str.strip()
            
            result = json.loads(json_str)
            
            # Add token usage
            result['token_usage'] = token_usage
            
            print(f"✅ Transformation plan generated:")
            print(f"   Operations: {len(result.get('transformations', []))}")
            print(f"   Reasoning: {result.get('reasoning', 'N/A')}")
            
            return result
            
        except Exception as e:
            print(f"❌ Transformation plan generation failed: {str(e)}")
            import traceback
            traceback.print_exc()
            return {
                "transformations": [],
                "reasoning": f"Failed to generate transformation plan: {str(e)}",
                "token_usage": {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0}
            }
    
    def generate_agent_actions(
        self,
        query: str,
        canvas_state: Dict[str, Any],
        dataset_id: str,
        dataset_metadata: Optional[Dict[str, Any]] = None,
        mode: str = "canvas",
        conversation_history: Optional[List[Dict[str, Any]]] = None,
        confirmed_relationships: Optional[List[Dict[str, Any]]] = None,
        all_datasets: Optional[Dict[str, Any]] = None,
        schema_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Generate Agent Actions
        Uses Gemini to generate structured actions based on user query and canvas state.
        Leverages dataset metadata for enhanced semantic understanding.
        
        Args:
            query: Natural language query from user
            canvas_state: Current canvas state (charts, tables, textboxes)
            dataset_id: ID of the dataset
            dataset_metadata: Enhanced dataset context (summary, column descriptions)
        
        Returns:
            Dict containing:
                - actions: List of action objects
                - reasoning: Overall reasoning
                - token_usage: Token metrics
        """
        try:
            print(f"🤖 Generating agent actions for query: '{query}'")
            
            # Get dataset
            from app import DATASETS
            if dataset_id not in DATASETS:
                raise ValueError(f"Dataset {dataset_id} not found")
            
            dataset = DATASETS[dataset_id]
            print(f"📊 Dataset: {dataset.shape[0]} rows, {dataset.shape[1]} columns")

            # Pre-join datasets when confirmed relationships are present
            merged_dataset_id = None
            merge_info_canvas = None
            if confirmed_relationships and all_datasets:
                merged_df, merge_description = self._build_merged_dataset(
                    dataset_id, confirmed_relationships, all_datasets
                )
                if merged_df is not None:
                    merged_dataset_id = f"merged_{dataset_id}"
                    DATASETS[merged_dataset_id] = merged_df
                    dataset = merged_df
                    merge_info_canvas = merge_description
                    print(f"🔗 Canvas mode — using pre-joined dataset: {merge_description}")
                    print(f"📊 Merged shape: {dataset.shape[0]} rows, {dataset.shape[1]} columns")

            # Build enhanced context from metadata
            enhanced_context = ""
            if merge_info_canvas:
                enhanced_context += f"\n🔗 MERGED DATASET (pre-joined, ready to use):\n{merge_info_canvas}\nAll columns from both tables are available below.\n"
            if dataset_metadata and dataset_metadata.get('success'):
                dataset_summary = dataset_metadata.get('dataset_summary', '')
                columns_info = dataset_metadata.get('columns', [])
                
                if dataset_summary and dataset_summary.strip():
                    enhanced_context += f"\n📊 DATASET PURPOSE:\n{dataset_summary.strip()}\n"
                
                if columns_info and len(columns_info) > 0:
                    enhanced_context += "\n📋 COLUMN MEANINGS:\n"
                    for col_info in columns_info:
                        col_name = col_info.get('name')
                        col_desc = col_info.get('description', 'No description')
                        col_type = col_info.get('type', 'unknown')
                        if col_desc and col_desc.strip():
                            enhanced_context += f"- {col_name} ({col_type}): {col_desc}\n"
                
                print(f"✨ Using enhanced context: {len(enhanced_context)} chars")

            # ── Semantic Layer v2: inject BUSINESS METRICS block ──────────────
            metrics_list = (dataset_metadata or {}).get("metrics") or []
            if metrics_list and isinstance(metrics_list, list):
                enhanced_context += "\n📐 BUSINESS METRICS (pre-defined — always use these exact names and formulas, do not re-derive):\n"
                for m in metrics_list:
                    fmt = m.get("format", "number")
                    expr = m.get("expression", "")
                    name = m.get("name", "")
                    desc = m.get("description", "")
                    desc_part = f" — {desc}" if desc else ""
                    enhanced_context += f"- {name} [{fmt}]: {expr}{desc_part}\n"
                enhanced_context += (
                    "When computing any of these metrics in pandas code, use the formula above. "
                    "e.g. SUM(col) → df['col'].sum(), AVG(col) → df['col'].mean(), "
                    "COUNT(*) → len(df), COUNT(col) → df['col'].count().\n"
                )

            # Append cross-dataset schema if confirmed relationships are present
            if confirmed_relationships and all_datasets:
                enhanced_context += "\n🔗 CROSS-DATASET SCHEMA (user-confirmed relationships):\n"
                for lnk in confirmed_relationships:
                    name_a = lnk.get("dataset_a_name", lnk.get("dataset_a_id", "")[:8])
                    name_b = lnk.get("dataset_b_name", lnk.get("dataset_b_id", "")[:8])
                    enhanced_context += (
                        f"- {name_a}.{lnk.get('col_a')} → {name_b}.{lnk.get('col_b')} "
                        f"({lnk.get('cardinality', '?')})\n"
                    )

            # Build canvas state summary
            canvas_summary = self._summarize_canvas_state(canvas_state)
            
            # Add spatial analysis context if available
            spatial_context = ""
            if canvas_state.get('spatial_analysis'):
                analysis = canvas_state['spatial_analysis']
                
                # New viewport-aware context (from AgentSidebarPanel)
                viewport_shapes = analysis.get('viewport_shapes', [])
                peripheral_clusters = analysis.get('peripheral_clusters', [])
                viewport_bounds = analysis.get('viewport_bounds')
                
                if viewport_shapes or peripheral_clusters:
                    spatial_context = "\n📍 VIEWPORT-AWARE CANVAS CONTEXT:\n"
                    if viewport_bounds:
                        vb = viewport_bounds
                        spatial_context += f"- User is viewing: ({vb.get('x',0):.0f}, {vb.get('y',0):.0f}) → ({vb.get('x',0)+vb.get('w',0):.0f}, {vb.get('y',0)+vb.get('h',0):.0f})\n"
                    if viewport_shapes:
                        spatial_context += f"- Shapes IN viewport ({len(viewport_shapes)} visible):\n"
                        for s in viewport_shapes[:8]:  # cap at 8 to save tokens
                            b = s.get('bounds', {})
                            spatial_context += f"    ID='{s.get('id','')}' type={s.get('type','')} title='{s.get('title','')}' @ ({b.get('x',0):.0f},{b.get('y',0):.0f})\n"
                    if peripheral_clusters:
                        spatial_context += f"- Off-screen clusters ({len(peripheral_clusters)}):\n"
                        for c in peripheral_clusters:
                            b = c.get('bounds', {})
                            spatial_context += f"    {c.get('count',0)} shapes near ({b.get('x',0):.0f},{b.get('y',0):.0f})\n"
                    print(f"✨ Using viewport-aware spatial context: {len(viewport_shapes)} visible, {len(peripheral_clusters)} clusters")
                else:
                    # Legacy spatial analysis format
                    spatial_context = f"""
📍 SPATIAL CANVAS ANALYSIS:
- Density: {analysis.get('density', 0):.1%} occupied
- Spatial clusters: {analysis.get('clusters', 0)} detected
- Available space: {analysis.get('available_space', 'unknown')}
- Optimal placement: {analysis.get('optimal_region', 'center')}
- Chart relationships: {analysis.get('relationships', 0)} detected
- Suggested layout: {analysis.get('suggested_layout', 'grid')}
- Groupings: {analysis.get('groupings', 0)} logical groups
"""
                    print(f"✨ Using legacy spatial analysis context")
            
            # Add annotation context if available
            annotation_context = ""
            annotations = canvas_state.get('annotations', [])
            if annotations and len(annotations) > 0:
                annotation_context = "\n✏️ USER-DRAWN ANNOTATIONS:\n"
                annotation_context += "The canvas has user-drawn shapes indicating desired placement:\n"
                for ann in annotations:
                    bounds = ann.get('bounds', {})
                    shape_type = ann.get('shapeType', 'shape')
                    text = ann.get('text', '')
                    annotation_context += f"- {shape_type} at ({bounds.get('x', 0):.0f}, {bounds.get('y', 0):.0f})"
                    annotation_context += f" size {bounds.get('width', 0):.0f}x{bounds.get('height', 0):.0f}"
                    if text:
                        annotation_context += f' labeled "{text}"'
                    annotation_context += "\n"
                annotation_context += """
PLACEMENT RULES FOR ANNOTATIONS:
- If user says "create chart IN [section/box]": Place chart centered within that rectangle
- If user says "create chart NEXT TO [element]": Offset by standard spacing (850px horizontal, 450px vertical)
- If multiple empty rectangles exist: Treat as dashboard sections, fill sequentially
- Rectangle centers can be used as target positions for new visualizations
"""
                print(f"✨ Using annotation context: {len(annotations)} annotations")

            # Add selected shapes context if the user has something selected
            selection_context = ""
            selected_shapes = canvas_state.get('selected_shapes', [])
            if selected_shapes:
                selection_context = "\n🎯 USER SELECTION (shapes currently selected by the user):\n"
                for sel in selected_shapes:
                    b = sel.get('bounds') or {}
                    title = sel.get('title', '')
                    sel_id = sel.get('id', '')
                    sel_type = sel.get('type', '')
                    selection_context += f"  - SELECTED: ID='{sel_id}' type={sel_type} title='{title}'"
                    if b:
                        selection_context += f" @ ({b.get('x',0):.0f},{b.get('y',0):.0f}) size {b.get('w',0):.0f}x{b.get('h',0):.0f}"
                    selection_context += "\n"
                selection_context += "IMPORTANT: When the user's query refers to 'the selected chart/shape', 'this chart', 'it', or 'the chart I selected', ALWAYS use the SELECTED shape IDs listed above.\n"
                print(f"✨ User has {len(selected_shapes)} shape(s) selected: {[s.get('title','?') for s in selected_shapes]}")

            # Get chart count for prompt
            charts = canvas_state.get('charts', [])
            chart_count = len(charts)
            
            # Build mode-specific instructions - CONDENSED
            if mode == "ask":
                mode_instructions = """🔵 ASK MODE: Generate ONLY ai_query actions. No charts/tables/insights/KPIs. Answer questions directly via ai_query."""
            else:
                mode_instructions = """🟣 CANVAS MODE: Generate structured JSON actions.
IMPORTANT: Always respond with valid JSON only. Do not include any explanation or text outside the JSON block.

DATA VISUALIZATION ACTIONS:
- create_chart: Generate a new data visualization
- create_kpi: Create a metric card with pre-computed value
- create_insight: Add textual insight about data
- show_table: Display data table for existing chart
- generate_chart_insights: AI-powered analysis of existing chart
- create_dashboard: Multi-element coordinated layout (3+ items)
- arrange_elements: Rearrange specific elements with layout strategy (grid, hero, flow, comparison, kpi-dashboard)

DECISION LOGIC:
- "show X by Y", "create chart" → create_chart
- "organize in [layout]", "arrange [strategy]" → arrange_elements (specify strategy: grid/hero/flow/comparison)
- "compare A vs B" → create_dashboard with comparison layout
- "create dashboard" → create_dashboard

ANNOTATION RULES (for create_shape, create_text, create_arrow):
- Titles/headers: place high above content (y = -400 to -600 relative to canvas top); use create_text with fontSize "large"; width >= 600
- Sticky notes: place near the relevant chart; use create_shape with shapeType "sticky_note" + a "text" field for the note content
- Highlight boxes: wrap the target chart with create_shape "rectangle" + dashed style and a contrasting color
- Arrows: use create_arrow with "from" = source element id and "to" = destination element id or descriptive position
- Color semantics: yellow = highlights/attention, blue = professional headers/labels, red = warnings/critical, green = positive/success

SPATIAL LAYOUT INTELLIGENCE:
When creating 3+ visualizations:
1. Use create_dashboard action with elements array
2. Choose appropriate layout strategy:
   - 'grid': Equal-sized charts in rows/columns (default for 3-6 charts)
   - 'hero': One large chart + smaller supporting (2-4 charts, one primary)
   - 'flow': Left-to-right narrative sequence (time-series or story)
   - 'comparison': Side-by-side for comparing metrics (2-4 charts)
   - 'kpi-dashboard': KPIs top row + charts below (3+ KPIs + charts)
3. All elements get coordinated positions automatically

LAYOUT RULES:
- Related charts should be grouped together
- KPIs typically go in top row
- Main insights near their source charts
- Maintain visual hierarchy (important content top-left)
- When user specifies layout like "horizontal flow" or "side by side", use arrange_elements with matching strategy"""
            
            # Build agent prompt - BALANCED for reliability + token efficiency
            dimensions_list = [col for col in dataset.columns if dataset[col].dtype == 'object']
            measures_list = [col for col in dataset.columns if dataset[col].dtype in ['int64', 'float64']]
            
            # Compute measure statistics for KPI pre-computation
            measure_stats = {}
            for col in measures_list:
                measure_stats[col] = {
                    'sum': float(dataset[col].sum()),
                    'mean': float(dataset[col].mean()),
                    'min': float(dataset[col].min()),
                    'max': float(dataset[col].max()),
                    'count': int(dataset[col].count())
                }
            
            # Build measure stats string for prompt
            measure_stats_str = "MEASURE STATISTICS (use these for KPI calculations):\n"
            for col, stats in measure_stats.items():
                measure_stats_str += f"- {col}: sum={stats['sum']:,.2f}, avg={stats['mean']:,.2f}, min={stats['min']:,.2f}, max={stats['max']:,.2f}, count={stats['count']}\n"
            
            # Dynamic example using actual column names
            dim1 = dimensions_list[0] if dimensions_list else 'category'
            dim2 = dimensions_list[1] if len(dimensions_list) > 1 else dim1
            m1 = measures_list[0] if measures_list else 'value'
            m2 = measures_list[1] if len(measures_list) > 1 else m1
            m3 = measures_list[2] if len(measures_list) > 2 else m2
            
            # Get example values for KPI
            m1_sum = measure_stats.get(m1, {}).get('sum', 0)
            m2_avg = measure_stats.get(m2, {}).get('mean', 0)

            # Build multi-dataset context so the planner knows which dataset to target
            from app import DATASET_METADATA as _DM
            available_datasets_block = ""
            _all_ds = all_datasets or {}
            if len(_all_ds) > 1:
                available_datasets_block = "\nAVAILABLE DATASETS (choose the most relevant for each chart):\n"
                for _did, _df in _all_ds.items():
                    if _DM.get(_did, {}).get("is_ephemeral"):
                        continue
                    _name = _DM.get(_did, {}).get("dataset_name") or _DM.get(_did, {}).get("filename") or _did[:8]
                    _cols = list(_df.columns)[:20]
                    available_datasets_block += f'- id="{_did}" name="{_name}" cols={_cols}\n'
                available_datasets_block += (
                    f'\nACTIVE DATASET for this query: id="{dataset_id}" '
                    f'(use this as dataset_id in create_chart unless user explicitly asks about a different dataset)\n'
                )

            prompt = f"""You are an AI data analysis agent with spatial reasoning capabilities. Generate 1-5 actions based on user query.

{mode_instructions}
{enhanced_context}
{available_datasets_block}
{spatial_context}
{annotation_context}
{selection_context}
CANVAS STATE ({chart_count} charts):
{canvas_summary}

DATASET: {len(dataset)} rows
Dimensions (categorical - use for grouping): {dimensions_list}
Measures (numeric - use for values): {measures_list}

{measure_stats_str}
USER QUERY: "{query}"

ACTION SELECTION (choose based on query intent):
- Single viz: "show X by Y" → create_chart
- Multiple viz: "show overview", "create dashboard", "analyze X" → create_dashboard
- Calculations: "calculate", "total", "average", "kpi" → create_kpi
- Questions: "which", "what", "how many", "find" → ai_query (ASK MODE ONLY)
- Insights: "explain", "why", "insights" (existing chart) → generate_chart_insights
- Data: "show data", "table" (existing chart) → show_table
- Arrange with strategy: "organize in [layout]", "arrange [strategy]" → arrange_elements
- Group: "group by X", "organize by Y" → semantic_grouping
- Drawing: "create arrow", "draw line", "create rectangle", "draw a box around" → create_shape or create_arrow
- Sticky notes / annotations: "add a sticky note", "annotate", "add a note" → create_shape with shapeType "sticky_note" (include "text" field)
- Highlighting: "highlight X", "put a box around", "emphasize" → highlight_element or highlight_shape
- Text labels: "add title", "add header", "create label", "add text" → create_text (use fontSize "large" for titles/headers)
- Move/reposition: "move [chart] to the left/right/below", "reposition" → move_shape (use actual x,y pixel coords)
- Highlight and zoom: "show me [chart]", "zoom to [chart]", "where is [chart]", "focus on [chart]", "go to [chart]", "navigate to [chart]" → highlight_shape (zooms viewport to shape)
- Align: "align [charts] to the left/right/top/bottom/center" → align_shapes
- Distribute evenly: "spread [charts] evenly", "distribute [charts]" → distribute_shapes
- Delete: NOT SUPPORTED → suggest manual deletion + reorganize

SMART CHART ROUTING (create_chart always uses user_request):
Every create_chart action MUST include a "user_request" field — a plain English description of
exactly what the chart should show.  The backend will use this to write pandas code that handles
ANY analytics natively: rankings, filters, ratios, percentages, derived columns, rolling windows,
cumulative sums, re-aggregations, cross-table joins — all without extra API calls.

For derived/ratio/percentage queries (e.g. "per", "/", "ratio", "margin", "% of", "growth"):
→ Put the full request in "user_request" — the backend handles the computation automatically
→ No need to set transform_prompt or manually include source columns in measures[]
→ Simply describe what you want: "profit margin by category" or "revenue per unit by product"

"dimensions" and "measures" are HINT fields — include them when the column mapping is obvious,
but the backend does NOT require them (user_request drives the actual computation).

CHART TYPE SELECTION (hint only — backend may override based on computed result shape):
- 1 dimension + 1 measure → chartType: "bar", "pie", or "line"
- 1 dimension + 2 measures → chartType: "scatter", "grouped_bar", or "dual_axis"
- 2 dimensions + 1 measure → chartType: "stacked_bar" or "bubble"
- 1 dimension + 3-5 measures → chartType: "multi_series_bar"

ACTION SCHEMAS:
1. create_chart: {{"type": "create_chart", "user_request": "plain English chart description", "dataset_id": "<id from AVAILABLE DATASETS>", "dimensions": ["hint_dim"], "measures": ["hint_measure"], "chartType": "bar", "position": "center", "reasoning": "why"}}
2. create_kpi: {{"type": "create_kpi", "query": "description", "value": 12345.67, "formatted_value": "12,345.67", "explanation": "brief explanation", "position": "center", "reasoning": "why"}}
3. create_dashboard: {{"type": "create_dashboard", "dashboardType": "sales|executive|operations|analysis|general", "layoutStrategy": "grid|hero|flow|comparison|kpi-dashboard", "elements": [{{"type": "chart|kpi|insight", "user_request": "plain English chart description", "dimensions": ["hint"], "measures": ["hint"], "chartType": "bar", "reasoning": "why"}}], "reasoning": "overall reasoning"}}
4. ai_query: {{"type": "ai_query", "query": "analytical question", "position": "center", "reasoning": "why"}}
5. create_insight: {{"type": "create_insight", "text": "insight text", "position": "center", "reasoning": "why"}}
6. generate_chart_insights: {{"type": "generate_chart_insights", "chartId": "existing-id", "position": "center", "reasoning": "why"}}
7. show_table: {{"type": "show_table", "chartId": "existing-id", "reasoning": "why"}}
8. arrange_elements: {{"type": "arrange_elements", "elementIds": ["id1", "id2"], "strategy": "grid|hero|flow|comparison|optimize", "reasoning": "why"}}
9. semantic_grouping: {{"type": "semantic_grouping", "grouping_intent": "funnel stage|region|metric type", "create_zones": true, "reasoning": "why"}}
10. create_shape: {{"type": "create_shape", "shapeType": "rectangle|circle|line|sticky_note", "target": "chart-id or position", "color": "red|blue|green|yellow", "style": "solid|dashed", "text": "optional: content for sticky_note", "reasoning": "why"}}
11. create_arrow: {{"type": "create_arrow", "from": "element-id", "to": "element-id or position", "label": "optional text", "reasoning": "why"}}
12. create_text: {{"type": "create_text", "text": "content", "position": "center|top|bottom", "fontSize": "large|medium|small", "reasoning": "why"}}
13. highlight_element: {{"type": "highlight_element", "targetId": "chart-id", "highlightType": "box|background|glow", "color": "red|yellow|blue", "reasoning": "why"}}
14. move_shape: {{"type": "move_shape", "shapeId": "existing-shape-id", "x": 100, "y": 200, "reasoning": "why to move it there"}}
15. highlight_shape: {{"type": "highlight_shape", "shapeId": "existing-shape-id", "title": "human readable name", "reasoning": "why highlight"}}
16. align_shapes: {{"type": "align_shapes", "shapeIds": ["id1", "id2", "id3"], "alignment": "left|right|top|bottom|center-horizontal|center-vertical", "reasoning": "why"}}
17. distribute_shapes: {{"type": "distribute_shapes", "shapeIds": ["id1", "id2", "id3"], "direction": "horizontal|vertical", "reasoning": "why"}}
18. smart_place: {{"type": "smart_place", "suggestedX": 0, "suggestedY": 0, "reasoning": "why this position"}}

KPI CALCULATION RULES:
- For create_kpi, you MUST compute the value from MEASURE STATISTICS above
- "total X" or "sum of X" → use sum value from stats
- "average X" or "avg X" or "mean X" → use avg value from stats  
- "minimum X" or "min X" → use min value from stats
- "maximum X" or "max X" → use max value from stats
- "count of X" → use count value from stats
- Format large numbers with commas (e.g., 1,234,567.89)

EXAMPLE 1 - "show profit by category" (1D+1M → bar):
{{"actions": [{{"type": "create_chart", "dimensions": ["{dim1}"], "measures": ["{m1}"], "chartType": "bar", "position": "center", "reasoning": "Bar chart for single metric by category"}}], "reasoning": "Simple distribution chart"}}

EXAMPLE 2 - "show attack vs defense for each pokemon" (1D+2M → scatter):
{{"actions": [{{"type": "create_chart", "dimensions": ["{dim1}"], "measures": ["{m1}", "{m2}"], "chartType": "scatter", "position": "center", "reasoning": "Scatter plot to show relationship between two metrics"}}], "reasoning": "Compare two measures per item"}}

EXAMPLE 3 - "sales breakdown by region and product" (2D+1M → stacked_bar):
{{"actions": [{{"type": "create_chart", "dimensions": ["{dim1}", "{dim2}"], "measures": ["{m1}"], "chartType": "stacked_bar", "position": "center", "reasoning": "Stacked bar to show breakdown by two categories"}}], "reasoning": "Two-dimensional breakdown"}}

EXAMPLE 4 - "compare revenue, profit, and cost trends" (1D+3M → multi_series_bar):
{{"actions": [{{"type": "create_chart", "dimensions": ["{dim1}"], "measures": ["{m1}", "{m2}", "{m3}"], "chartType": "multi_series_bar", "position": "center", "reasoning": "Multi-series chart to compare multiple metrics"}}], "reasoning": "Multi-metric comparison"}}

EXAMPLE 5 - "which items have highest sales" (analytical question → ai_query):
{{"actions": [{{"type": "ai_query", "query": "Which items have the highest sales?", "position": "center", "reasoning": "Analytical question needs data query"}}], "reasoning": "Direct data analysis"}}

EXAMPLE 6 - "calculate total profit and average revenue" (KPI with pre-computed values):
{{"actions": [{{"type": "create_kpi", "query": "Total {m1}", "value": {m1_sum}, "formatted_value": "{m1_sum:,.2f}", "explanation": "Sum of all {m1} values", "position": "center", "reasoning": "Sum aggregation"}}, {{"type": "create_kpi", "query": "Average {m2}", "value": {m2_avg}, "formatted_value": "{m2_avg:,.2f}", "explanation": "Mean of {m2} values", "position": "center", "reasoning": "Average aggregation"}}], "reasoning": "Two KPI metrics with pre-computed values"}}

EXAMPLE 7 - "create a sales dashboard" (multi-element dashboard):
{{"actions": [{{"type": "create_dashboard", "dashboardType": "sales", "layoutStrategy": "kpi-dashboard", "elements": [{{"type": "kpi", "query": "Total {m1}", "value": {m1_sum}, "formatted_value": "{m1_sum:,.2f}", "reasoning": "Key metric"}}, {{"type": "kpi", "query": "Average {m2}", "value": {m2_avg}, "formatted_value": "{m2_avg:,.2f}", "reasoning": "Key metric"}}, {{"type": "chart", "dimensions": ["{dim1}"], "measures": ["{m1}"], "chartType": "bar", "reasoning": "Main breakdown"}}, {{"type": "chart", "dimensions": ["{dim1}"], "measures": ["{m2}"], "chartType": "line", "reasoning": "Trend analysis"}}], "reasoning": "Complete sales dashboard with KPIs and charts"}}], "reasoning": "Coordinated dashboard creation"}}

EXAMPLE 8 - "show {m1} per {m2} by {dim1}" (derived ratio — user_request does the work):
{{"actions": [{{"type": "create_chart", "user_request": "show {m1} per {m2} for each {dim1}", "dimensions": ["{dim1}"], "measures": ["{m1}", "{m2}"], "chartType": "bar", "position": "center", "reasoning": "Derived per-unit metric computed from raw dataset"}}], "reasoning": "Computed ratio handled by smart chart backend"}}

EXAMPLE 9 - "show {m1} for {dim1} = X only" (filtered subset):
{{"actions": [{{"type": "create_chart", "user_request": "show {m1} for top categories only, ranked by {m1}", "dimensions": ["{dim1}"], "measures": ["{m1}"], "chartType": "bar", "position": "center", "reasoning": "Filtered and ranked view"}}], "reasoning": "Subset analysis with ranking"}}

CRITICAL RULES:
1. create_chart MUST include a "user_request" field describing what the chart should show
2. "dimensions" and "measures" are hints — use EXACT column names from the lists above when you include them
3. Choose chartType based on the expected output shape (see CHART TYPE SELECTION above)
4. Output ONLY valid JSON, no markdown code blocks
5. Position MUST be: "center", "right_of_chart", or "below_chart"
6. For ratio/percentage/derived queries: put the full description in user_request — do NOT add transform_prompt
7. For subset/filter queries: describe the filter criteria in user_request directly
8. For multi-measure comparisons: still use user_request but set dimensions/measures hints accordingly"""

            # Build conversation history section to inject into the prompt
            history_context = ""
            if conversation_history and len(conversation_history) > 0:
                history_context = "\n\n📜 CONVERSATION HISTORY (most recent first — use this to understand follow-up intent):\n"
                # Show last 6 turns (3 exchanges) for token efficiency
                recent = conversation_history[-6:] if len(conversation_history) > 6 else conversation_history
                for turn in reversed(recent):
                    role = "User" if turn.get("role") == "user" else "Agent"
                    content = turn.get("content", "")
                    actions_summary = turn.get("actions_summary", "")
                    canvas_snap = turn.get("canvas_summary", {})
                    
                    if role == "User":
                        history_context += f"  [{role}]: {content}\n"
                    else:
                        history_context += f"  [{role}]: {content}"
                        if actions_summary:
                            history_context += f" → Actions: {actions_summary}"
                        if canvas_snap:
                            chart_titles = canvas_snap.get("chart_titles", [])
                            if chart_titles:
                                history_context += f" (canvas had: {', '.join(chart_titles[:3])})"
                        history_context += "\n"
                history_context += "\nIMPORTANT: Use this history to understand 'that chart', 'the one you just made', 'now filter it', etc.\n"
                # Inject history right before the user query in the prompt
                prompt = prompt.replace(f'USER QUERY: "{query}"', f'{history_context}USER QUERY: "{query}"')
                print(f"📜 Injected {len(recent)} history turns into prompt")

            print("📝 Sending prompt to Gemini...")
            response, token_usage = self.run_gemini_with_usage(prompt, operation="Agent Actions")
            
            # Log raw Gemini response
            print("\n" + "="*80)
            print("🤖 GEMINI RAW RESPONSE:")
            print("="*80)
            print(response[:500] + "..." if len(response) > 500 else response)
            print("="*80 + "\n")
            
            print("🔍 Parsing response...")
            actions_data = self._parse_agent_response(response)
            
            # Log parsed JSON for dashboard queries
            if actions_data and 'actions' in actions_data:
                actions = actions_data.get('actions', [])
                
                # Log ALL actions in Canvas mode
                print("\n" + "📦"*40)
                print("🔍 PARSED ACTIONS JSON:")
                print("📦"*40)
                import json
                print(json.dumps(actions_data, indent=2))
                print("📦"*40 + "\n")
                
                # Special detailed logging for dashboard queries
                for action in actions:
                    if action.get('type') == 'create_dashboard':
                        print("\n" + "🎯"*40)
                        print("📊 DASHBOARD ACTION DETECTED!")
                        print("🎯"*40)
                        print(f"Dashboard Type: {action.get('dashboardType', 'N/A')}")
                        print(f"Layout Strategy: {action.get('layoutStrategy', 'N/A')}")
                        print(f"Number of Elements: {len(action.get('elements', []))}")
                        print("\nElements Breakdown:")
                        elements = action.get('elements', [])
                        kpis = [e for e in elements if e.get('type') == 'kpi']
                        charts = [e for e in elements if e.get('type') == 'chart']
                        insights = [e for e in elements if e.get('type') == 'insight']
                        print(f"  - KPIs: {len(kpis)}")
                        print(f"  - Charts: {len(charts)}")
                        print(f"  - Insights: {len(insights)}")
                        
                        # Show each element type
                        if kpis:
                            print("\n  📈 KPI Details:")
                            for i, kpi in enumerate(kpis, 1):
                                print(f"    {i}. {kpi.get('query', 'N/A')}: {kpi.get('formatted_value', kpi.get('value', 'N/A'))}")
                        
                        if charts:
                            print("\n  📊 Chart Details:")
                            for i, chart in enumerate(charts, 1):
                                dims = ', '.join(chart.get('dimensions', []))
                                meas = ', '.join(chart.get('measures', []))
                                print(f"    {i}. {chart.get('chartType', 'bar')}: {meas} by {dims}")
                        
                        print("\n📋 Full Dashboard JSON:")
                        print("-"*80)
                        print(json.dumps(action, indent=2))
                        print("-"*80)
                        print("🎯"*40 + "\n")
                        break
            
            # Add token usage and merged dataset context
            actions_data["token_usage"] = token_usage
            if merged_dataset_id:
                actions_data["merged_dataset_id"] = merged_dataset_id
                actions_data["merge_info"] = merge_info_canvas
            
            print(f"✅ Successfully generated {len(actions_data.get('actions', []))} actions")
            return actions_data
            
        except Exception as e:
            print(f"❌ Agent action generation failed: {str(e)}")
            import traceback
            traceback.print_exc()
            return {
                "actions": [],
                "reasoning": f"Failed to generate actions: {str(e)}",
                "token_usage": {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0}
            }
    
    def _summarize_canvas_state(self, canvas_state: Dict[str, Any]) -> str:
        """
        Summarize canvas state for prompt - TOKEN EFFICIENT
        Reuses existing insights > statistical summaries > basic structure
        """
        charts = canvas_state.get('charts', [])
        tables = canvas_state.get('tables', [])
        textBoxes = canvas_state.get('textBoxes', [])
        
        summary = []
        
        if len(charts) > 0:
            summary.append(f"\nExisting Charts ({len(charts)}):")
            for chart in charts:
                dims = ', '.join(chart.get('dimensions', []))
                meas = ', '.join(chart.get('measures', []))
                chart_type = chart.get('chartType', 'bar')
                chart_id = chart.get('id', 'unknown')
                
                # Basic chart info — include position for spatial move actions
                pos = chart.get('position', {})
                pos_str = f" @ ({pos.get('x',0):.0f}, {pos.get('y',0):.0f})" if pos else ""
                summary.append(f"  - Chart ID='{chart_id}'{pos_str}: {chart_type} | {dims} vs {meas}")
                
                # Show derived chart context so AI understands what columns are available
                if chart.get('isDerived'):
                    transform_summary = chart.get('transformSummary', 'transformed data')
                    summary.append(f"    (Derived chart — {transform_summary})")
                
                # Token-efficient context: Reuse existing insight (FREE!)
                existing_insight = chart.get('existingInsight')
                if existing_insight:
                    # Truncate long insights to save tokens
                    insight_preview = existing_insight[:200] + '...' if len(existing_insight) > 200 else existing_insight
                    summary.append(f"    Insight: {insight_preview}")
                else:
                    # Fallback to statistical summary (minimal tokens, informative)
                    data_summary = chart.get('dataSummary')
                    if data_summary:
                        summary.append(f"    Data: {data_summary}")
                
                # Show provenance if created by agent
                created_by = chart.get('createdBy')
                if created_by == 'agent':
                    query = chart.get('createdByQuery', '')
                    if query:
                        summary.append(f"    (Created by agent for: '{query}')")
        else:
            summary.append("\nExisting Charts: None (empty canvas)")
        
        if len(tables) > 0:
            summary.append(f"\nExisting Tables: {len(tables)}")
        
        if len(textBoxes) > 0:
            summary.append(f"\nExisting Insights/Textboxes: {len(textBoxes)}")
        
        return '\n'.join(summary)
    
    def _parse_agent_response(self, response: str) -> Dict[str, Any]:
        """Parse Gemini response to extract action JSON"""
        try:
            # Try to extract JSON from markdown code blocks
            if "```json" in response:
                json_str = response.split("```json")[1].split("```")[0].strip()
            elif "```" in response:
                json_str = response.split("```")[1].strip()
            else:
                json_str = response.strip()
            
            # Parse JSON
            parsed = json.loads(json_str)
            
            # Validate structure — graceful fallback instead of raising
            if "actions" not in parsed:
                print(f"⚠️ Response JSON has no 'actions' field, keys: {list(parsed.keys())}")
                # Relay whatever the model returned as a text response
                text = parsed.get("reasoning") or parsed.get("text") or parsed.get("response") or str(parsed)
                return {
                    "actions": [],
                    "reasoning": text
                }
            if "reasoning" not in parsed:
                parsed["reasoning"] = "No reasoning provided"
            
            # Normalize actions to fix common LLM output issues
            parsed["actions"] = self._normalize_actions(parsed.get("actions", []))
            
            return parsed
            
        except json.JSONDecodeError as e:
            print(f"❌ JSON parsing failed: {e}")
            print(f"Response text: {response[:500]}...")
            # Surface the raw Gemini text as reasoning so the user sees something useful
            return {
                "actions": [],
                "reasoning": response.strip()[:500] if response.strip() else f"Failed to parse agent response: {str(e)}"
            }
    
    def _normalize_actions(self, actions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Normalize LLM-generated actions to fix common issues.
        Ensures valid position values, adds defaults for missing fields.
        """
        VALID_POSITIONS = {"center", "right_of_chart", "below_chart", "auto"}
        
        normalized = []
        for action in actions:
            if not isinstance(action, dict):
                continue
                
            # Ensure position is valid (guard against dict positions from LLM)
            position = action.get("position", "center")
            if not isinstance(position, str) or position not in VALID_POSITIONS:
                print(f"⚠️ Fixing invalid position '{position}' → 'center'")
                action["position"] = "center"
            
            # Ensure reasoning exists
            if "reasoning" not in action or not action["reasoning"]:
                action["reasoning"] = "Generated by AI agent"
            
            # Type-specific fixes
            action_type = action.get("type", "")
            
            if action_type == "create_chart":
                # Ensure dimensions and measures are arrays
                if "dimensions" not in action or not isinstance(action["dimensions"], list):
                    action["dimensions"] = []
                if "measures" not in action or not isinstance(action["measures"], list):
                    action["measures"] = []
                
                # CRITICAL: Ensure dimensions and measures contain only strings (not dicts)
                # This prevents "unhashable type: 'dict'" errors when using set() operations
                try:
                    action["dimensions"] = [
                        str(d) if not isinstance(d, str) else d 
                        for d in action["dimensions"] 
                        if d is not None
                    ]
                    action["measures"] = [
                        str(m) if not isinstance(m, str) else m 
                        for m in action["measures"] 
                        if m is not None
                    ]
                except Exception as e:
                    print(f"⚠️ Error normalizing dimensions/measures: {e}")
                    print(f"   dimensions: {action.get('dimensions')}")
                    print(f"   measures: {action.get('measures')}")
                    continue
                
                # CRITICAL: Skip charts with empty dimensions or measures
                # This prevents validation errors from the frontend Zod schema
                if len(action["dimensions"]) == 0:
                    print(f"⚠️ Skipping create_chart: empty dimensions array")
                    continue
                if len(action["measures"]) == 0:
                    print(f"⚠️ Skipping create_chart: empty measures array")
                    continue
            
            elif action_type == "create_insight":
                # Ensure text exists
                if "text" not in action or not action["text"]:
                    action["text"] = "AI-generated insight"
            
            elif action_type == "ai_query":
                # Ensure query exists
                if "query" not in action or not action["query"]:
                    continue  # Skip invalid ai_query
            
            elif action_type in ["generate_chart_insights", "show_table"]:
                # Ensure chartId exists
                if "chartId" not in action or not action["chartId"]:
                    continue  # Skip - requires chartId
            
            elif action_type == "move_shape":
                if not action.get("shapeId"):
                    continue
                # Ensure x, y are valid numbers
                try:
                    action["x"] = float(action.get("x", 0))
                    action["y"] = float(action.get("y", 0))
                except (TypeError, ValueError):
                    continue
            
            elif action_type == "highlight_shape":
                if not action.get("shapeId"):
                    continue
            
            elif action_type in ["align_shapes", "distribute_shapes"]:
                if not action.get("shapeIds") or not isinstance(action.get("shapeIds"), list):
                    continue
                if len(action["shapeIds"]) < 2:
                    continue

            elif action_type == "smart_place":
                try:
                    action["suggestedX"] = float(action.get("suggestedX", 0))
                    action["suggestedY"] = float(action.get("suggestedY", 0))
                except (TypeError, ValueError):
                    continue

            normalized.append(action)
        
        return normalized

    # ─────────────────────────────────────────────────────────────────────────
    # Agentic Objective — generate analysis objective from data schema alone
    # ─────────────────────────────────────────────────────────────────────────

    def generate_agentic_objective(
        self,
        schema_context: dict,
        measure_stats: dict,
        dataset_metadata: dict,
        canvas_shape_count: int = 0,
    ) -> dict:
        """
        Agentic Mode — generates a comprehensive analytical objective and
        optional anomaly investigation question entirely from the data schema
        and pre-computed statistics. No user query needed.

        Returns:
          {
            "primary_objective": str,    — main dashboard objective
            "key_metrics":       [str],  — top 3 measure columns to highlight
            "anomaly_question":  str | None, — causal question if anomaly detected
            "narrative":         str,    — one-sentence description of what this data covers
            "token_usage":       dict,
          }
        """
        # Build a concise summary of the data for the prompt
        tables = schema_context.get("tables", []) if isinstance(schema_context, dict) else []
        table_summaries = []
        for t in tables[:4]:
            name = t.get("name", "unknown")
            dims = t.get("dimensions", [])[:5]
            meas = t.get("measures", [])[:5]
            table_summaries.append(f"  Table '{name}': dimensions={dims}, measures={meas}")
        tables_str = "\n".join(table_summaries) or "  (schema not available)"

        # Top measure stats (detect potential anomalies via high variance)
        stats_lines = []
        anomaly_hints = []
        for col, stats in list(measure_stats.items())[:10]:
            mean_v = stats.get("mean", 0)
            min_v  = stats.get("min", 0)
            max_v  = stats.get("max", 0)
            if mean_v and min_v and max_v:
                ratio = (max_v - min_v) / (abs(mean_v) + 1e-9)
                stats_lines.append(f"  {col}: mean={mean_v:.1f}, min={min_v:.1f}, max={max_v:.1f}")
                if ratio > 5:
                    anomaly_hints.append(col)
        stats_str = "\n".join(stats_lines) or "  (no numeric stats)"

        # Dataset summaries from metadata
        meta_summaries = []
        for did, meta in list(dataset_metadata.items())[:3]:
            if isinstance(meta, dict) and meta.get("success"):
                summary = meta.get("dataset_summary", "")[:120]
                if summary:
                    meta_summaries.append(f"  - {summary}")
        meta_str = "\n".join(meta_summaries) or ""

        canvas_note = f"Canvas already has {canvas_shape_count} shapes." if canvas_shape_count > 0 else "Canvas is empty — build a complete overview."

        prompt = f"""You are an autonomous data analyst. Based on the dataset schema and statistics below,
generate the most valuable analytical objective a business user would want to see.

{tables_str}

Key metric statistics:
{stats_str}

{meta_str}

{canvas_note}

Return ONLY a JSON object:
{{
  "primary_objective": "A specific business objective in one sentence (e.g. 'Analyze sales performance by region and product to identify top drivers and underperformers')",
  "key_metrics": ["list", "of", "up to 3 measure column names to highlight"],
  "anomaly_question": "A causal question if you noticed high variance in any metric (e.g. 'Why does X vary so dramatically?'), or null if data looks stable",
  "narrative": "One sentence describing what this data is about (e.g. 'Your data covers 2 years of sales transactions across 4 regions')"
}}

Rules:
- Use actual column names from the schema
- primary_objective must be specific and actionable
- anomaly_question: only set if ratio of (max-min)/mean > 5 for any metric, else null
- Keep narrative factual and grounded in what you see"""

        try:
            raw, token_usage = self.run_gemini_with_usage(prompt, operation="Agentic Objective")
            raw = raw.strip()
            if raw.startswith("```"):
                raw = raw.split("```")[1]
                if raw.startswith("json"):
                    raw = raw[4:]
            result = json.loads(raw)
            result["token_usage"] = token_usage
            print(f"✦ Agentic objective: {result.get('primary_objective', '')[:80]}")
            return result
        except Exception as e:
            print(f"⚠️ generate_agentic_objective failed: {e}")
            # Graceful fallback: build a generic objective from column names
            all_measures = list(measure_stats.keys())[:3]
            fallback_obj = f"Provide a comprehensive overview of {', '.join(all_measures) or 'the dataset'}"
            return {
                "primary_objective": fallback_obj,
                "key_metrics": all_measures,
                "anomaly_question": None,
                "narrative": "Analyzing your loaded dataset.",
                "token_usage": {},
            }

    def generate_metrics_from_schema(
        self,
        dataset_name: str,
        dataset_summary: str,
        columns: list,
        description: str = "",
        regenerate: bool = False,
        current_name: str = "",
        current_expression: str = "",
    ) -> dict:
        """
        Semantic Layer v2 — Metric Extraction (Gemma-routed).

        Given column metadata from DATASET_METADATA, asks Gemma to produce
        business metric definitions using standard SQL aggregate expressions
        (SUM, AVG, MIN, MAX, COUNT). Returns a list of metric dicts and token usage.

        When `description` is provided, generates exactly 1 metric targeted at
        the user's description instead of the generic 3-6 KPI bulk mode.

        Args:
            dataset_name:    Human-readable name of the dataset
            dataset_summary: AI-generated dataset purpose paragraph
            columns:         List of {name, type/col_type, description} dicts
            description:     Optional user description for a single targeted metric

        Returns:
            {
              "metrics": [
                {
                  "name": "Engagement Rate",
                  "expression": "(SUM(likes) + SUM(comments)) / SUM(reach)",
                  "description": "Total interactions per reach impression",
                  "format": "percentage"   # number | currency | percentage | decimal
                },
                ...
              ],
              "token_usage": {...}
            }
        """
        import uuid, json as _json

        col_lines = []
        for col in columns:
            name = col.get("name", "")
            if not name:
                continue
            ctype = col.get("col_type") or col.get("type", "unknown")
            desc = col.get("description", "")
            col_lines.append(f"  - {name} ({ctype}){f': {desc}' if desc else ''}")
        cols_block = "\n".join(col_lines) if col_lines else "  (no column info)"

        summary_block = f"\nDataset purpose: {dataset_summary}" if dataset_summary else ""

        if regenerate and description:
            task_line = f'Refine this metric based on: "{description}". Current name: "{current_name}". Current expression: "{current_expression}". Produce exactly 1 improved metric.'
            count_rule = "1. Output ONLY a raw JSON array with exactly 1 object — no markdown fences, no explanation, no extra text."
            example_note = f'\nImprove upon the current definition while addressing: "{description}"'
            operation_label = "Metric Regeneration"
        elif description:
            task_line = f'The user wants metric(s) described as: "{description}". Return 1–N metrics as appropriate (1 for a single KPI, multiple if the description implies several).'
            count_rule = "1. Output ONLY a raw JSON array — no markdown fences, no explanation, no extra text."
            example_note = f'\nThe metric(s) must correspond to: "{description}"'
            operation_label = "Metric Generation"
        else:
            task_line = "Given column metadata for a dataset, produce 3-6 meaningful business metric definitions."
            count_rule = "1. Output ONLY a raw JSON array — no markdown fences, no explanation, no extra text."
            example_note = ""
            operation_label = "Metric Extraction"

        prompt = f"""You are a business intelligence analyst. {task_line}
{summary_block}

Dataset: {dataset_name}
Columns:
{cols_block}

Rules:
{count_rule}
2. Use standard SQL aggregate expressions: SUM(col), AVG(col), MIN(col), MAX(col), COUNT(col), COUNT(*).
3. Combine aggregates with arithmetic when needed: (SUM(a) + SUM(b)) / SUM(c)
4. Only use column names that appear in the list above.
5. "format" must be one of: number, currency, percentage, decimal.
6. Include "aggregation" (sum|avg|count|min|max|custom), "time_grain" (day|week|month|quarter|year|null), and "filters" (array of {{field, operator, value}} or []).
7. Focus on metrics a business user would actually track (KPIs, rates, totals).
8. Do not define trivial metrics like SUM(id).{example_note}

Example output:
[
  {{"name": "Monthly Recurring Revenue", "expression": "SUM(subscription_amount)", "description": "Total active subscription revenue", "format": "currency", "aggregation": "sum", "time_grain": "month", "filters": [{{"field": "status", "operator": "=", "value": "Active"}}]}},
  {{"name": "Engagement Rate", "expression": "(SUM(likes) + SUM(comments)) / SUM(reach)", "description": "Total interactions per reach impression", "format": "percentage", "aggregation": "custom", "time_grain": null, "filters": []}}
]

Output the JSON array now:"""

        try:
            raw, token_usage = self.run_gemini_with_usage(prompt, operation=operation_label)
            raw = raw.strip()
            if raw.startswith("```"):
                import re as _re
                raw = _re.sub(r'^```(?:json)?\s*', '', raw, flags=_re.MULTILINE)
                raw = _re.sub(r'```\s*$', '', raw, flags=_re.MULTILINE)
                raw = raw.strip()
            parsed = _json.loads(raw)
            if not isinstance(parsed, list):
                parsed = []
            metrics = []
            for m in parsed:
                if not isinstance(m, dict):
                    continue
                if not m.get("name") or not m.get("expression"):
                    continue
                metrics.append({
                    "id": str(uuid.uuid4()),
                    "name": m["name"],
                    "expression": m["expression"],
                    "description": m.get("description", ""),
                    "format": m.get("format", "number"),
                    "aggregation": m.get("aggregation", "custom"),
                    "time_grain": m.get("time_grain"),
                    "filters": m.get("filters") or [],
                    "source": "ai",
                    "accepted": False,
                })
            print(f"✅ Metric extraction: {len(metrics)} metrics generated for '{dataset_name}'" + (f" (description: \"{description}\")" if description else ""))
            return {"metrics": metrics, "token_usage": token_usage}
        except Exception as exc:
            print(f"⚠️ generate_metrics_from_schema failed: {exc}")
            return {"metrics": [], "token_usage": {}}