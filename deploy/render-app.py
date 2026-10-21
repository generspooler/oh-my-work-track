#!/usr/bin/env python3
"""把 deploy/secrets.<env>.env 合入 app.yaml，写出 deploy/.app.yaml（已 gitignore）。
用法：python deploy/render-app.py --env dev && appctl up -f deploy/.app.yaml --env dev --wait
"""
import argparse, sys, json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ENVS = ("dev", "prod")

def read_env_file(p: Path) -> dict[str, str]:
    out = {}
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        k, sep, v = line.partition("=")
        if not sep:
            raise SystemExit(f"{p.name}: 无法解析的行 {line!r}")
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
            v = v[1:-1]
        out[k.strip()] = v
    return out

def render(app: dict, secrets: dict[str, dict[str, str]]) -> dict:
    comp = next(c for c in app["components"] if c["name"] == "web")
    overrides = comp.setdefault("envOverrides", {})
    for env, kv in secrets.items():
        items = [x for x in overrides.get(env, []) if x["name"] not in kv]
        overrides[env] = items + [{"name": k, "value": v} for k, v in kv.items() if v]
    return app

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--env", choices=ENVS, help="要部署的环境")
    ap.add_argument("--app", default=str(HERE.parent / "app.yaml"))
    ap.add_argument("--out", default=str(HERE / ".app.yaml"))
    a = ap.parse_args()
    secrets = {e: read_env_file(HERE / f"secrets.{e}.env") for e in ENVS if (HERE / f"secrets.{e}.env").exists()}
    if a.env and a.env not in secrets:
        raise SystemExit(f"找不到 deploy/secrets.{a.env}.env（参照 deploy/secrets.example.env）")
    app = json.loads(Path(a.app).read_text(encoding="utf-8"))
    if a.env:
        app["environment"] = a.env
    out = Path(a.out)
    out.write_text(json.dumps(render(app, secrets), ensure_ascii=False, indent=2), encoding="utf-8")
    out.chmod(0o600)
    skipped = [e for e in ENVS if e not in secrets]
    print(f"已写出 {out}（合入：{', '.join(secrets) or '无'}"
          f"{'；未合入：' + ', '.join(skipped) + '（部署后这些环境的密钥覆盖项可能被清空）' if skipped else ''}）",
          file=sys.stderr)
    return 0

if __name__ == "__main__":
    sys.exit(main())
