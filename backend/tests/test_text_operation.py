import unittest

from app.services.text_operation import apply_operation, transform_operations


class TextOperationTests(unittest.TestCase):
    def assert_converges(self, source, first, second):
        first_after_second, second_after_first = transform_operations(first, second)
        first_order = apply_operation(
            first_after_second, apply_operation(second, source)
        )
        second_order = apply_operation(
            second_after_first, apply_operation(first, source)
        )
        self.assertEqual(first_order, second_order)

    def test_concurrent_insertions_at_different_positions(self):
        self.assert_converges(
            "abcd",
            [{"retain": 1}, {"insert": "X"}, {"retain": 3}],
            [{"retain": 3}, {"insert": "Y"}, {"retain": 1}],
        )

    def test_concurrent_insertions_at_same_position(self):
        self.assert_converges(
            "abcd",
            [{"retain": 1}, {"insert": "X"}, {"retain": 3}],
            [{"retain": 1}, {"insert": "Y"}, {"retain": 3}],
        )

    def test_overlapping_deletions(self):
        self.assert_converges(
            "abcdef",
            [{"retain": 1}, {"delete": 3}, {"retain": 2}],
            [{"retain": 3}, {"delete": 2}, {"retain": 1}],
        )

    def test_concurrent_replacements(self):
        self.assert_converges(
            "abcdef",
            [{"retain": 1}, {"delete": 2}, {"insert": "X"}, {"retain": 3}],
            [{"retain": 2}, {"delete": 2}, {"insert": "Y"}, {"retain": 2}],
        )

    def test_unicode_insertions_use_browser_utf16_positions(self):
        self.assert_converges(
            "a🙂bc",
            [{"retain": 3}, {"insert": "X"}, {"retain": 2}],
            [{"retain": 4}, {"insert": "Y"}, {"retain": 1}],
        )


if __name__ == "__main__":
    unittest.main()
