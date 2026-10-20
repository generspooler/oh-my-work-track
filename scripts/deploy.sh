#!/bin/bash
# Personal Track 部署脚本

set -e

ENV=${1:-dev}
ACTION=${2:-deploy}

echo "==> Personal Track 部署工具"
echo "环境: $ENV"
echo "操作: $ACTION"
echo ""

case $ACTION in
  deploy)
    echo "开始部署..."
    appctl up -f app.yaml --env "$ENV" --wait
    ;;
    
  status)
    echo "查看应用状态..."
    appctl workloads status --workload personal-track
    appctl runtime show --workload personal-track --env "$ENV"
    ;;
    
  logs)
    echo "查看最近日志..."
    appctl logs search --workload personal-track --env "$ENV" --since 10m
    ;;
    
  db-request)
    echo "申请数据库..."
    appctl datastore request --workload personal-track --engine mysql --env "$ENV"
    ;;
    
  db-info)
    echo "查看数据库信息..."
    appctl datastore list --workload personal-track
    echo ""
    echo "获取数据库密码:"
    appctl datastore password --workload personal-track --engine mysql --env "$ENV"
    ;;
    
  release)
    echo "创建新版本发布..."
    appctl release create --workload personal-track --env "$ENV" --wait
    ;;
    
  build)
    echo "查看构建状态..."
    appctl build list --workload personal-track --env "$ENV"
    ;;
    
  events)
    echo "查看 Kubernetes 事件..."
    appctl events search --workload personal-track --env "$ENV" --since 30m
    ;;
    
  *)
    echo "用法: $0 [环境] [操作]"
    echo ""
    echo "环境:"
    echo "  dev   - 开发环境 (默认)"
    echo "  prod  - 生产环境"
    echo ""
    echo "操作:"
    echo "  deploy     - 部署应用 (默认)"
    echo "  status     - 查看应用和运行时状态"
    echo "  logs       - 查看应用日志"
    echo "  db-request - 申请数据库"
    echo "  db-info    - 查看数据库信息"
    echo "  release    - 创建新版本发布"
    echo "  build      - 查看构建状态"
    echo "  events     - 查看 Kubernetes 事件"
    echo ""
    echo "示例:"
    echo "  $0 dev deploy      # 部署到开发环境"
    echo "  $0 dev status      # 查看开发环境状态"
    echo "  $0 prod release    # 发布到生产环境"
    exit 1
    ;;
esac
