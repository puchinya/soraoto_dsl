#!/usr/bin/env python3
"""Recompute the pinned R13 AP4/AP6 float32 roots and matrix checks."""
from __future__ import annotations

import argparse
import csv
import hashlib
import importlib.util
import json
import math
import platform
import stat
import sys
from pathlib import Path
from pathlib import PurePosixPath
import zipfile


R13_ARCHIVE_SHA256 = "7cd3a5a4e6f53c4f0c8c9eda1eb5cd9b139f50ea7f6787f322a5063851953823"
SOURCE_SNAPSHOT_SHA256 = "df80ba0cfb8a4f0c879335236f33bcb09393e1fd7053728ebd46419001cff6ba"
DEPENDENCIES = {
    "r10.zip": "26c29230f855d02a445f8d6d14aa0eae9099abc376c6ba85b03ed9d925a09db0",
    "r11.zip": "e335810f3be6d2969a516917ea9e4aa14454ac3cd6e7e53cf03e7812f61af647",
    "r12.zip": "f9d332838e6146353aca594d328450062c4d6fdc8b981286ff0d8f69ecf877b1",
}
ARTIFACTS = {
    "results/ap4-final.json": "6e2a1d50d037cbe93fd83041145edda2a0446f130e242aa6cc71899321694a9a",
    "results/ap6-final.json": "88d13fa43b51fbd4e856065444dff8d71f6eed56ec0246f9212e05c8a1d4ac52",
    "results/summary/ap6-selection-basis.json": "9192a89e797caf39caa8b5b844f5cc38d7e92b6aa6d73ed5282d3750f13e2abc",
    "results/summary/bmap-ap4-ap6-comparison.csv": "d9e6687c79cac17303cce2983f1f251d10cc1b218f740a7934ed76ef181e46cf",
}
ROOT_TOLERANCE_HZ = 1e-5
SCORE_TOLERANCE_CENTS = 1e-6
AP4_DEFAULT_PITCHES = (21, 36, 60, 84, 108)
AP4_DEFAULT_RATES = (352800, 384000)
AP4_DEFAULT_ID72 = (0.0, 0.5, 1.0)
AP6_SELECTED_ROW_COUNT = 20


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def close(actual: float, expected: float, tolerance: float, label: str) -> None:
    require(math.isfinite(float(actual)) and math.isfinite(float(expected)),
            f"{label}: non-finite value")
    require(abs(float(actual) - float(expected)) <= tolerance,
            f"{label}: {actual} differs from {expected} by more than {tolerance}")


def config_key(row: dict) -> tuple[int, int, float]:
    return int(row["pitchMidi"]), int(row["internalRateHz"]), float(row["id72"])


def expected_ap4_default_keys() -> set[tuple[int, int, float]]:
    return {
        (pitch, rate, id72)
        for pitch in AP4_DEFAULT_PITCHES
        for rate in AP4_DEFAULT_RATES
        for id72 in AP4_DEFAULT_ID72
    }


def rows_by_unique_key(rows: list[dict], label: str) -> dict[tuple[int, int, float], dict]:
    indexed = {}
    for row in rows:
        key = config_key(row)
        require(key not in indexed, f"{label}: duplicate configuration key {key}")
        indexed[key] = row
    return indexed


def validate_ap4_default_rows(rows: list[dict]) -> dict[tuple[int, int, float], dict]:
    expected = expected_ap4_default_keys()
    indexed = rows_by_unique_key(rows, "AP4 default-B rows")
    require(set(indexed) == expected,
            f"AP4 default-B Cartesian keys mismatch; missing={sorted(expected-set(indexed))}, "
            f"extra={sorted(set(indexed)-expected)}")
    return indexed


