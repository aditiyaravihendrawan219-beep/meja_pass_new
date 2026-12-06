import base64
import json
import os
import sqlite3
from pathlib import Path
from urllib import request as urllib_request
from urllib.error import HTTPError, URLError
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(dotenv_path=BASE_DIR / ".env", override=True)

SCHEMA_PATH = BASE_DIR / "database" / "schema.sql"
SEED_PATH = BASE_DIR / "database" / "seed.sql"

RAW_TURSO_URL = (os.environ.get("TURSO_DATABASE_URL") or "").strip()
TURSO_TOKEN = (os.environ.get("TURSO_AUTH_TOKEN") or "").strip()
SQLITE_PATH = os.environ.get("SQLITE_DB_PATH") or str(BASE_DIR / "mejapass.db")

_SCHEMA_INITIALIZED = False


def _normalize_turso_http_url(url: str) -> str:
    clean = url.rstrip("/")
    if clean.startswith("libsql://"):
        clean = "https://" + clean[len("libsql://"):]
    return clean


def _encode_arg(val):
    if val is None:
        return {"type": "null"}
    if isinstance(val, bool):
        return {"type": "integer", "value": str(int(val))}
    if isinstance(val, int):
        return {"type": "integer", "value": str(val)}
    if isinstance(val, float):
        return {"type": "float", "value": val}
    if isinstance(val, (bytes, bytearray)):
        return {"type": "blob", "base64": base64.b64encode(bytes(val)).decode("ascii")}
    return {"type": "text", "value": str(val)}


def _decode_val(cell: dict):
    if not cell:
        return None
    ctype = cell.get("type")
    if ctype == "null":
        return None
    if ctype == "integer":
        return int(cell.get("value", 0))
    if ctype == "float":
        return float(cell.get("value", 0.0))
    if ctype == "text":
        return cell.get("value", "")
    if ctype == "blob":
        b64 = cell.get("base64")
        if b64:
            return base64.b64decode(b64)
        return cell.get("value")
    return cell.get("value")


class TursoHttpConnection:
    def __init__(self, base_url: str, auth_token: str):
        self.pipeline_url = f"{_normalize_turso_http_url(base_url)}/v2/pipeline"
        self.auth_token = auth_token

    def execute_stmt(self, sql: str, params: tuple | list = ()):
        stmt_obj = {"sql": sql}
        if params:
            stmt_obj["args"] = [_encode_arg(p) for p in params]

        payload = {
            "requests": [
                {"type": "execute", "stmt": stmt_obj},
                {"type": "close"},
            ]
        }

        req = urllib_request.Request(
            self.pipeline_url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.auth_token}",
                "Content-Type": "application/json",
            },
            method="POST",
        )

        try:
            with urllib_request.urlopen(req, timeout=20) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except HTTPError as e:
            err_detail = e.read().decode("utf-8", errors="ignore")
            raise RuntimeError(f"Turso HTTP Error {e.code}: {err_detail}") from e
        except URLError as e:
            raise RuntimeError(f"Turso Connection Error: {e.reason}") from e

        results = body.get("results") or []
        if not results:
            return {"cols": [], "rows": [], "last_insert_rowid": None}

        first = results[0]
        if first.get("type") == "error":
            err_msg = (first.get("error") or {}).get("message", "Unknown Turso SQL error")
            raise RuntimeError(f"Turso SQL Error: {err_msg}")

        exec_res = first.get("response", {}).get("result", {})
        cols = [c.get("name") for c in (exec_res.get("cols") or [])]
        raw_rows = exec_res.get("rows") or []
        decoded_rows = [
            {cols[i]: _decode_val(raw_rows[r_idx][i]) for i in range(len(cols))}
            for r_idx in range(len(raw_rows))
        ]

        return {
            "cols": cols,
            "rows": decoded_rows,
            "last_insert_rowid": exec_res.get("last_insert_rowid"),
        }


class DBWrapper:
    def __init__(self, conn, is_turso_http: bool = False):
        self.conn = conn
        self.is_turso_http = is_turso_http

    def query(self, sql: str, params: tuple = ()) -> list[dict]:
        if self.is_turso_http:
            res = self.conn.execute_stmt(sql, params)
            return res["rows"]

        cur = self.conn.cursor()
        cur.execute(sql, params)
        if cur.description is None:
            return []
        cols = [col[0] for col in cur.description]
        return [dict(zip(cols, row)) for row in cur.fetchall()]

    def execute(self, sql: str, params: tuple = ()):
        if self.is_turso_http:
            res = self.conn.execute_stmt(sql, params)
            return res["last_insert_rowid"]

        cur = self.conn.cursor()
        cur.execute(sql, params)
        self.conn.commit()
        return getattr(cur, "lastrowid", None)

    def executescript(self, script: str):
        cleaned_lines = [
            line for line in script.splitlines()
            if not line.strip().startswith("--")
        ]
        cleaned_sql = "\n".join(cleaned_lines)
        statements = [stmt.strip() for stmt in cleaned_sql.split(";") if stmt.strip()]

        if self.is_turso_http:
            for stmt in statements:
                self.conn.execute_stmt(stmt)
            return

        cur = self.conn.cursor()
        for stmt in statements:
            cur.execute(stmt)
        self.conn.commit()

    def close(self):
        if not self.is_turso_http:
            try:
                self.conn.close()
            except Exception:
                pass


def get_db() -> DBWrapper:
    if RAW_TURSO_URL and TURSO_TOKEN:
        return DBWrapper(TursoHttpConnection(RAW_TURSO_URL, TURSO_TOKEN), is_turso_http=True)

    conn = sqlite3.connect(SQLITE_PATH)
    conn.row_factory = sqlite3.Row
    return DBWrapper(conn, is_turso_http=False)


def init_db(seed: bool = False, force_schema: bool = False):
    global _SCHEMA_INITIALIZED
    db = get_db()
    try:
        if (not _SCHEMA_INITIALIZED or force_schema) and SCHEMA_PATH.exists():
            db.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
            _SCHEMA_INITIALIZED = True
        if seed and SEED_PATH.exists():
            db.executescript(SEED_PATH.read_text(encoding="utf-8"))
    finally:
        db.close()