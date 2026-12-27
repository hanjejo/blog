#!/usr/bin/env python3
"""Jekyll 빌드 결과물(_site)의 내부 링크·Rouge 코드 하이라이팅·Liquid 렌더링 검증 스크립트."""

from __future__ import annotations

import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote

HIGHLIGHT_REQUIRED_LANGS = {
    "typescript",
    "ts",
    "javascript",
    "js",
    "yaml",
    "yml",
    "json",
    "sql",
    "bash",
    "sh",
    "html",
    "css",
    "python",
    "py",
}
ROUGE_BLOCK_RE = re.compile(
    r'<div class="language-([a-zA-Z0-9_-]+)\s+highlighter-rouge">([\s\S]*?)</div>\s*</div>',
    re.MULTILINE,
)
SPAN_TOKEN_RE = re.compile(r'<span class="[a-z0-9_-]+">')
UNRENDERED_LIQUID_RE = re.compile(r"(\{\{|\{%)\s*[^}]*(?:\}\}|%\})")
CODE_OR_PRE_RE = re.compile(r"<(?:pre|code)\b[^>]*>[\s\S]*?</(?:pre|code)>", re.IGNORECASE)


class LinkAndIdCollector(HTMLParser):
    """HTML 문서에서 모든 id 속성과 href/src 링크를 수집한다."""

    def __init__(self) -> None:
        super().__init__()
        self.ids: set[str] = set()
        self.links: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        if attr_map.get("id"):
            self.ids.add(attr_map["id"])
        for key in ("href", "src"):
            val = attr_map.get(key)
            if val:
                self.links.append((key, val))


def strip_baseurl(path_str: str, baseurl: str) -> str:
    # GitHub Pages baseurl(예: /blog)이 붙은 절대 경로를 _site 기준 상대 경로로 정규화한다.
    if baseurl and path_str.startswith(baseurl + "/"):
        return path_str[len(baseurl) :]
    if baseurl and path_str == baseurl:
        return "/"
    return path_str


def resolve_site_target(site_dir: Path, current_html: Path, href: str, baseurl: str) -> Path | None:
    # 내부 링크 문자열을 _site 내부의 실제 파일 경로로 해석한다.
    path_only = unquote(href.split("#", 1)[0].split("?", 1)[0])
    if not path_only:
        return current_html

    normalized = strip_baseurl(path_only, baseurl)
    # 테마가 주입하는 외부 스타일시트(/assets/css/style.css)는 jekyll-theme-primer 빌드 경로를 따른다.
    if normalized.startswith("/"):
        candidate = (site_dir / normalized.lstrip("/")).resolve()
    else:
        candidate = (current_html.parent / normalized).resolve()

    if candidate.is_dir():
        return candidate / "index.html"
    if candidate.exists():
        return candidate
    if not candidate.suffix and (candidate.with_suffix(".html")).exists():
        return candidate.with_suffix(".html")
    return candidate


def verify_site(site_dir: Path, repo_root: Path, baseurl: str = "") -> list[str]:
    # _site 산출물 전체에 대해 페이지 생성·내부 링크·앵커·Rouge 하이라이팅·Liquid 잔여를 검증한다.
    errors: list[str] = []
    if not site_dir.is_dir():
        return [f"빌드 디렉토리가 없습니다: {site_dir}"]

    html_files = sorted(site_dir.rglob("*.html"))
    if not html_files:
        return [f"생성된 HTML 파일이 없습니다: {site_dir}"]

    # 1. 모든 포스트(*/*.md)가 대응하는 HTML 페이지로 빌드되었는지 확인한다.
    for md_file in sorted(repo_root.glob("*/*.md")):
        if md_file.parent.name.startswith(".") or md_file.parent.name == "_site":
            continue
        expected_html = site_dir / md_file.relative_to(repo_root).with_suffix(".html")
        if not expected_html.is_file():
            errors.append(f"빌드 누락: {md_file.relative_to(repo_root)} -> {expected_html.relative_to(site_dir)}")

    # 2. 모든 HTML 파일의 ID와 링크를 먼저 수집해 크로스-페이지 앵커 검증에 활용한다.
    parsed_map: dict[Path, LinkAndIdCollector] = {}
    html_text_map: dict[Path, str] = {}
    for html_path in html_files:
        text = html_path.read_text(encoding="utf-8", errors="replace")
        collector = LinkAndIdCollector()
        collector.feed(text)
        parsed_map[html_path.resolve()] = collector
        html_text_map[html_path.resolve()] = text

    # 3. 각 HTML 파일의 내부 링크·앵커·Rouge 하이라이팅·미치환 Liquid 태그를 검사한다.
    for html_path, collector in parsed_map.items():
        rel = html_path.relative_to(site_dir.resolve())
        text = html_text_map[html_path]

        # 코드 블록을 제외한 본문에 미치환 Liquid 문법이 남아 있는지 확인한다.
        non_code = CODE_OR_PRE_RE.sub("", text)
        if UNRENDERED_LIQUID_RE.search(non_code):
            errors.append(f"{rel}: 렌더링되지 않은 Liquid 표현식({{{{ / {{%)이 남아 있습니다.")

        # 내부 href/src 링크가 실제 빌드 파일과 앵커로 연결되는지 확인한다.
        for attr_name, raw_val in collector.links:
            val = raw_val.strip()
            if not val or val.startswith(("http://", "https://", "mailto:", "javascript:", "data:", "//")):
                continue
            if val.startswith("#"):
                anchor = unquote(val[1:])
                if anchor and anchor not in collector.ids:
                    errors.append(f"{rel}: 깨진 내부 앵커 {attr_name}='{val}'")
                continue

            target_path = resolve_site_target(site_dir.resolve(), html_path, val, baseurl)
            if target_path is None or not target_path.exists():
                errors.append(f"{rel}: 깨진 내부 링크 {attr_name}='{val}'")
                continue

            _, _, fragment = val.partition("#")
            if fragment and target_path.resolve() in parsed_map:
                anchor = unquote(fragment)
                if anchor and anchor not in parsed_map[target_path.resolve()].ids:
                    errors.append(f"{rel}: 대상 페이지에 없는 앵커 {attr_name}='{val}'")

        # 지정 언어 코드 블록이 실제로 Rouge <span> 토큰으로 하이라이팅되었는지 확인한다.
        for match in ROUGE_BLOCK_RE.finditer(text):
            lang = match.group(1).lower()
            block_html = match.group(2)
            if lang in HIGHLIGHT_REQUIRED_LANGS and not SPAN_TOKEN_RE.search(block_html):
                errors.append(f"{rel}: language-{lang} 코드 블록에 Rouge 하이라이팅 토큰(<span>)이 없습니다.")

    return errors


def main() -> int:
    site_dir = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else (Path.cwd() / "_site").resolve()
    baseurl = sys.argv[2].rstrip("/") if len(sys.argv) > 2 else ""
    repo_root = Path(__file__).resolve().parent.parent

    errors = verify_site(site_dir, repo_root, baseurl=baseurl)
    if errors:
        print("Jekyll site verification failed:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"Jekyll site verification passed ({len(list(site_dir.rglob('*.html')))} HTML files checked).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