def validate_comparison_csv_rows(
        rows: list[dict], expected_keys: set[tuple[int, int, float]]) -> dict:
    require(len(rows) == AP6_SELECTED_ROW_COUNT,
            f"comparison CSV must contain {AP6_SELECTED_ROW_COUNT} rows, got {len(rows)}")
    indexed = {}
    for row in rows:
        key = (int(row["pitchMidi"]), int(row["internalRateHz"]), float(row["id72"]))
        require(key not in indexed, f"comparison CSV contains duplicate key {key}")
        indexed[key] = row
    require(len(rows) == len(indexed) == AP6_SELECTED_ROW_COUNT,
            "comparison CSV row/map cardinality mismatch")
    require(set(indexed) == expected_keys,
            f"comparison CSV keys mismatch; missing={sorted(expected_keys-set(indexed))}, "
            f"extra={sorted(set(indexed)-expected_keys)}")
    return indexed


def verify_receipt(package: Path, dependency_dir: Path) -> dict:
    receipt_path = package / "dependency-verification.json"
    require(receipt_path.is_file(), "missing dependency-verification.json; run bootstrap_r13.py first")
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    manifest = json.loads((package / "DEPENDENCIES.json").read_text(encoding="utf-8"))
    manifest_entries = {item["filename"]: item for item in manifest["pinnedArchives"]}
    receipt_entries = {item["file"]: item for item in receipt.get("archives", [])}
    require(set(manifest_entries) == set(DEPENDENCIES),
            "R13 dependency manifest does not list exactly R10/R11/R12")
    require(set(receipt_entries) == set(DEPENDENCIES),
            "pinned R10/R11/R12 dependency receipt is incomplete")
    targets = {"r10.zip": "deps/r10", "r11.zip": "deps/r11", "r12.zip": "deps/r12"}
    hashes = {}
    for filename, expected_hash in DEPENDENCIES.items():
        source = dependency_dir / filename
        require(source.is_file() and not source.is_symlink(),
                f"missing local pinned dependency ZIP: {filename}")
        actual_hash = sha256_file(source)
        require(actual_hash == expected_hash, f"pinned dependency SHA-256 mismatch: {filename}")
        entry = manifest_entries[filename]
        recorded = receipt_entries[filename]
        require(entry["sha256"] == recorded["sha256"] == actual_hash and
                int(entry["bytes"]) == int(recorded["bytes"]) == source.stat().st_size,
                f"pinned dependency receipt mismatch: {filename}")
        expected_members = entry["extractedMembers"]
        require(recorded["extractedMembers"] == expected_members and
                recorded["extractedTo"] == targets[filename],
                f"pinned dependency extraction receipt mismatch: {filename}")
        with zipfile.ZipFile(source) as bundle:
            available = set(bundle.namelist())
            require(set(expected_members).issubset(available),
                    f"pinned dependency member missing: {filename}")
            for relative in expected_members:
                safe = PurePosixPath(relative)
                require(not safe.is_absolute() and ".." not in safe.parts and safe.parts,
                        f"unsafe pinned dependency path: {relative}")
                info = bundle.getinfo(relative)
                require(((info.external_attr >> 16) & 0o170000) != stat.S_IFLNK,
                        f"symlink dependency member rejected: {relative}")
                extracted = package / targets[filename] / Path(*safe.parts)
                require(extracted.is_file() and not extracted.is_symlink(),
                        f"extracted dependency member missing: {relative}")
                require(hashlib.sha256(bundle.read(info)).hexdigest() == sha256_file(extracted),
                        f"extracted dependency member differs from pinned ZIP: {relative}")
        hashes[filename] = actual_hash
    snapshot = package / "deps/source-snapshot/wasm/plugins/dsp/super-synth/presets.json"
    require(sha256_file(snapshot) == SOURCE_SNAPSHOT_SHA256, "preset source snapshot SHA-256 mismatch")
    require(receipt.get("sourceSnapshotSha256") == SOURCE_SNAPSHOT_SHA256,
            "source snapshot receipt SHA-256 mismatch")
    require(manifest["sourceSnapshot"]["sha256"] == SOURCE_SNAPSHOT_SHA256,
            "R13 dependency manifest source snapshot SHA-256 mismatch")
    return {"dependencyArchiveSha256": hashes, "sourceSnapshotSha256": SOURCE_SNAPSHOT_SHA256}


