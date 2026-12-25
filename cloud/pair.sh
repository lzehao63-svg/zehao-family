#!/bin/bash
set -eu
set +x
umask 077
cd "$(dirname "$0")/.."
if [[ ! -t 0 || ! -t 1 ]]; then echo '请从本机终端启动。'; exit 1; fi
read -r -p '重新配对会撤销该成员现有设备。输入 dad、mom 或 viewer，其他输入退出 ' who
if [[ "$who" != dad && "$who" != mom && "$who" != viewer ]];then exit 0;fi
read -r -s -p '输入独立的 FAMILY_SECRET（不是模型密钥） ' secret
echo
if [[ "$who" == viewer ]];then
  builtin printf '%s\n' "$secret" | node cloud/viewer.mjs --remote
  unset secret
  exit 0
fi
read -r -s -p '输入该成员的手机号 ' phone
echo
builtin printf '%s\n%s\n' "$secret" "$phone" | node cloud/provision.mjs "$who" --remote
unset secret phone
