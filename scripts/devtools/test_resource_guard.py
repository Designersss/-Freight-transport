import tempfile
import unittest
from pathlib import Path

from resource_guard import MIB, budget, inspect_scope


class ResourceGuardTest(unittest.TestCase):
    def test_controlled_excludes_infrastructure(self):
        self.assertEqual(budget("controlled"), (288, 2048 * MIB))
        self.assertEqual(budget("orders"), (392, 2656 * MIB))
        self.assertEqual(budget("restore"), (144, 896 * MIB))

    def test_rejects_shared_slice_before_exhaustion(self):
        with tempfile.TemporaryDirectory() as directory:
            scope = Path(directory)
            for name, value in {
                "pids.max": 512,
                "pids.current": 307,
                "memory.max": 3072 * MIB,
                "memory.current": 2073 * MIB,
            }.items():
                (scope / name).write_text(str(value))
            self.assertEqual(len(inspect_scope(scope, *budget("orders"))), 2)

    def test_accepts_sufficient_resources_and_unlimited_child(self):
        with tempfile.TemporaryDirectory() as directory:
            scope = Path(directory)
            for name, value in {
                "pids.max": 1024,
                "pids.current": 300,
                "memory.max": "max",
                "memory.current": 1024 * MIB,
            }.items():
                (scope / name).write_text(str(value))
            self.assertEqual(inspect_scope(scope, *budget("orders")), [])

    def test_missing_counter_fails_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(FileNotFoundError):
                inspect_scope(Path(directory), *budget("orders"))


if __name__ == "__main__":
    unittest.main()