def verify_archive_and_artifacts(package: Path, archive: Path) -> dict:
    require(archive.is_file(), f"R13 archive is not a file: {archive}")
    archive_hash = sha256_file(archive)
    require(archive_hash == R13_ARCHIVE_SHA256, "R13 archive SHA-256 mismatch")
    with zipfile.ZipFile(archive) as bundle:
        infos = bundle.infolist()
        names = [item.filename for item in infos]
        require(len(names) == len(set(names)), "R13 archive has duplicate member names")
        for info in infos:
            safe = PurePosixPath(info.filename)
            require(not safe.is_absolute() and ".." not in safe.parts and safe.parts,
                    f"unsafe R13 archive path: {info.filename}")
            if info.is_dir():
                continue
            require(((info.external_attr >> 16) & 0o170000) != stat.S_IFLNK,
                    f"symlink R13 archive member rejected: {info.filename}")
            extracted = package / Path(*safe.parts)
            require(extracted.is_file() and not extracted.is_symlink(),
                    f"R13 archive member is not safely extracted: {info.filename}")
            require(hashlib.sha256(bundle.read(info)).hexdigest() == sha256_file(extracted),
                    f"extracted R13 member differs from pinned archive: {info.filename}")
    hashes = {}
    for relative, expected in ARTIFACTS.items():
        path = package / relative
        actual = sha256_file(path)
        require(actual == expected, f"R13 artifact SHA-256 mismatch: {relative}")
        hashes[relative] = actual
    return {"archiveSha256": archive_hash, "artifactSha256": hashes}


def load_r13_module(package: Path):
    path = package / "run_r13.py"
    spec = importlib.util.spec_from_file_location("issue7_r13_verified_run", path)
    require(spec is not None and spec.loader is not None, "cannot load pinned run_r13.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def compare_roots(saved: dict, actual: dict, label: str,
                  expected_harmonics: list[int], expected_root_count: int) -> float:
    saved_families = saved.get("families", [])
    actual_families = actual.get("families", [])
    require([item["n"] for item in saved_families] == expected_harmonics,
            f"{label}: archived root-family keys mismatch the modeled harmonic range")
    require([item["n"] for item in actual_families] == expected_harmonics,
            f"{label}: reconstructed root-family keys mismatch the modeled harmonic range")
    require(int(actual.get("expectedRootCount", -1)) == expected_root_count,
            f"{label}: reconstructed expected root count mismatch")
    max_delta = 0.0
    for old, new in zip(saved_families, actual_families):
        require(old["n"] == new["n"], f"{label}: harmonic key mismatch")
        close(old["targetHz"], new["targetHz"], 1e-9, f"{label} H{old['n']} target")
        require(len(old["rootHzs"]) == len(new["rootHzs"]),
                f"{label} H{old['n']}: missing or extra roots")
        require(len(old.get("branches", [])) == len(new.get("branches", [])),
                f"{label} H{old['n']}: branch count mismatch")
        require(len(new["rootHzs"]) == expected_root_count,
                f"{label} H{old['n']}: expected root count mismatch")
        require(all(branch["crossingCount"] == 1 and
                    branch["phaseResidualRad"] is not None
                    for branch in new.get("branches", [])),
                f"{label} H{old['n']}: root crossing is missing or not unique")
        for a, b in zip(old["rootHzs"], new["rootHzs"]):
            max_delta = max(max_delta, abs(float(a) - float(b)))
    close(max_delta, 0.0, ROOT_TOLERANCE_HZ, f"{label}: archived/recomputed root delta")
    return max_delta


def compare_score(saved: dict, actual: dict, label: str) -> None:
    close(saved["minimaxScoreCents"], actual["minimaxScoreCents"],
          SCORE_TOLERANCE_CENTS, f"{label}: minimax score")
    require([item["n"] for item in saved["families"]] ==
            [item["n"] for item in actual["families"]] and actual["families"],
            f"{label}: score harmonic keys mismatch")
    metrics = (
        "centerErrorCents",
        "maxAbsLaneDeviationCents",
        "normalizedCurvatureErrorCents",
        "actualFamilySpreadCents",
        "spreadDeviationCents",
    )
    for old, new in zip(saved["families"], actual["families"]):
        require(old["n"] == new["n"], f"{label}: score harmonic key mismatch")
        for metric in metrics:
            close(old[metric], new[metric], SCORE_TOLERANCE_CENTS,
                  f"{label} H{old['n']} {metric}")


