#!/usr/bin/env python3
"""Build cloud/tone-assets from public sources. Python 3.9+, no SDK or account."""
import base64
import hashlib
import io
import json
import re
import tarfile
import tempfile
import time
from http.client import HTTPException
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

ROOT = Path(__file__).resolve().parent
DEST = ROOT / "tone-assets"
MODEL = ("https://huggingface.co/moonbox-dev/OpenVoiceV2-ONNX/resolve/"
         "1be2e319a10a88ff2d268eb1ec2977740df729f2/int8/")
OPENVOICE = ("https://raw.githubusercontent.com/myshell-ai/OpenVoice/"
             "74a1d147b17a8c3092dd5430504bd83ef6c7eb23/")
ORT = ("https://raw.githubusercontent.com/microsoft/onnxruntime/"
       "6af1a932e2286d5c58166085d24c68783033edee/")  # v1.31.1
PACKAGE = "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz"
INTEGRITY = "5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw=="
CONVERTER = "17c254cb33ca437f192d80e3bdc9cfdde39620aeb995a472345352e393955b64"
SPLIT = 16_000_000
RUNTIME = ("ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm")
FILES = {"ref.bin", "vc1.bin", "vc2.bin", "openvoice.txt", "ort.txt", "notices.txt", *RUNTIME}


class SecureRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urlsplit(newurl).scheme != "https":
            raise ValueError("下载遇到非 HTTPS 重定向")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url, size):
    print("下载", url.rsplit("/", 1)[1], flush=True)
    for attempt in range(3):
        try:
            with build_opener(SecureRedirect()).open(url, timeout=120) as response:
                data = response.read(size + 1)
                if response.status == 200 and len(data) == size:
                    return data
        except (OSError, HTTPException):
            pass
        if attempt < 2:
            time.sleep(2 ** attempt)
    raise SystemExit("下载失败或长度不符，请检查网络后重试 " + url)


def checked_write(folder, name, data, manifest):
    if hashlib.sha256(data).hexdigest() != manifest[name]:
        raise SystemExit("SHA-256 校验失败 " + name)
    (folder / name).write_bytes(data)


def prepare(folder, manifest):
    def save(name, data):
        checked_write(folder, name, data, manifest)

    save("openvoice.txt", download(OPENVOICE + "LICENSE", 1057))
    save("ort.txt", download(ORT + "LICENSE", 1073))
    save("notices.txt", download(ORT + "ThirdPartyNotices.txt", 338088))
    save("ref.bin", download(MODEL + "ref_encoder.onnx", 836521))
    model = download(MODEL + "converter.onnx", 32664984)
    if hashlib.sha256(model).hexdigest() != CONVERTER:
        raise SystemExit("converter.onnx 校验失败")
    save("vc1.bin", model[:SPLIT])
    save("vc2.bin", model[SPLIT:])
    del model

    package = download(PACKAGE, 34586352)
    if hashlib.sha512(package).digest() != base64.b64decode(INTEGRITY):
        raise SystemExit("onnxruntime-web SHA-512 校验失败")
    with tarfile.open(fileobj=io.BytesIO(package), mode="r:gz") as archive:
        for name in RUNTIME:
            member = archive.getmember("package/dist/" + name)
            if not member.isfile():
                raise SystemExit("缺少运行时文件 " + name)
            with archive.extractfile(member) as src:
                save(name, src.read())


def main():
    manifest = json.loads((ROOT / "tone-assets.json").read_text(encoding="utf-8"))
    if set(manifest) != FILES or any(not re.fullmatch("[0-9a-f]{64}", digest)
                                     for digest in manifest.values()):
        raise SystemExit("tone-assets.json 清单与当前版本不符")
    if DEST.is_symlink() or (DEST.exists() and not DEST.is_dir()):
        raise SystemExit("tone-assets 必须是本地普通目录")
    if DEST.exists():
        for item in DEST.iterdir():
            if item.name not in FILES or item.is_symlink() or not item.is_file():
                raise SystemExit("tone-assets 中存在清单以外的内容或链接，请先移出")
        if all((DEST / n).is_file() and hashlib.sha256((DEST / n).read_bytes()).hexdigest() == h
               for n, h in manifest.items()):
            print("9 个文件已通过校验，无需下载")
            return
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        folder = Path(tmp)
        prepare(folder, manifest)
        if {p.name for p in folder.iterdir()} != FILES:
            raise SystemExit("文件不完整")
        DEST.mkdir(exist_ok=True)
        for name in sorted(FILES):
            (folder / name).replace(DEST / name)
    print("9 个公开依赖已校验并写入 tone-assets")


if __name__ == "__main__":
    main()
