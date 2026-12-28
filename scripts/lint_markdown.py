#!/usr/bin/env python3
"""블로그 마크다운 구조·코드 펜스·링크/앵커·표·SVG·details·README 동기화 검증 린터."""

from __future__ import annotations

import os
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
FENCED_CODE_RE = re.compile(r"^```.*?^```[ \t]*$", re.MULTILINE | re.DOTALL)
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")
H2_NUMBER_RE = re.compile(r"^(\d+)\.\s+(.*)$")
STAGE_NUMBER_RE = re.compile(r"^(\d+)단계\b")
LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")
HTML_LINK_RE = re.compile(r"""(?:href|src)=["']([^"']+)["']""")
DETAILS_RE = re.compile(r"<details>.*?</details>", re.DOTALL)
TABLE_SEP_CELL_RE = re.compile(r"^:?-{3,}:?$")
MERMAID_BLOCK_RE = re.compile(r"^```mermaid[ \t]*\n(.*?)^```[ \t]*$", re.MULTILINE | re.DOTALL)
MERMAID_VALID_HEADERS = (
    "flowchart",
    "graph",
    "sequenceDiagram",
    "stateDiagram",
    "stateDiagram-v2",
    "classDiagram",
    "erDiagram",
    "gantt",
    "pie",
    "mindmap",
    "timeline",
    "xychart-beta",
    "gitGraph",
    "journey",
    "quadrantChart",
)
UNQUOTED_PAREN_IN_BRACKET_RE = re.compile(r"\[[^\]\"\n]*\([^)\n]*\)[^\]\"\n]*\]")
ALLOWED_CODE_LANGS = {
    "bash",
    "css",
    "diff",
    "graphql",
    "html",
    "http",
    "javascript",
    "js",
    "json",
    "markdown",
    "md",
    "mermaid",
    "plaintext",
    "py",
    "python",
    "scss",
    "sh",
    "sparql",
    "sql",
    "text",
    "ts",
    "turtle",
    "typescript",
    "xml",
    "yaml",
    "yml",
    "zsh",
}


def collect_markdown_files(base: Path) -> list[Path]:
    # 저장소 루트 아래의 모든 마크다운 파일을 수집한다(.git, _site 등 제외).
    md_files: list[Path] = []
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in sorted(dirs) if not d.startswith(".") and d != "_site"]
        for filename in sorted(files):
            if filename.endswith(".md"):
                md_files.append(Path(root) / filename)
    return md_files


def strip_fenced_code(text: str) -> list[tuple[int, str]]:
    # 코드 블록 내부의 주석(#)을 헤딩으로 오인하지 않도록 펜스 구간을 건너뛰며 줄 번호를 유지한다.
    lines: list[tuple[int, str]] = []
    in_fence = False
    for idx, line in enumerate(text.splitlines(), start=1):
        if line.strip().startswith("```"):
            in_fence = not in_fence
            continue
        if not in_fence:
            lines.append((idx, line))
    return lines


def strip_front_matter(lines: list[tuple[int, str]]) -> list[tuple[int, str]]:
    # 문서 최상단의 YAML Front Matter(--- ... ---) 구간을 건너뛰어 본문 줄만 반환한다.
    if not lines or lines[0][1].strip() != "---":
        return lines
    for idx in range(1, len(lines)):
        if lines[idx][1].strip() == "---":
            return lines[idx + 1 :]
    return lines


def heading_slugs(text: str) -> set[str]:
    # 마크다운 헤딩으로부터 GitHub/kramdown 호환 앵커 슬러그 집합을 생성한다.
    slugs: set[str] = set()
    lines = strip_front_matter(strip_fenced_code(text))
    for _, line in lines:
        match = HEADING_RE.match(line)
        if not match:
            continue
        raw = re.sub(r"[`*_~]", "", match.group(2)).strip().lower()
        gh_slug = re.sub(r"\s+", "-", re.sub(r"[^\w가-힣\s-]", "", raw)).strip("-")
        if gh_slug:
            slugs.add(gh_slug)
        compact = re.sub(r"-+", "-", gh_slug)
        if compact:
            slugs.add(compact)
    return slugs