def compare_independent_check(saved: dict, actual: dict, label: str) -> None:
    flags = (
        "pass",
        "independentGridConverged",
        "allOracleExpectedRootsPresent",
        "allIndependentExpectedRootsPresent",
        "allIndependentPhaseCrossingsUniqueAndResidualChecked",
    )
    for flag in flags:
        require(saved.get(flag) is True and actual.get(flag) is True,
                f"{label}: independent verification flag failed: {flag}")
    require(saved["independentRootCounts"] == actual["independentRootCounts"],
            f"{label}: independent root counts changed")
    require(saved["independentCrossingCounts"] == actual["independentCrossingCounts"],
            f"{label}: independent crossing counts changed")
    close(actual["independentRootDeltaHz"], 0.0, 1e-3, f"{label}: independent root delta")
    close(actual["maxMatrixRelativeDelta"], 0.0, 1e-10, f"{label}: matrix delta")
    close(actual["maxCharacteristicPolynomialResidual"], 0.0, 1e-8,
          f"{label}: characteristic polynomial residual")
    close(actual["maxIndependentPhaseResidualRad"], 0.0, 1e-5,
          f"{label}: phase residual")


def compare_reconstructed_result(saved: dict, actual: dict, label: str,
                                 expected_harmonics: list[int],
                                 expected_root_count: int) -> float:
    roots_delta = compare_roots(saved["orderedRoots"], actual["orderedRoots"], label,
                                expected_harmonics, expected_root_count)
    compare_score(saved["exactScore"], actual["exactScore"], label)
    compare_independent_check(saved["independentVerification"],
                              actual["independentVerification"], label)
    return roots_delta


def assert_stale_archive_rejected(saved: dict, actual: dict, label: str,
                                 expected_harmonics: list[int],
                                 expected_root_count: int) -> str:
    try:
        compare_reconstructed_result(saved, actual, label,
                                     expected_harmonics, expected_root_count)
    except ValueError as exc:
        reason = str(exc)
        require("archived/recomputed root delta" in reason or
                "minimax score" in reason or
                "score harmonic" in reason,
                f"{label}: rejection did not come from stale root/score comparison: {reason}")
        return reason
    raise ValueError(f"{label}: stale archived roots and scores were accepted")


