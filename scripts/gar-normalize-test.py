"""Synthetic ZIP fixtures for the offline GAR normalizer."""

import hashlib
import json
import runpy
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from xml.sax.saxutils import quoteattr

SCRIPT = Path(__file__).with_name("gar-normalize.py")
normalize = runpy.run_path(str(SCRIPT))["normalize"]
RELEASE = "2026-11-27"
REGION_GUID = "11111111-1111-4111-8111-111111111111"
CITY_GUID = "22222222-2222-4222-8222-222222222222"
VILLAGE_GUID = "33333333-3333-4333-8333-333333333333"
INACTIVE_GUID = "44444444-4444-4444-8444-444444444444"
SUFFIX = "_20261127_00000000-0000-4000-8000-000000000001.XML"


def address(key, guid, level, name, kind, active="1", actual="1"):
    fields = dict(OBJECTID=key, OBJECTGUID=guid, LEVEL=level, NAME=name,
                  TYPENAME=kind, ISACTIVE=active, ISACTUAL=actual)
    attrs = " ".join(f"{k}={quoteattr(v)}" for k, v in fields.items())
    return f"<OBJECT {attrs}/>"


def hierarchy(key, path, active="1"):
    return f'<ITEM OBJECTID="{key}" PATH="{path}" ISACTIVE="{active}"/>'


class NormalizeTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.archive = self.directory / "source.zip"
        self.addresses = [
            address("1", REGION_GUID, "1", "Тестовая", "обл"),
            address("2", CITY_GUID, "5", "Город", "г"),
            address("3", VILLAGE_GUID, "6", "Село & сад", "с"),
            address("2", CITY_GUID, "5", "Старое", "г", actual="0"),
            address("4", INACTIVE_GUID, "6", "Старое село", "с", active="0"),
            address("5", INACTIVE_GUID, "4", "Поселение", "сп"),
        ]
        self.links = [hierarchy("2", "1.2"), hierarchy("3", "1.7.3")]

    def write(self, *, xml=None, extra=False, include_hierarchy=True):
        if xml is None:
            xml = "<ADDRESSOBJECTS>" + "".join(self.addresses) + "</ADDRESSOBJECTS>"
        with zipfile.ZipFile(self.archive, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("62/AS_ADDR_OBJ" + SUFFIX, xml)
            if extra:
                archive.writestr("62/AS_ADDR_OBJ" + SUFFIX.replace("0001.XML", "0002.XML"), xml)
            if include_hierarchy:
                archive.writestr("62/AS_ADM_HIERARCHY" + SUFFIX,
                                 "<ITEMS>" + "".join(self.links) + "</ITEMS>")
            archive.writestr("62/AS_HOUSES" + SUFFIX, "not an XML file")
        return hashlib.sha256(self.archive.read_bytes()).hexdigest()

    def load(self, digest, codes=None):
        return normalize(self.archive, codes or ["62"], RELEASE, digest)

    def test_normalizes_and_preserves_identity(self):
        digest = self.write()
        payload, omitted = self.load(digest)
        self.assertEqual(self.load(digest), (payload, omitted))
        self.assertEqual(omitted, 1)
        self.assertEqual(json.loads(payload), {
            "version": 1, "releaseDate": RELEASE, "archiveSha256": digest,
            "regions": [{"sourceId": REGION_GUID, "name": "Тестовая обл", "active": True}],
            "localities": [
                {"sourceId": CITY_GUID, "name": "Город г", "active": True, "regionSourceId": REGION_GUID},
                {"sourceId": VILLAGE_GUID, "name": "Село & сад с", "active": True, "regionSourceId": REGION_GUID},
            ],
        })

    def test_hash_mismatch(self):
        self.write()
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            self.load("0" * 64)

    def test_missing_and_duplicate_members(self):
        for options in ({"extra": True}, {"include_hierarchy": False}):
            with self.subTest(options=options), self.assertRaisesRegex(ValueError, "exactly one"):
                self.load(self.write(**options))

    def test_missing_active_hierarchy(self):
        self.links.pop()
        with self.assertRaisesRegex(ValueError, "no administrative path"):
            self.load(self.write())

    def test_duplicate_active_hierarchy(self):
        self.links.append(self.links[0])
        with self.assertRaisesRegex(ValueError, "Ambiguous locality hierarchy"):
            self.load(self.write())

    def test_duplicate_object(self):
        self.addresses.append(self.addresses[1])
        with self.assertRaisesRegex(ValueError, "Duplicate current OBJECTID"):
            self.load(self.write())

    def test_invalid_path(self):
        self.links[0] = hierarchy("2", "1.2.2")
        with self.assertRaisesRegex(ValueError, "Invalid administrative path"):
            self.load(self.write())

    def test_dtd_is_rejected(self):
        digest = self.write(xml='<!DOCTYPE ADDRESSOBJECTS [<!ENTITY x SYSTEM "file:///nonexistent">]><ADDRESSOBJECTS/>')
        with self.assertRaisesRegex(ValueError, "DTD"):
            self.load(digest)

    def test_cli_wont_overwrite(self):
        digest = self.write()
        output = self.directory / "snapshot.json"
        cmd = [sys.executable, str(SCRIPT), "--archive", str(self.archive),
               "--sha256", digest, "--release", RELEASE, "--regions", "62",
               "--output", str(output)]
        first = subprocess.run(cmd, capture_output=True, check=False)
        self.assertEqual(first.returncode, 0, first.stderr.decode())
        before = output.read_bytes()
        second = subprocess.run(cmd, capture_output=True, check=False)
        self.assertNotEqual(second.returncode, 0)
        self.assertEqual(output.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
