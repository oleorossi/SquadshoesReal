#!/usr/bin/env python3
"""Auditoria banco de produção × frontend.

Cruza o retrato `db-schema.json` com:
  - chamadas `.from('tabela')` / `.rpc('funcao')` / `functions.invoke('slug')`
  - colunas em `.select/.eq/.in/.order/.insert/.update/.upsert`
  - deriva de `src/integrations/supabase/types.ts`

Uso:
  python3 scripts/audit-db-frontend.py /caminho/db-schema.json [--json saida.json]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
FUNCS = ROOT / "supabase" / "functions"
TYPES = ROOT / "src" / "integrations" / "supabase" / "types.ts"

FROM_RE = re.compile(
    r"""\.from\(\s*(?:['"]([A-Za-z_][A-Za-z0-9_]*)['"]|`([A-Za-z_][A-Za-z0-9_]*)`)(?:\s+as\s+any)?\s*\)"""
)
RPC_RE = re.compile(
    r"""\.rpc\(\s*(?:['"]([A-Za-z_][A-Za-z0-9_]*)['"]|`([A-Za-z_][A-Za-z0-9_]*)`)"""
)
INVOKE_RE = re.compile(
    r"""(?:functions\.invoke|invoke)\(\s*['"]([A-Za-z0-9_-]+)['"]"""
)
SELECT_RE = re.compile(r"""\.select\(\s*(['"`])(.*?)\1""", re.S)
FILTER_RE = re.compile(
    r"""\.(?:eq|neq|gt|gte|lt|lte|like|ilike|is|in|contains|containedBy|order|filter)\(\s*['"]([A-Za-z_][A-Za-z0-9_.]*)['"]"""
)
WRITE_RE = re.compile(r"""\.(insert|update|upsert)\(\s*(\{|\[)""", re.S)
IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
SKIP_SELECT_TOKENS = {"*", "count"}


def walk_code(base: Path):
    if not base.exists():
        return
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [d for d in dirnames if d not in {"node_modules", "dist", "__snapshots__"}]
        for fn in filenames:
            if fn.endswith((".ts", ".tsx", ".js", ".mjs")):
                yield Path(dirpath) / fn


def rel(path: Path) -> str:
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


def parse_rpc_params(args: str) -> list[dict]:
    """Parseia `p_foo uuid, p_bar text DEFAULT NULL` em nomes + se tem default."""
    if not args or not args.strip():
        return []
    parts = []
    buf = []
    depth = 0
    for ch in args:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        if ch == "," and depth == 0:
            parts.append("".join(buf).strip())
            buf = []
        else:
            buf.append(ch)
    if buf:
        parts.append("".join(buf).strip())
    out = []
    for part in parts:
        if not part:
            continue
        has_default = bool(re.search(r"\bDEFAULT\b", part, re.I))
        name = part.split()[0]
        # remove mode prefixes like IN/OUT/INOUT/VARIADIC
        if name.upper() in {"IN", "OUT", "INOUT", "VARIADIC"}:
            bits = part.split()
            name = bits[1] if len(bits) > 1 else name
        out.append({"name": name, "has_default": has_default, "raw": part})
    return out


def extract_select_columns(select_src: str) -> list[str]:
    """Extrai colunas de um select PostgREST, ignorando embeds `rel(...)`."""
    cols = []
    buf = []
    depth = 0
    for ch in select_src:
        if ch == "(":
            depth += 1
            buf.append(ch)
        elif ch == ")":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch == "," and depth == 0:
            token = "".join(buf).strip()
            cols.extend(_select_token_columns(token))
            buf = []
        else:
            buf.append(ch)
    token = "".join(buf).strip()
    cols.extend(_select_token_columns(token))
    return cols


def _select_token_columns(token: str) -> list[str]:
    token = token.strip()
    if not token or token in SKIP_SELECT_TOKENS:
        return []
    # alias:coluna
    if ":" in token and "(" not in token:
        token = token.split(":", 1)[1].strip()
    # embed: rel(...) ou rel!inner(...)
    if "(" in token:
        return []
    # cast / hint
    token = token.split("::", 1)[0].strip()
    token = token.split("!", 1)[0].strip()
    token = token.strip('"')
    if token in SKIP_SELECT_TOKENS:
        return []
    if IDENT_RE.match(token):
        return [token]
    return []


def extract_object_keys(src: str, start: int) -> list[str] | None:
    """Extrai chaves de um objeto/array literal a partir de `{` ou `[`. None se dinâmico."""
    i = start
    while i < len(src) and src[i] in " \t\n\r":
        i += 1
    if i >= len(src) or src[i] not in "{[":
        return None
    opener = src[i]
    closer = "}" if opener == "{" else "]"
    depth_brace = 0
    depth_brack = 0
    depth_paren = 0
    in_str = None
    escape = False
    keys = []
    j = i
    # For arrays, look at first object
    if opener == "[":
        k = i + 1
        while k < len(src) and src[k] in " \t\n\r":
            k += 1
        if k < len(src) and src[k] == "{":
            return extract_object_keys(src, k)
        return None
    # object
    j = i + 1
    expect_key = True
    while j < len(src):
        ch = src[j]
        if in_str:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == in_str:
                in_str = None
            j += 1
            continue
        if ch in ("'", '"', "`"):
            in_str = ch
            j += 1
            continue
        if ch == "{":
            depth_brace += 1
        elif ch == "}":
            if depth_brace == 0:
                break
            depth_brace -= 1
        elif ch == "[":
            depth_brack += 1
        elif ch == "]":
            depth_brack = max(0, depth_brack - 1)
        elif ch == "(":
            depth_paren += 1
        elif ch == ")":
            depth_paren = max(0, depth_paren - 1)
        elif depth_brace == 0 and depth_brack == 0 and depth_paren == 0:
            if expect_key:
                if ch in " \t\n\r,":
                    j += 1
                    continue
                if ch == ".":  # spread
                    return None
                # identifier key
                m = re.match(r"([A-Za-z_][A-Za-z0-9_]*)\s*:", src[j:])
                if m:
                    keys.append(m.group(1))
                    j += m.end()
                    expect_key = False
                    continue
                # quoted key
                m = re.match(r"""['"]([^'"]+)['"]\s*:""", src[j:])
                if m:
                    keys.append(m.group(1))
                    j += m.end()
                    expect_key = False
                    continue
                # computed / shorthand unknown
                if ch not in ",}":
                    return None
            else:
                if ch == ",":
                    expect_key = True
        j += 1
    return keys


def extract_rpc_arg_keys(src: str, after_name_idx: int) -> list[str] | None:
    """Depois de `.rpc('name'`, pega chaves do 2º argumento se for objeto literal."""
    i = after_name_idx
    # skip until closing paren of rpc name call start — find comma or )
    # We are at the end of the name match. Find next nonspace.
    while i < len(src) and src[i] in " \t\n\r":
        i += 1
    if i < len(src) and src[i] == ")":
        return []  # no args
    if i >= len(src) or src[i] != ",":
        return None
    i += 1
    while i < len(src) and src[i] in " \t\n\r":
        i += 1
    if i < len(src) and src[i] == "{":
        return extract_object_keys(src, i)
    return None


def load_schema(path: Path) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def columns_of(schema: dict, name: str) -> set[str] | None:
    if name in schema["tables"]:
        return {c["column"] for c in schema["tables"][name]}
    if name in schema["views"]:
        return {c["column"] for c in schema["views"][name]}
    return None


def parse_types_ts(path: Path) -> dict:
    text = path.read_text(encoding="utf-8", errors="replace")
    tables = {}
    views = {}
    functions = {}

    def section(name: str) -> str:
        m = re.search(rf"\n    {name}: \{{", text)
        if not m:
            return ""
        start = m.end()
        # find matching close at indent 4
        depth = 1
        i = start
        while i < len(text) and depth:
            if text[i] == "{":
                depth += 1
            elif text[i] == "}":
                depth -= 1
            i += 1
        return text[start : i - 1]

    def parse_entities(block: str) -> dict:
        ents = {}
        for m in re.finditer(r"\n      ([A-Za-z_][A-Za-z0-9_]*): \{", block):
            name = m.group(1)
            start = m.end()
            depth = 1
            i = start
            while i < len(block) and depth:
                if block[i] == "{":
                    depth += 1
                elif block[i] == "}":
                    depth -= 1
                i += 1
            body = block[start : i - 1]
            row = re.search(r"Row: \{([^}]*)\}", body, re.S)
            cols = set()
            if row:
                for cm in re.finditer(r"\n\s+([A-Za-z_][A-Za-z0-9_]*)\??:", row.group(1)):
                    cols.add(cm.group(1))
            ents[name] = cols
        return ents

    tables = parse_entities(section("Tables"))
    views = parse_entities(section("Views"))
    fn_block = section("Functions")
    for m in re.finditer(r"\n      ([A-Za-z_][A-Za-z0-9_]*): \{", fn_block):
        functions[m.group(1)] = True
    return {"tables": tables, "views": views, "functions": functions}


def audit(schema: dict) -> dict:
    tables = schema["tables"]
    views = schema["views"]
    relations = set(tables) | set(views)
    no_select = set(schema.get("grants", {}).get("authenticated_no_select_tables") or [])
    rpcs_by_name = defaultdict(list)
    for rpc in schema["rpcs"]:
        rpcs_by_name[rpc["name"]].append(rpc)
    edge = {e["slug"] for e in schema.get("edge_functions") or []}
    overloaded = {o["name"] for o in schema.get("overloaded_rpcs") or []}

    from_calls = []
    rpc_calls = []
    invoke_calls = []
    missing_relations = []
    missing_select_grant = []
    missing_columns = []
    missing_rpcs = []
    rpc_unknown_params = []
    rpc_ambiguous = []
    rpc_no_auth_execute = []
    missing_edge = []
    files_scanned = 0

    for path in list(walk_code(SRC)) + list(walk_code(FUNCS)):
        files_scanned += 1
        text = path.read_text(encoding="utf-8", errors="replace")
        rpath = rel(path)
        is_test = "/__tests__/" in rpath or rpath.endswith(".test.ts") or rpath.endswith(".test.tsx")

        for m in FROM_RE.finditer(text):
            name = m.group(1) or m.group(2)
            line = text.count("\n", 0, m.start()) + 1
            rec = {"file": rpath, "line": line, "table": name, "test": is_test}
            from_calls.append(rec)
            if is_test:
                continue
            # `storage.from('bucket')` não é tabela do schema public.
            prefix = text[max(0, m.start() - 24) : m.start()]
            if "storage" in prefix:
                continue
            if name not in relations:
                missing_relations.append(rec)
                continue
            if name in no_select:
                missing_select_grant.append(rec)

            cols = columns_of(schema, name) or set()
            # look ahead a window for chained filters/select/writes on this from
            window = text[m.end() : m.end() + 2500]
            # stop at next .from( to avoid mixing chains poorly; keep generous
            nxt = FROM_RE.search(window)
            if nxt:
                window = window[: nxt.start()]

            for sm in SELECT_RE.finditer(window):
                for col in extract_select_columns(sm.group(2)):
                    if col not in cols:
                        missing_columns.append({**rec, "column": col, "via": "select"})
            for fm in FILTER_RE.finditer(window):
                col = fm.group(1)
                # nested filters like clients.razao_social — skip embeds
                if "." in col:
                    continue
                if col not in cols:
                    missing_columns.append({**rec, "column": col, "via": "filter"})
            for wm in WRITE_RE.finditer(window):
                keys = extract_object_keys(window, wm.end() - 1)
                if not keys:
                    continue
                for col in keys:
                    if col not in cols:
                        missing_columns.append({**rec, "column": col, "via": wm.group(1)})

        for m in RPC_RE.finditer(text):
            name = m.group(1) or m.group(2)
            line = text.count("\n", 0, m.start()) + 1
            rec = {"file": rpath, "line": line, "rpc": name, "test": is_test}
            rpc_calls.append(rec)
            if is_test:
                continue
            if name not in rpcs_by_name:
                missing_rpcs.append(rec)
                continue
            overloads = rpcs_by_name[name]
            if any(not r.get("authenticated_execute") for r in overloads) and not any(
                r.get("authenticated_execute") for r in overloads
            ):
                rpc_no_auth_execute.append(rec)
            elif not any(r.get("authenticated_execute") for r in overloads):
                rpc_no_auth_execute.append(rec)

            keys = extract_rpc_arg_keys(text, m.end())
            rec["arg_keys"] = keys
            if keys is None:
                continue
            # match overload
            matches = []
            for ov in overloads:
                params = parse_rpc_params(ov.get("full_args") or ov.get("args") or "")
                pnames = {p["name"] for p in params}
                required = {p["name"] for p in params if not p["has_default"]}
                extra = [k for k in keys if k not in pnames]
                missing_req = [k for k in required if k not in keys]
                if not extra and not missing_req:
                    matches.append(ov)
            if name in overloaded:
                if len(matches) == 0:
                    rpc_ambiguous.append({**rec, "reason": "nenhuma assinatura casa", "keys": keys})
                elif len(matches) > 1:
                    rpc_ambiguous.append({**rec, "reason": "mais de uma assinatura casa", "keys": keys})
            if keys:
                # unknown params against ANY overload
                all_params = set()
                for ov in overloads:
                    for p in parse_rpc_params(ov.get("full_args") or ov.get("args") or ""):
                        all_params.add(p["name"])
                unknown = [k for k in keys if k not in all_params]
                if unknown:
                    rpc_unknown_params.append({**rec, "unknown": unknown, "keys": keys})

        for m in INVOKE_RE.finditer(text):
            slug = m.group(1)
            # filter obvious non-edge invokes
            if slug in {"rpc"}:
                continue
            line = text.count("\n", 0, m.start()) + 1
            rec = {"file": rpath, "line": line, "fn": slug, "test": is_test}
            invoke_calls.append(rec)
            if is_test:
                continue
            if "functions.invoke" not in text[max(0, m.start() - 40) : m.end()]:
                # keep only supabase.functions.invoke
                snippet = text[max(0, m.start() - 30) : m.start()]
                if "functions.invoke" not in snippet and "functions.invoke" not in text[m.start() : m.start() + 20]:
                    # INVOKE_RE also matches bare invoke(; skip unless functions.invoke
                    if "functions.invoke" not in text[max(0, m.start() - 25) : m.end() + 1]:
                        continue
            if slug not in edge:
                missing_edge.append(rec)

    # types drift
    types = parse_types_ts(TYPES) if TYPES.exists() else {"tables": {}, "views": {}, "functions": {}}
    db_tables = set(tables)
    db_views = set(views)
    type_tables = set(types["tables"])
    type_views = set(types["views"])
    type_fns = set(types["functions"])
    db_fn_names = set(rpcs_by_name)

    types_missing_tables = sorted(db_tables - type_tables)
    types_extra_tables = sorted(type_tables - db_tables)
    types_missing_views = sorted(db_views - type_views)
    types_extra_views = sorted(type_views - db_views)
    types_col_mismatch = []
    for name in sorted(db_tables & type_tables):
        dbcols = {c["column"] for c in tables[name]}
        tcols = types["tables"][name]
        miss = sorted(dbcols - tcols)
        extra = sorted(tcols - dbcols)
        if miss or extra:
            types_col_mismatch.append({"table": name, "missing_in_types": miss, "extra_in_types": extra})
    for name in sorted(db_views & type_views):
        dbcols = {c["column"] for c in views[name]}
        tcols = types["views"][name]
        miss = sorted(dbcols - tcols)
        extra = sorted(tcols - dbcols)
        if miss or extra:
            types_col_mismatch.append({"view": name, "missing_in_types": miss, "extra_in_types": extra})

    # unique missing columns
    uniq_missing_cols = []
    seen = set()
    for item in missing_columns:
        key = (item["table"], item["column"], item["via"], item["file"], item["line"])
        if key in seen:
            continue
        seen.add(key)
        uniq_missing_cols.append(item)

    prod_from = [c for c in from_calls if not c["test"]]
    prod_rpc = [c for c in rpc_calls if not c["test"]]
    prod_invoke = [c for c in invoke_calls if not c["test"] and c["fn"] in edge or (not c["test"])]

    # recount invoke properly: only functions.invoke
    real_invokes = []
    for path in list(walk_code(SRC)) + list(walk_code(FUNCS)):
        text = path.read_text(encoding="utf-8", errors="replace")
        rpath = rel(path)
        is_test = "/__tests__/" in rpath or rpath.endswith(".test.ts") or rpath.endswith(".test.tsx")
        for m in re.finditer(r"""functions\.invoke\(\s*['"]([A-Za-z0-9_-]+)['"]""", text):
            real_invokes.append(
                {
                    "file": rpath,
                    "line": text.count("\n", 0, m.start()) + 1,
                    "fn": m.group(1),
                    "test": is_test,
                }
            )
    missing_edge = [c for c in real_invokes if not c["test"] and c["fn"] not in edge]

    used_tables = sorted({c["table"] for c in prod_from})
    used_rpcs = sorted({c["rpc"] for c in prod_rpc})
    used_fns = sorted({c["fn"] for c in real_invokes if not c["test"]})

    return {
        "files_scanned": files_scanned,
        "from_calls": len(prod_from),
        "from_unique": len(used_tables),
        "rpc_calls": len(prod_rpc),
        "rpc_unique": len(used_rpcs),
        "invoke_calls": len([c for c in real_invokes if not c["test"]]),
        "invoke_unique": used_fns,
        "used_tables": used_tables,
        "used_rpcs": used_rpcs,
        "missing_relations": missing_relations,
        "missing_select_grant": missing_select_grant,
        "missing_columns": uniq_missing_cols,
        "missing_rpcs": missing_rpcs,
        "rpc_unknown_params": rpc_unknown_params,
        "rpc_ambiguous": rpc_ambiguous,
        "rpc_no_auth_execute": rpc_no_auth_execute,
        "missing_edge": missing_edge,
        "edge_in_repo_not_deployed": sorted(
            p.name for p in FUNCS.iterdir() if p.is_dir() and p.name not in edge and not p.name.startswith("_")
        )
        if FUNCS.exists()
        else [],
        "edge_deployed_not_in_repo": sorted(edge - {p.name for p in FUNCS.iterdir() if p.is_dir()})
        if FUNCS.exists()
        else [],
        "types_missing_tables": types_missing_tables,
        "types_extra_tables": types_extra_tables,
        "types_missing_views": types_missing_views,
        "types_extra_views": types_extra_views,
        "types_col_mismatch": types_col_mismatch,
        "types_missing_functions_used": sorted(set(used_rpcs) - type_fns),
        "overloaded_used": sorted(set(used_rpcs) & overloaded),
        "schema_counts": schema.get("counts"),
        "project_id": schema.get("project_id"),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("schema")
    ap.add_argument("--json", dest="json_out")
    args = ap.parse_args()
    schema = load_schema(Path(args.schema))
    result = audit(schema)
    summary_keys = [
        "files_scanned",
        "from_calls",
        "from_unique",
        "rpc_calls",
        "rpc_unique",
        "invoke_calls",
        "invoke_unique",
        "missing_relations",
        "missing_select_grant",
        "missing_columns",
        "missing_rpcs",
        "rpc_unknown_params",
        "rpc_ambiguous",
        "rpc_no_auth_execute",
        "missing_edge",
        "edge_in_repo_not_deployed",
        "edge_deployed_not_in_repo",
        "overloaded_used",
        "types_missing_tables",
        "types_extra_tables",
        "types_missing_views",
        "types_extra_views",
        "types_missing_functions_used",
    ]
    print("=== AUDITORIA BANCO × FRONTEND ===")
    print("project", result["project_id"], "counts", result["schema_counts"])
    for k in summary_keys:
        v = result[k]
        if isinstance(v, list):
            print(f"{k}: {len(v)}")
            for item in v[:40]:
                print("  ", item)
            if len(v) > 40:
                print(f"   ... +{len(v)-40}")
        else:
            print(f"{k}: {v}")
    print("types_col_mismatch:", len(result["types_col_mismatch"]))
    for item in result["types_col_mismatch"][:30]:
        print("  ", item)
    if args.json_out:
        Path(args.json_out).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print("wrote", args.json_out)
    hard = (
        result["missing_relations"]
        or result["missing_rpcs"]
        or result["missing_edge"]
        or result["rpc_unknown_params"]
    )
    return 1 if hard else 0


if __name__ == "__main__":
    sys.exit(main())
