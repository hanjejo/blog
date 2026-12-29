#!/usr/bin/env python3
"""마크다운 린터 및 Jekyll 빌드 검증 스크립트 단위 테스트."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import lint_markdown  # noqa: E402
import verify_jekyll_site  # noqa: E402


class LintMarkdownTests(unittest.TestCase):
    def test_코드_블록_언어_누락과_오타를_검출한다(self) -> None:
        # Arrange: 언어 누락과 오타(typescirpt)가 포함된 포스트 본문을 준비한다.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            post = base / "eda" / "sample.md"
            post.parent.mkdir(parents=True)
            content = "```\nconst x = 1;\n```\n\n```typescirpt\nconst y = 2;\n```\n"

            # Act: 코드 펜스 린트를 실행한다.
            errors = lint_markdown.lint_code_fences(post, content, base=base, require_lang=True)

            # Assert: 언어 누락과 오타 두 가지 모두 오류로 보고된다.
            self.assertEqual(len(errors), 2)
            self.assertIn("언어 태그가 없습니다", errors[0])
            self.assertIn("typescirpt", errors[1])

    def test_깨진_상대_링크와_존재하지_않는_앵커를_검출한다(self) -> None:
        # Arrange: 정상 헤딩 1개와 깨진 파일·내부 앵커·외부 앵커 링크를 포함한 문서를 준비한다.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            post = base / "topic" / "post.md"
            other = base / "topic" / "other.md"
            post.parent.mkdir(parents=True)
            other.write_text("# 다른 글\n\n## 1. 실제 절\n", encoding="utf-8")
            content = (
                "# 제목\n\n"
                "## 1. 소개\n\n"
                "[깨진 파일](missing.md)\n"
                "[깨진 내부 앵커](#없는-절)\n"
                "[깨진 외부 앵커](other.md#없는-절)\n"
                '<a href="missing.svg">깨진 HTML 링크</a>\n'
            )

            # Act: 링크 및 블록 린트를 실행한다.
            errors = lint_markdown.lint_links_and_blocks(post, content, base=base)

            # Assert: 4개의 깨진 링크·앵커가 모두 검출된다.
            self.assertEqual(len(errors), 4)

    def test_README에_누락된_포스트를_검출한다(self) -> None:
        # Arrange: 포스트 2개 중 1개만 README에 링크된 디렉토리를 구성한다.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            p1 = base / "eda" / "eda.md"
            p2 = base / "arch" / "arch.md"
            p1.parent.mkdir(parents=True)
            p2.parent.mkdir(parents=True)
            p1.write_text("# EDA\n", encoding="utf-8")
            p2.write_text("# Arch\n", encoding="utf-8")
            readme = base / "README.md"
            readme.write_text("- [EDA](eda/eda.md)\n", encoding="utf-8")

            # Act: README 동기화 검증을 실행한다.
            errors = lint_markdown.lint_readme_sync([p1, p2], readme, base=base)

            # Assert: 누락된 arch/arch.md만 오류로 보고된다.
            self.assertEqual(len(errors), 1)
            self.assertIn("arch/arch.md", errors[0])

    def test_Front_Matter_updated_누락과_형식_오류를_검출한다(self) -> None:
        # Arrange: updated가 누락된 문서, 날짜만 있는 문서, 정상 YYYY-MM-DD HH:MM 문서를 준비한다.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            post = base / "eda" / "sample.md"
            post.parent.mkdir(parents=True)
            missing_updated = '---\ntitle: "제목"\ndescription: 설명\ntags:\n  - EDA\n---\n'
            bad_format = '---\ntitle: "제목"\ndescription: 설명\nupdated: "2026-12-29"\ntags:\n  - EDA\n---\n'
            valid = '---\ntitle: "제목"\ndescription: 설명\nupdated: "2026-12-29 06:11"\ntags:\n  - EDA\n---\n'

            # Act: 각 문서에 대해 Front Matter 린트를 실행한다.
            err_missing = lint_markdown.lint_front_matter(post, missing_updated, base=base)
            err_bad = lint_markdown.lint_front_matter(post, bad_format, base=base)
            err_valid = lint_markdown.lint_front_matter(post, valid, base=base)

            # Assert: 누락·오형식은 오류를 보고하고 정상 형식은 통과한다.
            self.assertEqual(len(err_missing), 1)
            self.assertIn("updated", err_missing[0])
            self.assertEqual(len(err_bad), 1)
            self.assertIn("updated", err_bad[0])
            self.assertEqual(err_valid, [])


class VerifyJekyllSiteTests(unittest.TestCase):
    def test_Rouge_토큰_누락과_깨진_HTML_링크와_미치환_Liquid를_검출한다(self) -> None:
        # Arrange: Rouge 토큰이 빠진 코드 블록, 깨진 href/src, 미치환 Liquid가 포함된 _site를 구성한다.
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            site = Path(tmp) / "_site"
            (repo / "eda").mkdir(parents=True)
            (site / "eda").mkdir(parents=True)
            (repo / "eda" / "eda.md").write_text("# EDA\n", encoding="utf-8")
            (site / "eda" / "eda.html").write_text(
                "<html><body>"
                '<a href="/blog/missing.html">깨진 링크</a>'
                '<img src="img/nope.svg" />'
                "<p>{{ site.unrendered }}</p>"
                '<div class="language-typescript highlighter-rouge">'
                '<div class="highlight"><pre class="highlight"><code>const x = 1;</code></pre></div></div>'
                "</body></html>",
                encoding="utf-8",
            )

            # Act: 빌드 산출물 검증을 실행한다.
            errors = verify_jekyll_site.verify_site(site, repo, baseurl="/blog")

            # Assert: 깨진 링크 2건, 미치환 Liquid 1건, Rouge 토큰 누락 1건이 모두 검출된다.
            self.assertEqual(len(errors), 4)
            joined = "\n".join(errors)
            self.assertIn("missing.html", joined)
            self.assertIn("nope.svg", joined)
            self.assertIn("Liquid", joined)
            self.assertIn("Rouge 하이라이팅 토큰", joined)

    def test_정상_빌드된_HTML과_Rouge_하이라이팅은_통과한다(self) -> None:
        # Arrange: 정상 링크·이미지·Rouge 토큰을 갖춘 _site를 구성한다.
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            site = Path(tmp) / "_site"
            (repo / "eda").mkdir(parents=True)
            (site / "eda" / "img").mkdir(parents=True)
            (repo / "eda" / "eda.md").write_text("# EDA\n", encoding="utf-8")
            (site / "index.html").write_text("<html><body>home</body></html>", encoding="utf-8")
            (site / "eda" / "img" / "ok.svg").write_text("<svg/>", encoding="utf-8")
            (site / "eda" / "eda.html").write_text(
                "<html><body>"
                '<h2 id="intro">소개</h2>'
                '<a href="/blog/">홈</a>'
                '<a href="#intro">소개로</a>'
                '<img src="img/ok.svg" />'
                '<div class="language-typescript highlighter-rouge">'
                '<div class="highlight"><pre class="highlight"><code><span class="kd">const</span> x = 1;</code></pre></div></div>'
                "</body></html>",
                encoding="utf-8",
            )

            # Act: 빌드 산출물 검증을 실행한다.
            errors = verify_jekyll_site.verify_site(site, repo, baseurl="/blog")

            # Assert: 오류가 0건이다.
            self.assertEqual(errors, [])


if __name__ == "__main__":
    unittest.main()