def lint_front_matter(path: Path, text: str, base: Path = ROOT) -> list[str]:
    # 포스트 마크다운 파일 상단의 YAML Front Matter 필수 필드(title, description, updated, tags)를 검증한다.
    errors: list[str] = []
    rel = path.relative_to(base)
    match = re.match(r"^---\n([\s\S]*?)\n---", text)
    if not match:
        return [f"{rel}: 상단 YAML Front Matter(--- ... ---)가 누락되었습니다."]
    fm = match.group(1)
    if not re.search(r"^title:\s*.+", fm, re.MULTILINE):
        errors.append(f"{rel}: Front Matter에 title이 누락되었습니다.")
    if not re.search(r"^description:\s*.+", fm, re.MULTILINE):
        errors.append(f"{rel}: Front Matter에 description이 누락되었습니다.")
    if not re.search(r"""^updated:\s*["']?\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}["']?\s*$""", fm, re.MULTILINE):
        errors.append(f'{rel}: Front Matter에 updated("YYYY-MM-DD HH:MM")가 누락되었거나 형식이 올바르지 않습니다.')
    if not re.search(r"^tags:\s*\n(?:\s*-\s*.+\n?)+", fm, re.MULTILINE):
        errors.append(f"{rel}: Front Matter에 tags 목록이 누락되었습니다.")
    return errors


def lint_code_fences(path: Path, text: str, base: Path = ROOT, require_lang: bool = True) -> list[str]:
    # 펜스 코드 블록의 짝 일치, 언어 태그 명시 여부, Rouge 지원 언어 태그 오타를 검증한다.
    errors: list[str] = []
    rel = path.relative_to(base)
    in_fence = False
    open_line = 0

    for ln, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if not stripped.startswith("```"):
            continue
        if not in_fence:
            in_fence = True
            open_line = ln
            lang_token = stripped[3:].strip().split()[0].lower() if stripped[3:].strip() else ""
            if require_lang and not lang_token:
                errors.append(
                    f"{rel}:{ln}: 코드 블록에 언어 태그가 없습니다 (예: ```typescript, ```yaml, ```text)."
                )
            elif lang_token and lang_token not in ALLOWED_CODE_LANGS:
                errors.append(
                    f"{rel}:{ln}: 지원되지 않거나 오타가 의심되는 코드 블록 언어 태그('{lang_token}')입니다."
                )
        else:
            in_fence = False

    if in_fence:
        errors.append(f"{rel}:{open_line}: 닫히지 않은 코드 블록(```)이 있습니다.")

    return errors


def lint_post_structure(path: Path, text: str, base: Path = ROOT) -> list[str]:
    # 블로그 본문(*/*.md)의 H1, kramdown 목차, H2 순차 번호, 헤딩 깊이 점프를 검증한다.
    errors: list[str] = []
    rel = path.relative_to(base)
    lines = strip_front_matter(strip_fenced_code(text))

    # 1. 본문 첫 비공백 줄에 H1 제목이 하나만 있는지 확인한다.
    first_non_empty = next(((ln, l) for ln, l in lines if l.strip()), None)
    h1_lines = [(ln, l) for ln, l in lines if l.startswith("# ")]
    if len(h1_lines) != 1 or first_non_empty is None or h1_lines[0][0] != first_non_empty[0]:
        errors.append(f"{rel}: 본문 첫 줄에 H1(# 제목)이 정확히 1개 있어야 합니다.")

    # 2. kramdown 자동 목차({: .no_toc } + {:toc}) 설정 여부를 확인한다.
    if "{: .no_toc }" not in text or "{:toc}" not in text:
        errors.append(f"{rel}: kramdown 자동 목차({{: .no_toc }}, {{:toc}})가 누락되었습니다.")

    # 3. 헤딩 계층 점프 여부와 H2 순차 번호(1, 2, ..., N)를 검증한다.
    prev_level = 0
    expected_h2_num = 1
    for ln, line in lines:
        match = HEADING_RE.match(line)
        if not match:
            continue
        level = len(match.group(1))
        title = match.group(2).strip()

        if prev_level > 0 and level > prev_level + 1:
            errors.append(f"{rel}:{ln}: 헤딩 레벨이 H{prev_level}에서 H{level}로 건너뛰었습니다 ('{title}').")
        prev_level = level

        if level != 2 or title == "목차":
            continue

        num_match = H2_NUMBER_RE.match(title)
        if not num_match:
            errors.append(f"{rel}:{ln}: H2 제목은 '{expected_h2_num}. ...' 형식으로 번호를 붙여야 합니다 ('{title}').")
            expected_h2_num += 1
            continue

        actual_num = int(num_match.group(1))
        rest_title = num_match.group(2).strip()
        if actual_num != expected_h2_num:
            errors.append(
                f"{rel}:{ln}: H2 번호 순서가 어긋났습니다 (기대: {expected_h2_num}., 실제: {actual_num}. '{title}')."
            )
            expected_h2_num = actual_num + 1
        else:
            expected_h2_num += 1

        # 절 번호와 'N단계' 번호가 서로 어긋나는 이중 번호 표기를 방지한다.
        stage_match = STAGE_NUMBER_RE.match(rest_title)
        if stage_match and int(stage_match.group(1)) != actual_num:
            errors.append(
                f"{rel}:{ln}: H2 번호({actual_num}.)와 단계 번호({stage_match.group(1)}단계)가 충돌합니다 ('{title}')."
            )

    return errors


