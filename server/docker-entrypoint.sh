#!/bin/sh
set -eu

# 新建 ELTD 私有文件目录，业务数据仍存储在 MySQL。
mkdir -p "${ELTD_FILE_DIR:-/app/files}"

exec "$@"
