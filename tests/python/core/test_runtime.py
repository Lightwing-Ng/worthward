"""Tests for supported Python runtime validation. Code version: v0.3.0."""

from __future__ import annotations

import unittest

from app.core.runtime import require_supported_python


class RuntimeVersionTests(unittest.TestCase):
    def test_accepts_python_314_patch_releases(self) -> None:
        for patch in (0, 3, 12):
            with self.subTest(patch=patch):
                require_supported_python((3, 14, patch))

    def test_accepts_newer_versions_without_an_upper_bound(self) -> None:
        for version in ((3, 15, 0), (3, 20, 1), (4, 0, 0)):
            with self.subTest(version=version):
                require_supported_python(version)

    def test_rejects_unsupported_python_versions_with_detected_version(self) -> None:
        for version in ((3, 12, 9), (3, 13, 12)):
            with self.subTest(version=version):
                with self.assertRaises(RuntimeError) as error:
                    require_supported_python(version)
                detected = ".".join(map(str, version))
                self.assertEqual(
                    str(error.exception),
                    f"Worthward requires Python 3.14 or newer. Detected Python {detected}.",
                )


if __name__ == "__main__":
    unittest.main()