def reconstruct_row(model, row: dict, order: int, label: str) -> dict:
    require(int(row["order"]) == order, f"{label}: AP order mismatch")
    selected = row.get("selected")
    require(isinstance(selected, dict), f"{label}: missing selected final incumbent")
    require(row.get("independentVerification", {}).get("pass") is True,
            f"{label}: unquantized incumbent is not independently verified")
    extension = row.get("optimizerExtension", {})
    require(extension.get("selectedFrom") in
            ("continued optimizer", "original exact-ranked fit"),
            f"{label}: final refined-incumbent selection receipt is missing")
    require(int(row["internalRateHz"]) in (352800, 384000),
            f"{label}: unexpected internal rate")
    require(float(row["Bfraction"]) == 1.0, f"{label}: not physical default B_map")

    pitch = int(row["pitchMidi"])
    rate = int(row["internalRateHz"])
    host = next((int(h) for h, r in model.R.HOSTS if int(r) == rate), None)
    require(host is not None and int(row["hostRateHz"]) == host, f"{label}: host/rate mismatch")
    require(abs(float(row["B"]) - float(model.R.BMAP[pitch])) <= 1e-15,
            f"{label}: B does not match the physical B_map anchor")
    prepared_record = selected["prepared"]
    prepared = model.prepare(pitch, host, rate, float(row["B"]), float(row["id72"]),
                             float(prepared_record["geometryScale"]))
    require(prepared.geometry_sha256 == prepared_record["geometrySha256"],
            f"{label}: reconstructed prepared geometry hash mismatch")
    ring_lengths = [[lane["A"]["integerLength"], lane["B"]["integerLength"]]
                    for lane in prepared.geometry()["rings"]]
    require(ring_lengths == prepared_record["ringLengths"],
            f"{label}: reconstructed delay-ring lengths mismatch")
    expected_harmonics = [int(n) for n, _ in model.model_targets(prepared)]
    expected_root_count = int(prepared.params()["count"])
    require(expected_harmonics and expected_harmonics == sorted(set(expected_harmonics)) and
            all(1 <= n <= 8 for n in expected_harmonics),
            f"{label}: unexpected modeled harmonic range")

    saved_quantized = row.get("float32QuantizedVerification")
    require(isinstance(saved_quantized, dict), f"{label}: missing float32 result")
    expected_candidate, expected_tuning = model.quantize_candidate_float32(
        selected["fit"]["candidate"], selected["fit"]["tuning"])
    require(expected_candidate == saved_quantized.get("candidate"),
            f"{label}: saved float32 candidate differs from quantized incumbent")
    require(expected_tuning == saved_quantized.get("tuning"),
            f"{label}: saved float32 tuning differs from quantized incumbent")

    actual = model.quantized_verification_for_row(row)
    require(actual is not None, f"{label}: failed to reconstruct float32 row")
    roots_delta = compare_reconstructed_result(saved_quantized, actual, label,
                                               expected_harmonics, expected_root_count)
    return {
        "row": row,
        "prepared": prepared,
        "recomputed": actual,
        "harmonics": expected_harmonics,
        "maxRootDeltaFromArchiveHz": roots_delta,
        "selectionSource": extension["selectedFrom"],
    }


def per_harmonic_deltas(ap4: dict, ap6: dict) -> list[dict]:
    metrics = (
        "centerErrorCents",
        "maxAbsLaneDeviationCents",
        "normalizedCurvatureErrorCents",
        "actualFamilySpreadCents",
        "spreadDeviationCents",
    )
    a_families = {item["n"]: item for item in ap4["families"]}
    b_families = {item["n"]: item for item in ap6["families"]}
    require(set(a_families) == set(b_families),
            "matched AP4/AP6 configurations have different modeled harmonic families")
    harmonics = sorted(a_families)
    return [
        {
            "harmonic": n,
            **{metric + "DeltaCents": b_families[n][metric] - a_families[n][metric]
               for metric in metrics},
            "laneDeviationDeltaCents": [
                b - a for a, b in zip(a_families[n]["laneDeviationFromIntendedCents"],
                                      b_families[n]["laneDeviationFromIntendedCents"])
            ],
        }
        for n in harmonics
    ]


