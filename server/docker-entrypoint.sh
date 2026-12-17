#!/bin/sh
set -eu

# 作用：容器只负责准备上传文件目录，业务数据存储在 MySQL。
mkdir -p "${DATA_ROOT:-/app/data}"

exec "$@"
