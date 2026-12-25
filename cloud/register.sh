#!/bin/bash
set -eu
set +x
umask 077
cd "$(dirname "$0")/.."
if [[ ! -t 0 || ! -t 1 ]]; then echo '请从本机终端启动。'; exit 1; fi
echo '登记三个不同的手机号。已登记的号码变更时，对应浏览器会退出。'
echo '仅校验号码，不验证短信。只把网址私发给家人。直接回车可取消。'
read -r -s -p '独立的 FAMILY_SECRET（不是模型密钥） ' secret
echo
[[ -n "$secret" ]] || exit 0
for who in dad mom viewer; do
  case "$who" in
    dad) label=爸爸 ;;
    mom) label=妈妈 ;;
    viewer) label=本人只读 ;;
  esac
  read -r -s -p "$label 手机号 " phone
  echo
  [[ -n "$phone" ]] || exit 0
  printf -v "$who" '%s' "$phone"
done
builtin printf '%s\n' "$secret" "$dad" "$mom" "$viewer" | node cloud/provision.mjs --remote
unset secret phone dad mom viewer
