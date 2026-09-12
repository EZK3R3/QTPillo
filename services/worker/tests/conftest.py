"""Paths for the uninstalled, package=false worker in local pytest runs."""

import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "services", "worker", "src"))
sys.path.insert(0, os.path.join(ROOT, "packages", "pixelguard", "src"))