def root_delta_between(a: dict, b: dict) -> float:
    maximum = 0.0
    for old, new in zip(a["families"], b["families"]):
        if len(old["rootHzs"]) != len(new["rootHzs"]):
            return math.inf
        for x, y in zip(old["rootHzs"], new["rootHzs"]):
            maximum = max(maximum, abs(float(x) - float(y)))
    return maximum


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--package-dir", type=Path, required=True,
                        help="extracted R13 package with verified dependencies")
    parser.add_argument("--archive", type=Path, required=True,
                        help="pinned R13 ZIP whose contents were extracted")
    parser.add_argument("--dependency-dir", type=Path, required=True,
                        help="directory containing the exact pinned r10.zip, r11.zip, and r12.zip")
    parser.add_argument("--out", type=Path, help="write compact JSON evidence to this path")
    args = parser.parse_args()
    package = args.package_dir.resolve()
    evidence_manifest = verify_archive_and_artifacts(package, args.archive.resolve())
    dependency_manifest = verify_receipt(package, args.dependency_dir.resolve())
    evidence_manifest.update(dependency_manifest)
    model = load_r13_module(package)

    ap4_rows = json.loads((package / "results/ap4-final.json").read_text(encoding="utf-8"))
    ap6_rows = json.loads((package / "results/ap6-final.json").read_text(encoding="utf-8"))
    ap4_default = [row for row in ap4_rows if float(row["Bfraction"]) == 1.0]
    require(len(ap4_default) == len(expected_ap4_default_keys()),
            f"expected {len(expected_ap4_default_keys())} AP4 default-B rows, got {len(ap4_default)}")
    require(len(ap6_rows) == AP6_SELECTED_ROW_COUNT,
            f"expected {AP6_SELECTED_ROW_COUNT} AP6 selected rows, got {len(ap6_rows)}")
    ap4_map = validate_ap4_default_rows(ap4_default)
    ap6_map = rows_by_unique_key(ap6_rows, "AP6 rows")
    require(len(ap6_map) == AP6_SELECTED_ROW_COUNT, "AP6 configuration set is incomplete")
    require(set(ap6_map).issubset(ap4_map), "AP6 row is missing a matched AP4 final incumbent")

    basis = json.loads((package / "results/summary/ap6-selection-basis.json")
                       .read_text(encoding="utf-8"))
    basis_keys = {(int(item[0]), int(item[1]), float(item[2]))
                  for item in basis["selectedForAP6Keys"]}
    require(len(basis_keys) == AP6_SELECTED_ROW_COUNT and basis_keys == set(ap6_map),
            "AP6 rows do not match the recorded selection key set")
    require(float(basis["thresholdCents"]) == 1.0,
            "unexpected AP6 diagnostic selection threshold")

    print("Recomputing 30 AP4 default-B and 20 AP6 float32 rows...", file=sys.stderr, flush=True)
    ap4_verified = {}
    for index, (key, row) in enumerate(sorted(ap4_map.items()), start=1):
        ap4_verified[key] = reconstruct_row(model, row, 4, f"AP4 {key}")
        if index % 5 == 0:
            print(f"AP4 rows verified: {index}/30", file=sys.stderr, flush=True)
    ap6_verified = {}
    for index, (key, row) in enumerate(sorted(ap6_map.items()), start=1):
        ap6_verified[key] = reconstruct_row(model, row, 6, f"AP6 {key}")
        if index % 5 == 0:
            print(f"AP6 rows verified: {index}/20", file=sys.stderr, flush=True)

    with (package / "results/summary/bmap-ap4-ap6-comparison.csv").open(
            newline="", encoding="utf-8") as stream:
        csv_rows = list(csv.DictReader(stream))
    csv_map = validate_comparison_csv_rows(csv_rows, set(ap6_map))

    comparisons = []
    max_delta_from_csv = 0.0
    for key in sorted(ap6_map):
        a = ap4_verified[key]
        b = ap6_verified[key]
        arow, brow = a["row"], b["row"]
        ascore = a["recomputed"]["exactScore"]
        bscore = b["recomputed"]["exactScore"]
        delta = bscore["minimaxScoreCents"] - ascore["minimaxScoreCents"]
        csv_row = csv_map[key]
        close(csv_row["AP4_minimaxCents"], ascore["minimaxScoreCents"],
              SCORE_TOLERANCE_CENTS, f"{key}: CSV AP4 score")
        close(csv_row["AP6_minimaxCents"], bscore["minimaxScoreCents"],
              SCORE_TOLERANCE_CENTS, f"{key}: CSV AP6 score")
        close(csv_row["AP6_minus_AP4_cents"], delta,
              SCORE_TOLERANCE_CENTS, f"{key}: CSV score delta")
        close(csv_row["AP4_geometryScale"],
              arow["selected"]["prepared"]["geometryScale"], 1e-12,
              f"{key}: CSV AP4 geometry scale")
        close(csv_row["AP6_geometryScale"],
              brow["selected"]["prepared"]["geometryScale"], 1e-12,
              f"{key}: CSV AP6 geometry scale")
        require(csv_row["AP4_geometrySha256"] == arow["selected"]["prepared"]["geometrySha256"],
                f"{key}: CSV AP4 geometry hash mismatch")
        require(csv_row["AP6_geometrySha256"] == brow["selected"]["prepared"]["geometrySha256"],
                f"{key}: CSV AP6 geometry hash mismatch")
        require(csv_row["AP4_fitTermination"] == arow["selected"]["fit"]["optimizer"]["termination"],
                f"{key}: CSV AP4 optimizer termination mismatch")
        require(csv_row["AP6_fitTermination"] == brow["selected"]["fit"]["optimizer"]["termination"],
                f"{key}: CSV AP6 optimizer termination mismatch")
        require(csv_row["AP6_independentPass"].lower() == "true" and
                b["recomputed"]["independentVerification"]["pass"],
                f"{key}: AP6 independent verification failed")
        max_delta_from_csv = max(max_delta_from_csv, abs(
            float(csv_row["AP6_minus_AP4_cents"]) - delta))
        comparisons.append({
            "pitchMidi": key[0],
            "internalRateHz": key[1],
            "id72": key[2],
            "B": float(arow["B"]),
            "AP4": {
                "float32MinimaxCents": ascore["minimaxScoreCents"],
                "harmonicsRecomputed": a["harmonics"],
                "geometryScale": arow["selected"]["prepared"]["geometryScale"],
                "geometrySha256": arow["selected"]["prepared"]["geometrySha256"],
                "selectedFrom": a["selectionSource"],
                "maxRootDeltaFromArchiveHz": a["maxRootDeltaFromArchiveHz"],
            },
            "AP6": {
                "float32MinimaxCents": bscore["minimaxScoreCents"],
                "harmonicsRecomputed": b["harmonics"],
                "geometryScale": brow["selected"]["prepared"]["geometryScale"],
                "geometrySha256": brow["selected"]["prepared"]["geometrySha256"],
                "selectedFrom": b["selectionSource"],
                "maxRootDeltaFromArchiveHz": b["maxRootDeltaFromArchiveHz"],
                "maxMatrixRelativeDelta": b["recomputed"]["independentVerification"]["maxMatrixRelativeDelta"],
                "maxCharacteristicPolynomialResidual":
                    b["recomputed"]["independentVerification"]["maxCharacteristicPolynomialResidual"],
                "maxIndependentPhaseResidualRad":
                    b["recomputed"]["independentVerification"]["maxIndependentPhaseResidualRad"],
            },
            "AP6MinusAP4Float32MinimaxCents": delta,
            "H1toH8Float32Deltas": per_harmonic_deltas(ascore, bscore),
        })

    first_key = sorted(ap6_map)[0]
    original = ap6_verified[first_key]["recomputed"]
    altered_row = json.loads(json.dumps(ap6_map[first_key]))
    original_a = float(altered_row["selected"]["fit"]["candidate"]["a"])
    perturbation = 1e-3 if original_a <= 0.98 else -1e-3
    altered_row["selected"]["fit"]["candidate"]["a"] = original_a + perturbation
    altered_candidate, _ = model.quantize_candidate_float32(
        altered_row["selected"]["fit"]["candidate"],
        altered_row["selected"]["fit"]["tuning"])
    require(altered_candidate != original["candidate"],
            "negative test did not alter the float32 candidate")
    altered = model.quantized_verification_for_row(altered_row)
    altered_root_delta = root_delta_between(original["orderedRoots"], altered["orderedRoots"])
    altered_score_delta = abs(altered["exactScore"]["minimaxScoreCents"] -
                              original["exactScore"]["minimaxScoreCents"])
    require(altered_root_delta > ROOT_TOLERANCE_HZ or
            altered_score_delta > SCORE_TOLERANCE_CENTS,
            "altered-coefficient negative test was not detected")
    altered_harmonics = ap6_verified[first_key]["harmonics"]
    altered_expected_count = int(ap6_verified[first_key]["prepared"].params()["count"])
    stale_rejection = assert_stale_archive_rejected(
        ap6_map[first_key]["float32QuantizedVerification"], altered,
        f"AP6 altered-coefficient negative test {first_key}",
        altered_harmonics, altered_expected_count)

    deltas = [item["AP6MinusAP4Float32MinimaxCents"] for item in comparisons]
    ap4_scores = [item["AP4"]["float32MinimaxCents"] for item in comparisons]
    ap6_scores = [item["AP6"]["float32MinimaxCents"] for item in comparisons]
    verification = {
        "schema": "issue7-pr8-r13-independent-ap6-reconstruction-v1",
        "status": "PASS",
        "environment": {"python": sys.version.split()[0], "platform": platform.platform()},
        "evidenceManifest": evidence_manifest,
        "recomputation": {
            "method": "Re-executed pinned run_r13.py quantized verification from saved fitted coefficients; reconstructed each prepared geometry, ordered H1-H8 roots, and independently assembled matrix/eigen checks. No archived verification field was used as the calculated result.",
            "AP4DefaultBRowsRecomputed": len(ap4_verified),
            "AP6SelectedRowsRecomputed": len(ap6_verified),
            "matchedAP6AgainstFinalAP4IncumbentRows": len(comparisons),
            "uniqueConfigurationKeys": True,
            "allAP6SelectionKeysMatched": True,
            "allPreparedGeometryHashesMatched": True,
            "allAP4RootSetsPresentAndConverged": True,
            "allAP6RootSetsPresentAndConverged": True,
            "allAP6PhaseCrossingsUnique": True,
            "allAP4IndependentMatricesPassed": True,
            "allAP6IndependentMatricesPassed": True,
            "maxAP4MatrixRelativeDelta": max(
                item["recomputed"]["independentVerification"]["maxMatrixRelativeDelta"]
                for item in ap4_verified.values()),
            "maxAP4CharacteristicPolynomialResidual": max(
                item["recomputed"]["independentVerification"]["maxCharacteristicPolynomialResidual"]
                for item in ap4_verified.values()),
            "maxAP4IndependentPhaseResidualRad": max(
                item["recomputed"]["independentVerification"]["maxIndependentPhaseResidualRad"]
                for item in ap4_verified.values()),
            "maxAP4RootDeltaFromArchivedFloat32Hz": max(
                item["maxRootDeltaFromArchiveHz"] for item in ap4_verified.values()),
            "maxAP6MatrixRelativeDelta": max(
                item["AP6"]["maxMatrixRelativeDelta"] for item in comparisons),
            "maxAP6CharacteristicPolynomialResidual": max(
                item["AP6"]["maxCharacteristicPolynomialResidual"] for item in comparisons),
            "maxAP6IndependentPhaseResidualRad": max(
                item["AP6"]["maxIndependentPhaseResidualRad"] for item in comparisons),
            "maxAP6RootDeltaFromArchivedFloat32Hz": max(
                item["AP6"]["maxRootDeltaFromArchiveHz"] for item in comparisons),
            "maxComparisonCsvScoreDeltaCents": max_delta_from_csv,
        },
        "comparison": {
            "improvedRows": sum(value < 0 for value in deltas),
            "worsenedRows": sum(value > 0 for value in deltas),
            "equalRows": sum(value == 0 for value in deltas),
            "worstMatchedAP4Float32Cents": max(ap4_scores),
            "worstSelectedAP6Float32Cents": max(ap6_scores),
            "AP4RowsAtOrBelowOneCent": sum(value <= 1.0 for value in ap4_scores),
            "AP6RowsAtOrBelowOneCent": sum(value <= 1.0 for value in ap6_scores),
            "perRow": comparisons,
        },
        "alteredCoefficientNegativeTest": {
            "status": "PASS",
            "configuration": list(first_key),
            "coefficient": "a",
            "perturbation": perturbation,
            "maxRootDeltaHz": altered_root_delta,
            "minimaxScoreDeltaCents": altered_score_delta,
            "archivedFloat32ResultMismatchDetected": True,
            "normalComparisonRejection": stale_rejection,
        },
    }
    output = json.dumps(verification, indent=2, allow_nan=False) + "\n"
    if args.out:
        args.out.resolve().write_text(output, encoding="utf-8")
    else:
        sys.stdout.write(output)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        raise SystemExit(1)
