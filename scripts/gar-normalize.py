"""Offline candidate GAR ZIP adapter; never writes to the database."""

import argparse
import datetime
import hashlib
import json
import re
import sys
import uuid
import zipfile
from pathlib import Path
from xml.parsers import expat

MAX_MEMBER = 2 * 1024**3
MAX_PAYLOAD = 64 * 1024**2
MAX_LOCALITIES = 300_000
CHUNK = 1024**2


def reject_dtd(*_):
    raise ValueError("DTD and external entities are forbidden")


def read_rows(archive, member, root, row, callback):
    if member.file_size > MAX_MEMBER:
        raise ValueError("XML member exceeds size limit")
    parser = expat.ParserCreate()
    parser.StartDoctypeDeclHandler = reject_dtd
    parser.ExternalEntityRefHandler = reject_dtd
    depth = 0

    def start(name, attrs):
        nonlocal depth
        if depth == 0 and name != root:
            raise ValueError("Unexpected XML root")
        if depth == 1:
            if name != row:
                raise ValueError("Unexpected XML row")
            callback(attrs)
        if depth > 1:
            raise ValueError("Unexpected nested XML")
        depth += 1

    def end(_):
        nonlocal depth
        depth -= 1

    parser.StartElementHandler = start
    parser.EndElementHandler = end
    total = 0
    with archive.open(member) as stream:
        while chunk := stream.read(CHUNK):
            total += len(chunk)
            if total > MAX_MEMBER:
                raise ValueError("XML stream exceeds size limit")
            parser.Parse(chunk, False)
        parser.Parse(b"", True)


def member_for(archive, code, prefix):
    pattern = re.compile(
        rf"{code}/{prefix}_[0-9]{{8}}_[0-9a-fA-F-]{{36}}\.XML",
        re.IGNORECASE,
    )
    matches = [
        item for item in archive.infolist()
        if pattern.fullmatch(item.filename)
    ]
    if len(matches) != 1:
        raise ValueError(f"Expected exactly one {prefix} file for {code}")
    return matches[0]


def object_id(value):
    if not re.fullmatch(r"[1-9][0-9]{0,18}", value):
        raise ValueError("Invalid OBJECTID")
    return value


def flag(value):
    if value not in ("0", "1"):
        raise ValueError("Invalid GAR flag")
    return value == "1"


def read_region(archive, code):
    regions = {}
    localities = {}
    seen = set()

    def address(attrs):
        if not flag(attrs["ISACTUAL"]):
            return
        level = attrs["LEVEL"]
        if level not in ("1", "5", "6"):
            return
        key = object_id(attrs["OBJECTID"])
        guid = str(uuid.UUID(attrs["OBJECTGUID"]))
        if key in seen:
            raise ValueError("Duplicate current OBJECTID")
        seen.add(key)
        name = f'{attrs["NAME"]} {attrs["TYPENAME"]}'.strip()
        if not name or len(name.encode("utf-16-le")) // 2 > 300:
            raise ValueError("Invalid object name")
        item = {"sourceId": guid, "name": name, "active": flag(attrs["ISACTIVE"])}
        if level == "1":
            regions[key] = item
        else:
            localities[key] = item
        if len(localities) > MAX_LOCALITIES:
            raise ValueError("Too many localities")

    read_rows(
        archive, member_for(archive, code, "AS_ADDR_OBJ"),
        "ADDRESSOBJECTS", "OBJECT", address,
    )
    active_regions = {key for key, item in regions.items() if item["active"]}
    if len(active_regions) != 1:
        raise ValueError("Expected one active region in selected folder")

    links = {}

    def hierarchy(attrs):
        if not flag(attrs["ISACTIVE"]):
            return
        key = attrs["OBJECTID"]
        if key not in localities:
            return
        path = attrs["PATH"].split(".")
        if len(path) < 2 or path[-1] != key or len(path) != len(set(path)):
            raise ValueError("Invalid administrative path")
        for part in path:
            object_id(part)
        parents = [part for part in path[:-1] if part in regions]
        if len(parents) != 1 or key in links:
            raise ValueError("Ambiguous locality hierarchy")
        links[key] = parents[0]

    read_rows(
        archive, member_for(archive, code, "AS_ADM_HIERARCHY"),
        "ITEMS", "ITEM", hierarchy,
    )
    result = []
    skipped_inactive = 0
    for key, item in localities.items():
        parent = links.get(key)
        if parent is None:
            if item["active"]:
                raise ValueError("Active locality has no administrative path")
            skipped_inactive += 1
            continue
        if item["active"] and parent not in active_regions:
            raise ValueError("Active locality has inactive region")
        result.append({**item, "regionSourceId": regions[parent]["sourceId"]})
    return list(regions.values()), result, skipped_inactive


def normalize(path, codes, release, expected_sha):
    if not re.fullmatch(r"[0-9a-f]{64}", expected_sha):
        raise ValueError("Invalid expected SHA-256")
    if datetime.date.fromisoformat(release).isoformat() != release:
        raise ValueError("Invalid release date")
    if not codes or len(codes) != len(set(codes)):
        raise ValueError("Specify distinct approved region folder codes")
    if not all(re.fullmatch(r"[0-9]{2}", code) for code in codes):
        raise ValueError("Invalid region folder code")
    regions, localities, skipped = [], [], 0
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if digest != expected_sha:
            raise ValueError("Archive SHA-256 mismatch")
        stream.seek(0)
        with zipfile.ZipFile(stream) as archive:
            for code in sorted(codes):
                found_regions, found_localities, omitted = read_region(archive, code)
                regions.extend(found_regions)
                localities.extend(found_localities)
                skipped += omitted
                if len(regions) > 200 or len(localities) > MAX_LOCALITIES:
                    raise ValueError("Snapshot row limit exceeded")
    if not regions or not localities:
        raise ValueError("Empty geographic snapshot")
    for rows in (regions, localities):
        if len({item["sourceId"] for item in rows}) != len(rows):
            raise ValueError("Duplicate OBJECTGUID across selected folders")
    snapshot = {
        "version": 1,
        "releaseDate": release,
        "archiveSha256": digest,
        "regions": sorted(regions, key=lambda item: item["sourceId"]),
        "localities": sorted(localities, key=lambda item: item["sourceId"]),
    }
    payload = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")).encode()
    if len(payload) > MAX_PAYLOAD:
        raise ValueError("Snapshot size limit exceeded")
    return payload, skipped


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--release", required=True)
    parser.add_argument("--regions", required=True, nargs="+")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    payload, skipped = normalize(args.archive, args.regions, args.release, args.sha256)
    # Exclusive creation prevents accidentally replacing a previous snapshot.
    with args.output.open("xb") as stream:
        stream.write(payload)
    print(json.dumps({"bytes": len(payload), "inactiveWithoutPath": skipped}))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, zipfile.BadZipFile, expat.ExpatError) as error:
        print(f"GAR normalization failed: {error}", file=sys.stderr)
        sys.exit(1)
