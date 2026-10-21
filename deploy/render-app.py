#!/usr/bin/env python3
"""把 deploy/secrets.<env>.env 合入 app.yaml，写出 deploy/.app.yaml（已 gitignore）。

用法：python3 deploy/render-app.py --env dev && appctl up -f deploy/.app.yaml --env dev --wait

只合入本次要部署的环境的密钥；app.yaml 里其他环境的覆盖项原样保留，
所以先 deploy dev 再 deploy prod 不会把 dev 的密钥冲掉。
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


def render(app: dict, env: str, secrets: dict[str, str]) -> dict:
    comp = next(c for c in app["components"] if c["name"] == "web")
    overrides = comp.setdefault("envOverrides", {})
    kept = [x for x in (overrides.get(env) or []) if x["name"] not in secrets]
    overrides[env] = kept + [{"name": k, "value": v} for k, v in secrets.items()]
    return app


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--env", choices=ENVS, required=True)
    ap.add_argument("--app", default=str(HERE.parent / "app.yaml"))
    ap.add_argument("--out", default=str(HERE / ".app.yaml"))
    a = ap.parse_args()

    secrets_file = HERE / f"secrets.{a.env}.env"
    if not secrets_file.exists():
        raise SystemExit(f"找不到 {secrets_file}（参照 deploy/secrets.example.env）")

    app = yaml.safe_load(Path(a.app).read_text(encoding="utf-8"))
    app["environment"] = a.env
    out = Path(a.out)
    out.write_text(
        yaml.safe_dump(render(app, a.env, read_env_file(secrets_file)),
                       allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    os.chmod(out, 0o600)
    print(f"已写出 {out}（环境 {a.env}）", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