def lint_links_and_blocks(path: Path, text: str, base: Path = ROOT) -> list[str]:
    # 로컬 상대 링크(마크다운·HTML)·해시 앵커·SVG XML·<details> HTML 블록의 정합성을 검증한다.
    errors: list[str] = []
    rel = path.relative_to(base)
    stripped = FENCED_CODE_RE.sub("", text)
    self_slugs = heading_slugs(text)
    slug_cache: dict[Path, set[str]] = {path.resolve(): self_slugs}

    raw_targets = LINK_RE.findall(stripped) + HTML_LINK_RE.findall(stripped)
    for raw_target in raw_targets:
        target = raw_target.strip().split()[0]
        if not target or target.startswith(("http://", "https://", "mailto:", "javascript:", "data:")):
            continue

        # 동일 문서 내 해시 앵커(#section) 존재 여부를 검증한다.
        if target.startswith("#"):
            anchor = unquote(target[1:]).strip().lower()
            if anchor and anchor not in self_slugs:
                errors.append(f"{rel}: 문서 내 깨진 앵커 링크 '{target}'")
            continue

        path_part, _, fragment = target.partition("#")
        file_part = unquote(path_part.split("?", 1)[0])
        if not file_part:
            continue

        resolved = (base / file_part.lstrip("/")).resolve() if file_part.startswith("/") else (path.parent / file_part).resolve()
        if not resolved.exists():
            errors.append(f"{rel}: 깨진 로컬 링크 '{target}'")
            continue

        if resolved.suffix.lower() == ".svg":
            try:
                ET.parse(resolved)
            except ET.ParseError as exc:
                errors.append(f"{rel}: SVG XML 파싱 오류 '{target}' ({exc})")
        elif fragment and resolved.suffix.lower() == ".md":
            if resolved not in slug_cache:
                slug_cache[resolved] = heading_slugs(resolved.read_text(encoding="utf-8"))
            anchor = unquote(fragment).strip().lower()
            if anchor and anchor not in slug_cache[resolved]:
                errors.append(f"{rel}: 대상 문서에 없는 앵커 링크 '{target}'")

    for block in DETAILS_RE.findall(stripped):
        try:
            ET.fromstring(block)
        except ET.ParseError as exc:
            errors.append(f"{rel}: <details> HTML 파싱 오류 ({exc})")

    return errors


def lint_readme_sync(post_files: list[Path], readme_path: Path, base: Path = ROOT) -> list[str]:
    # 모든 블로그 포스트(*/*.md)가 README.md 목차에 링크되어 있는지 검증한다.
    if not readme_path.exists():
        return ["README.md 파일이 없습니다."]
    readme_text = readme_path.read_text(encoding="utf-8")
    linked = {target.split("#", 1)[0].strip() for target in LINK_RE.findall(readme_text)}
    errors: list[str] = []
    for post in post_files:
        rel_posix = post.relative_to(base).as_posix()
        if rel_posix not in linked:
            errors.append(f"README.md: 포스트 링크가 누락되었습니다 ('{rel_posix}').")
    return errors


def split_table_cells(row: str) -> list[str]:
    # 이스케이프된 파이프(\|)를 보호하면서 마크다운 표 한 행의 셀 목록을 분리한다.
    trimmed = row.strip()
    if trimmed.startswith("|"):
        trimmed = trimmed[1:]
    if trimmed.endswith("|"):
        trimmed = trimmed[:-1]
    return [cell.strip() for cell in re.split(r"(?<!\\)\|", trimmed)]


