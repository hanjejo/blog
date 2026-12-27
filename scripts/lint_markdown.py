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


def lint_post_structure(path: Path, text: str) -> list[str]:
    # 블로그 본문(*/*.md)의 H1, kramdown 목차, H2 순차 번호, 헤딩 깊이 점프를 검증한다.
    errors: list[str] = []
    rel = path.relative_to(ROOT)
    lines = strip_fenced_code(text)

    # 1. 문서 첫 줄에 H1 제목이 하나만 있는지 확인한다.
    h1_lines = [(ln, l) for ln, l in lines if l.startswith("# ")]
    if len(h1_lines) != 1 or h1_lines[0][0] != 1:
        errors.append(f"{rel}: 첫 줄에 H1(# 제목)이 정확히 1개 있어야 합니다.")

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


def main() -> int:
    # 모든 마크다운 파일을 순회해 오류를 수집하고, 하나라도 있으면 비정상 종료한다.
    md_files = collect_markdown_files(ROOT)
    all_errors: list[str] = []

    for md_path in md_files:
        text = md_path.read_text(encoding="utf-8")
        if md_path.name != "README.md":
            all_errors.extend(lint_post_structure(md_path, text))
        all_errors.extend(lint_links_and_blocks(md_path, text))

    if all_errors:
        print("Markdown lint failed:", file=sys.stderr)
        for err in all_errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"Markdown lint passed ({len(md_files)} files checked).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
