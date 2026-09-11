"""Fail closed on incomplete pgTAP output, including a lost psql connection."""
import re
import sys
from pathlib import Path


def validate(output: str) -> int:
    if re.search(r"(?:ERROR|FATAL|PANIC):|^Bail out!|^not ok\b|^# Looks like", output, re.M):
        raise ValueError("SQL/TAP reports a failure")
    plans = re.findall(r"^1\.\.(\d+)\s*$", output, re.M)
    assertions = re.findall(r"^ok (\d+)\b", output, re.M)
    if len(plans) != 1 or int(plans[0]) < 1:
        raise ValueError("missing, empty or duplicate TAP plan")
    expected = list(range(1, int(plans[0]) + 1))
    if [int(n) for n in assertions] != expected:
        raise ValueError("TAP assertions do not match the plan")
    return len(assertions)


if __name__ == "__main__":
    try:
        print(validate(Path(sys.argv[1]).read_text(encoding="utf-8")))
    except (ValueError, OSError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