def lint_tables(path: Path, text: str, base: Path = ROOT) -> list[str]:
    # 마크다운 표의 빈 줄 경계, 구분선 형식, 모든 행의 컬럼 수 일치를 검증한다.
    errors: list[str] = []
    rel = path.relative_to(base)
    lines = strip_fenced_code(text)
    raw_lines = text.splitlines()

    i = 0
    while i < len(lines):
        ln, line = lines[i]
        if not line.strip().startswith("|"):
            i += 1
            continue

        # 연속된 표 블록을 한 번에 수집한다.
        block: list[tuple[int, str]] = []
        while i < len(lines) and lines[i][1].strip().startswith("|"):
            block.append(lines[i])
            i += 1

        start_ln = block[0][0]
        if start_ln > 1 and raw_lines[start_ln - 2].strip() != "":
            errors.append(f"{rel}:{start_ln}: 마크다운 표 앞에는 빈 줄이 있어야 kramdown 렌더링이 깨지지 않습니다.")

        if len(block) < 2:
            errors.append(f"{rel}:{start_ln}: 마크다운 표에 헤더 구분선(|---|)이 누락되었습니다.")
            continue

        header_cells = split_table_cells(block[0][1])
        sep_cells = split_table_cells(block[1][1])
        expected_cols = len(header_cells)

        if len(sep_cells) != expected_cols or not all(TABLE_SEP_CELL_RE.match(c) for c in sep_cells):
            errors.append(
                f"{rel}:{block[1][0]}: 표 구분선 형식이 올바르지 않거나 컬럼 수가 헤더({expected_cols})와 다릅니다."
            )

        for row_ln, row_text in block:
            stripped = row_text.strip()
            if not stripped.endswith("|"):
                errors.append(f"{rel}:{row_ln}: 표 행이 '|'로 닫히지 않았습니다.")
            cols = len(split_table_cells(stripped))
            if cols != expected_cols:
                errors.append(f"{rel}:{row_ln}: 표 컬럼 수 불일치 (기대: {expected_cols}, 실제: {cols}).")

    return errors


def lint_mermaid(path: Path, text: str, base: Path = ROOT) -> list[str]:
    # Mermaid 코드 블록의 다이어그램 선언, subgraph/end 짝, 괄호·따옴표 균형을 검증한다.
    errors: list[str] = []
    rel = path.relative_to(base)

    for idx, match in enumerate(MERMAID_BLOCK_RE.finditer(text), start=1):
        body = match.group(1)
        start_ln = text[: match.start()].count("\n") + 1
        content_lines = [l.strip() for l in body.splitlines() if l.strip() and not l.strip().startswith("%%")]

        if not content_lines:
            errors.append(f"{rel}:{start_ln}: Mermaid 블록 #{idx}가 비어 있습니다.")
            continue

        first_token = content_lines[0].split()[0]
        if first_token not in MERMAID_VALID_HEADERS:
            errors.append(
                f"{rel}:{start_ln}: Mermaid 블록 #{idx}의 시작 선언('{first_token}')이 지원 다이어그램 형식이 아닙니다."
            )

        # subgraph / end 블록 짝과 줄별 따옴표·괄호 깨짐을 점검한다.
        block_depth = 0
        for offset, line in enumerate(body.splitlines(), start=1):
            stripped = line.strip()
            if not stripped or stripped.startswith("%%"):
                continue
            if re.match(r"^(subgraph|loop|alt|opt|par|critical|break|rect)\b", stripped):
                block_depth += 1
            elif stripped == "end":
                block_depth -= 1
                if block_depth < 0:
                    errors.append(f"{rel}:{start_ln + offset}: Mermaid 블록 #{idx}에 짝 없는 'end'가 있습니다.")
            if stripped.count('"') % 2 != 0:
                errors.append(f"{rel}:{start_ln + offset}: Mermaid 블록 #{idx}에 닫히지 않은 큰따옴표가 있습니다.")
            if first_token in ("flowchart", "graph") and UNQUOTED_PAREN_IN_BRACKET_RE.search(stripped):
                errors.append(
                    f"{rel}:{start_ln + offset}: Mermaid 노드 라벨 안의 괄호는 큰따옴표로 감싸야 합니다 ('{stripped}')."
                )

        if block_depth > 0:
            errors.append(f"{rel}:{start_ln}: Mermaid 블록 #{idx}에 닫히지 않은 subgraph/블록({block_depth}개)이 있습니다.")

    return errors


def main() -> int:
    # 모든 마크다운 파일을 순회해 오류를 수집하고, 하나라도 있으면 비정상 종료한다.
    md_files = collect_markdown_files(ROOT)
    post_files = [p for p in md_files if p.parent != ROOT]
    all_errors: list[str] = []

    for md_path in md_files:
        text = md_path.read_text(encoding="utf-8")
        # 저장소 루트의 안내 문서(README.md, AGENTS.md 등)는 포스트 전용 구조 검증에서 제외한다.
        is_post = md_path.parent != ROOT
        if is_post:
            all_errors.extend(lint_front_matter(md_path, text))
            all_errors.extend(lint_post_structure(md_path, text))
        all_errors.extend(lint_code_fences(md_path, text, require_lang=is_post))
        all_errors.extend(lint_links_and_blocks(md_path, text))
        all_errors.extend(lint_tables(md_path, text))
        all_errors.extend(lint_mermaid(md_path, text))

    all_errors.extend(lint_readme_sync(post_files, ROOT / "README.md"))

    if all_errors:
        print("Markdown lint failed:", file=sys.stderr)
        for err in all_errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"Markdown lint passed ({len(md_files)} files checked).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
