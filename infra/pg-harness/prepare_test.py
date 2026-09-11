"""Export persisted JSON fixtures inside a pgTAP transaction, before rollback."""
from pathlib import Path
import re
import sys

source, destination, query_file, export_file = map(Path, sys.argv[1:])
sql = source.read_text(encoding="utf-8")
sql = re.sub(r"(?im)^begin;", "begin;\nset local qtpillo.harness = 'true';", sql, count=1)
query = query_file.read_text(encoding="utf-8").strip().rstrip(";")
output = export_file.resolve().as_posix().replace("'", "''")
replacement = f"reset role;\n\\o '{output}'\n{query};\n\\o\nrollback;"
sql, count = re.subn(r"(?im)^rollback;\s*$", lambda _: replacement, sql)
if count != 1:
    raise SystemExit(f"Expected one final ROLLBACK in {source.name}, got {count}")
destination.write_text(sql, encoding="utf-8", newline="\n")
