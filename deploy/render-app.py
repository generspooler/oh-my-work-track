#!/usr/bin/env python3
"""把 deploy/secrets.<env>.env 合入 app.yaml，写出 deploy/.app.yaml（已 gitignore）。

用法：python3 deploy/render-app.py --env dev && appctl up -f deploy/.app.yaml --env dev --wait

存在的 secrets.<env>.env 会全部合入，避免用 app.yaml 里为空的 envOverrides
把另一个已经在跑的环境的密钥覆盖掉。
"""
import argparse
import os
import sys
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
ENVS = ("dev", "prod")


def read_env_file(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep:
            raise SystemExit(f"{path.name}: 无法解析的行 {line!r}")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        if value:
            out[key.strip()] = value
    return out


def render(app: dict, secrets: dict[str, dict[str, str]]) -> dict:
    comp = next(c for c in app["components"] if c["name"] == "web")
    overrides = comp.setdefault("envOverrides", {})
    for env, kv in secrets.items():
        kept = [x for x in (overrides.get(env) or []) if x["name"] not in kv]
        overrides[env] = kept + [{"name": k, "value": v} for k, v in kv.items()]
    return app


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--env", choices=ENVS, required=True)
    ap.add_argument("--app", default=str(HERE.parent / "app.yaml"))
    ap.add_argument("--out", default=str(HERE / ".app.yaml"))
    a = ap.parse_args()

    if not (HERE / f"secrets.{a.env}.env").exists():
        raise SystemExit(f"找不到 deploy/secrets.{a.env}.env（参照 deploy/secrets.example.env）")

    secrets = {e: read_env_file(HERE / f"secrets.{e}.env") for e in ENVS if (HERE / f"secrets.{e}.env").exists()}
    app = yaml.safe_load(Path(a.app).read_text(encoding="utf-8"))
    app["environment"] = a.env
    out = Path(a.out)
    out.write_text(
        yaml.safe_dump(render(app, secrets), allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    os.chmod(out, 0o600)
    print(f"已写出 {out}（部署环境 {a.env}；合入密钥：{', '.join(secrets)}）", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
