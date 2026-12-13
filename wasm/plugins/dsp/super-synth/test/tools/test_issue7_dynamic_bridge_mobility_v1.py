"""Unittest-discoverable loader for the approved hyphenated test entry point."""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path


TEST_PATH = Path(__file__).with_name("test-issue7-dynamic-bridge-mobility-v1.py")
SPEC = importlib.util.spec_from_file_location("issue7_dynamic_bridge_mobility_tests", TEST_PATH)
TEST_MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = TEST_MODULE
SPEC.loader.exec_module(TEST_MODULE)


def load_tests(loader, tests, pattern):
    return loader.loadTestsFromModule(TEST_MODULE)
