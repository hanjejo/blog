#!/usr/bin/env python3
"""블로그 마크다운 목차 순서·헤딩 계층·상대 링크·SVG·details 블록 검증 린터."""

from __future__ import annotations

import os
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FENCED_CODE_RE = re.compile(r"^```.*?^```[ \t]*$", re.MULTILINE | re.DOTALL)
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")
H2_NUMBER_RE = re.compile(r"^(\d+)\.\s+(.*)$")
STAGE_NUMBER_RE = re.compile(r"^(\d+)단계\b")
LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")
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


def collect_markdown_files(base: Path) -> list[Path]:
    # 저장소 루트 아래의 모든 마크다운 파일을 수집한다(.git 등 숨김 디렉토리 제외).
    md_files: list[Path] = []
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in sorted(dirs) if not d.startswith(".")]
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


def lint_post_structure(path: Path, text: str) -> list[str]:
    # 블로그 본문(*/*.md)의 H1, kramdown 목차, H2 순차 번호, 헤딩 깊이 점프를 검증한다.
    errors: list[str] = []
    rel = path.relative_to(ROOT)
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


def lint_links_and_blocks(path: Path, text: str) -> list[str]:
    # 로컬 상대 링크·SVG XML·<details> HTML 블록의 정합성을 검증한다.
    errors: list[str] = []
    rel = path.relative_to(ROOT)
    stripped = FENCED_CODE_RE.sub("", text)

    for target in LINK_RE.findall(stripped):
        if target.startswith(("http://", "https://", "mailto:", "#")):
            continue
        target_file = target.split("#", 1)[0]
        resolved = (path.parent / target_file).resolve()
        if not resolved.exists():
            errors.append(f"{rel}: 깨진 로컬 링크 '{target}'")
            continue
        if resolved.suffix.lower() == ".svg":
            try:
                ET.parse(resolved)
            except ET.ParseError as exc:
                errors.append(f"{rel}: SVG XML 파싱 오류 '{target}' ({exc})")

    for block in DETAILS_RE.findall(stripped):
        try:
            ET.fromstring(block)
        except ET.ParseError as exc:
            errors.append(f"{rel}: <details> HTML 파싱 오류 ({exc})")

    return errors


def split_table_cells(row: str) -> list[str]:
    # 이스케이프된 파이프(\|)를 보호하면서 마크다운 표 한 행의 셀 목록을 분리한다.
    trimmed = row.strip()
    if trimmed.startswith("|"):
        trimmed = trimmed[1:]
    if trimmed.endswith("|"):
        trimmed = trimmed[:-1]
    return [cell.strip() for cell in re.split(r"(?<!\\)\|", trimmed)]


def lint_tables(path: Path, text: str) -> list[str]:
    # 마크다운 표의 빈 줄 경계, 구분선 형식, 모든 행의 컬럼 수 일치를 검증한다.
    errors: list[str] = []
    rel = path.relative_to(ROOT)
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


def lint_mermaid(path: Path, text: str) -> list[str]:
    # Mermaid 코드 블록의 다이어그램 선언, subgraph/end 짝, 괄호·따옴표 균형을 검증한다.
    errors: list[str] = []
    rel = path.relative_to(ROOT)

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
    all_errors: list[str] = []

    for md_path in md_files:
        text = md_path.read_text(encoding="utf-8")
        # 저장소 루트의 안내 문서(README.md, AGENTS.md 등)는 포스트 전용 구조 검증에서 제외한다.
        if md_path.parent != ROOT:
            all_errors.extend(lint_post_structure(md_path, text))
        all_errors.extend(lint_links_and_blocks(md_path, text))
        all_errors.extend(lint_tables(md_path, text))
        all_errors.extend(lint_mermaid(md_path, text))

    if all_errors:
        print("Markdown lint failed:", file=sys.stderr)
        for err in all_errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"Markdown lint passed ({len(md_files)} files checked).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
