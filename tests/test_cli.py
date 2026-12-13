import contextlib
import io
import json
import math
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch
from xml.etree.ElementTree import parse

from defusedxml.common import DTDForbidden

from touch_mapper.cli import ARTIFACTS, main
from touch_mapper.osm import Bounds, copy_osm, fetch_osm, read_bounds
from touch_mapper.print_mesh import _load_shells

FIXTURE = Path(__file__).resolve().parent / "fixtures/mixed.osm"


def stl_vertices(path):
    data = path.read_bytes()
    triangles, = struct.unpack_from("<I", data, 80)
    if len(data) != 84 + 50 * triangles:
        raise ValueError("invalid binary STL")
    return [
        vertex
        for offset in range(84, len(data), 50)
        for vertex in (struct.unpack_from("<3f", data, offset + i) for i in (12, 24, 36))
    ]


class OsmTest(unittest.TestCase):
    def test_center_dimensions_and_marker(self):
        bounds = Bounds.centered(60, 24, 18, 12, 3100)
        self.assertEqual(bounds.print_dimensions(3100), (18, 12))
        self.assertEqual(bounds.marker(60, 24, 3100)["x"], 0.5)
        self.assertAlmostEqual(bounds.marker(60, 24, 3100)["y"], 0.5, places=4)
        with self.assertRaisesRegex(ValueError, "inside"):
            bounds.marker(90, 24, 3100)
        with self.assertRaisesRegex(ValueError, "4%"):
            bounds.marker(60, bounds.west + (bounds.east - bounds.west) * 0.01, 3100)

    def test_marker_cannot_overhang_a_narrow_print(self):
        bounds = Bounds.centered(0, 0, 1, 3, 3100)
        near_west = bounds.west + (bounds.east - bounds.west) * 0.10
        near_north = bounds.south + (bounds.north - bounds.south) * 0.93
        with self.assertRaisesRegex(ValueError, "2.45 mm of clearance"):
            bounds.marker(0, near_west, 3100)
        with self.assertRaisesRegex(ValueError, "2.45 mm of clearance"):
            bounds.marker(near_north, 0, 3100)
        self.assertEqual(bounds.marker(0, 0, 3100), {"x": 0.5, "y": 0.5})

    def test_tall_high_latitude_map_keeps_requested_print_height(self):
        bounds = Bounds.centered(80, 0, 15, 99.9, 30_000)
        self.assertEqual(bounds.print_dimensions(30_000), (15, 99.9))
        self.assertAlmostEqual((bounds.north + bounds.south) / 2, 80)

    def test_marker_uses_projected_latitude(self):
        def projected(lat):
            return math.log(math.tan(math.radians(45 + lat / 2)))

        bounds = Bounds(0, 75, 1, 84)
        marker = bounds.marker(79.5, 0.5, 3100)
        expected = (projected(79.5) - projected(75)) / (projected(84) - projected(75))
        self.assertAlmostEqual(marker["y"], expected)
        self.assertLess(marker["y"], 0.5)

    def test_reject_reversed_and_nonfinite_bounds(self):
        for values in [(-70, 40, -71, 41), (170, 20, -170, 21), (0, 80, 1, 89), (0, 0, float("nan"), 1)]:
            with self.subTest(values=values), self.assertRaises(ValueError):
                Bounds(*values)

    def test_read_osm_and_block_dtd(self):
        bounds = read_bounds(FIXTURE)
        self.assertEqual(bounds.print_dimensions(2100), (11.3, 11.32))
        with tempfile.TemporaryDirectory() as root:
            xml = Path(root) / "entity.osm"
            xml.write_text('<!DOCTYPE osm [<!ELEMENT osm ANY>]><osm version="0.6" />')
            with self.assertRaises(DTDForbidden):
                read_bounds(xml)

    def test_reject_edited_or_unbounded_osm(self):
        with tempfile.TemporaryDirectory() as root:
            osm = Path(root) / "edited.osm"
            osm.write_text('<osm version="0.6"><node id="1" action="delete" /></osm>')
            with self.assertRaisesRegex(ValueError, "unedited"):
                read_bounds(osm)
            osm.write_text('<osm version="0.6"><node id="1" version="1" /></osm>')
            with self.assertRaisesRegex(ValueError, "<bounds>"):
                read_bounds(osm)

    def test_download_uses_single_bounded_osm_request(self):
        bounds = Bounds(23.9, 59.9, 24.1, 60.1)
        with tempfile.TemporaryDirectory() as root:
            dest = Path(root) / "download.osm"
            with patch("urllib.request.urlopen", return_value=io.BytesIO(b"osm extract")) as download:
                fetch_osm(bounds, dest, "https://example.com/cli")
            request = download.call_args.args[0]
            self.assertEqual(
                request.full_url, "https://api.openstreetmap.org/api/0.6/map?bbox=23.9,59.9,24.1,60.1"
            )
            self.assertIn("https://example.com/cli", request.get_header("User-agent"))
            self.assertEqual(dest.read_bytes(), b"osm extract")
            with patch("urllib.request.urlopen") as download:
                with self.assertRaisesRegex(ValueError, "0.25 square degrees"):
                    fetch_osm(Bounds(23, 59, 24, 60), dest, None)
                download.assert_not_called()

    def test_download_handles_rejected_area_and_oversize_data(self):
        with tempfile.TemporaryDirectory() as root:
            dest = Path(root) / "download.osm"
            error = urllib.error.HTTPError("https://example.com", 400, "Bad Request", None, None)
            with patch("urllib.request.urlopen", side_effect=error):
                with self.assertRaisesRegex(ValueError, "smaller bounding box"):
                    fetch_osm(Bounds(23.9, 59.9, 24.1, 60.1), dest, None)
            with patch("touch_mapper.osm.MAX_OSM_BYTES", 4):
                with self.assertRaisesRegex(ValueError, "smaller area"):
                    copy_osm(io.BytesIO(b"too much"), dest)


class CliTest(unittest.TestCase):
    def test_clean_error_for_incompatible_arguments(self):
        with contextlib.redirect_stderr(io.StringIO()) as stderr:
            self.assertEqual(main(["generate", "--osm", str(FIXTURE), "--width-cm", "10", "-o", "map"]), 1)
        self.assertIn("require --center", stderr.getvalue())
        self.assertNotIn("Traceback", stderr.getvalue())

    def test_incomplete_render_does_not_publish_a_partial_map(self):
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "map"
            with patch("touch_mapper.cli.Runtime"), contextlib.redirect_stderr(io.StringIO()) as stderr:
                status = main(["generate", "--runtime", root, "--osm", str(FIXTURE), "-o", str(output)])
            self.assertEqual(status, 1)
            self.assertIn("did not produce map.stl", stderr.getvalue())
            self.assertEqual(list(Path(root).iterdir()), [])

    def test_existing_output_is_not_modified(self):
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "existing"
            output.mkdir()
            (output / "user.txt").write_text("keep")
            with patch("touch_mapper.cli.Runtime"), contextlib.redirect_stderr(io.StringIO()) as stderr:
                status = main(["generate", "--runtime", root, "--osm", str(FIXTURE), "-o", str(output)])
            self.assertEqual(status, 1)
            self.assertIn("output directory already exists", stderr.getvalue())
            self.assertEqual((output / "user.txt").read_text(), "keep")


@unittest.skipUnless(os.environ.get("TOUCH_MAPPER_TEST_ENGINE") == "1", "requires the built Touch Mapper engine")
class RealEngineTest(unittest.TestCase):
    def test_tile_retries_same_output_after_osm_rejects_area(self):
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "tiles"
            command = ["tile", "--tiles", "2x1", "-o", str(output), "--bbox"]
            smaller = list(map(str, read_bounds(FIXTURE).values))
            error = urllib.error.HTTPError("https://api.openstreetmap.org", 400, "Bad Request", None, None)
            with patch("cairosvg.url.urlopen", urllib.request.urlopen), \
                 patch("urllib.request.urlopen", side_effect=[error, io.BytesIO(FIXTURE.read_bytes())]) as download, \
                 contextlib.redirect_stderr(io.StringIO()) as stderr, contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(main(command + ["23.99", "59.99", "24.01", "60.01"]), 1)
                self.assertIn("OpenStreetMap rejected the area", stderr.getvalue())
                self.assertEqual(main(command + smaller), 0, stderr.getvalue())
            self.assertEqual(download.call_count, 2)
            self.assertEqual(json.loads((output / "tiles.json").read_text())["outputDir"], str(output))

    def render(self, input_path, output, *options, scale=2100):
        process = subprocess.run(
            [sys.executable, "-m", "touch_mapper", "generate", "--osm", str(input_path),
             "--scale", str(scale), "--out-dir", str(output), *options],
            text=True, capture_output=True, timeout=120,
        )
        self.assertEqual(process.returncode, 0, process.stderr)
        return json.loads(process.stdout)

    def test_offline_artifacts_match_print_dimensions_and_feature_description(self):
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "rectangular map"
            manifest = self.render(FIXTURE, output, "--marker", "60.001", "24.002")
            self.assertEqual(json.loads((output / "manifest.json").read_text()), manifest)
            self.assertEqual({path.name for path in output.iterdir()}, set(ARTIFACTS) | {"manifest.json"})
            full = stl_vertices(output / "map.stl")
            solid, = _load_shells(output / "map.stl")
            ways = _load_shells(output / "map-ways.stl")
            rest = _load_shells(output / "map-rest.stl")
            self.assertTrue(ways and rest)
            self.assertEqual(min(z for _, _, z in full), 0)
            self.assertAlmostEqual(sum(part.volume() for part in ways + rest), solid.volume(), delta=0.1)
            for axis, key in enumerate(["printWidthCm", "printHeightCm"]):
                span = max(vertex[axis] for vertex in full) - min(vertex[axis] for vertex in full)
                self.assertAlmostEqual(span, manifest[key] * 10, delta=0.1)
            svg = parse(output / "map.svg").getroot()
            self.assertTrue(svg.tag.endswith("}svg"))
            self.assertTrue((output / "map.pdf").read_bytes().startswith(b"%PDF"))
            content = json.loads((output / "map-content.json").read_text())
            self.assertIn("Main Street", json.dumps(content["A"]))
            self.assertIn("Canal Walk", json.dumps(content["A"]))
            self.assertIn("Library", json.dumps(content["C"]))
            self.assertEqual(content["metadata"]["printHeightsMm"]["buildings"], 2.9)

    def test_empty_map_and_filtered_buildings(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            empty = root / "empty.osm"
            empty.write_text('<osm version="0.6"><bounds minlon="24" minlat="60" maxlon="24.001" maxlat="60.001" /></osm>')
            self.render(empty, root / "empty")
            self.assertTrue(stl_vertices(root / "empty/map.stl"))
            self.assertFalse(stl_vertices(root / "empty/map-ways.stl"))
            self.render(FIXTURE, root / "filtered", "--content-mode", "only-named-roads", "--building-height-mm", "0")
            filtered = json.loads((root / "filtered/map-content.json").read_text())
            self.assertNotIn("Library", json.dumps(filtered))
            self.assertIn("Main Street", json.dumps(filtered["A"]))
            self.assertEqual(filtered["metadata"]["printHeightsMm"]["buildings"], 0)

    def test_big_roads_survive_binary_stl_precision(self):
        fixture = Path(os.environ["TOUCH_MAPPER_RUNTIME"]) / "test/data/map.osm"
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "major roads"
            self.render(fixture, output, "--content-mode", "only-big-roads", scale=1400)
            self.assertEqual(len(_load_shells(output / "map.stl")), 1)
            self.assertTrue(_load_shells(output / "map-ways.stl"))

    def test_close_up_building_keeps_base_flat(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            osm = root / "building.osm"
            osm.write_text("""<osm version="0.6">
                <bounds minlat="60" minlon="24" maxlat="60.00004" maxlon="24.00008"/>
                <node id="1" version="1" lat="60.00001" lon="24.00002"/>
                <node id="2" version="1" lat="60.00001" lon="24.00006"/>
                <node id="3" version="1" lat="60.00003" lon="24.00006"/>
                <node id="4" version="1" lat="60.00003" lon="24.00002"/>
                <way id="5" version="1">
                    <nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/>
                    <tag k="building" v="yes"/>
                </way>
            </osm>""")
            output = root / "close-up"
            self.render(osm, output, "--no-borders", scale=40)
            solid, = _load_shells(output / "map.stl")
            self.assertEqual(solid.bounding_box()[2], 0)
            self.assertGreater(solid.bounding_box()[5], 2.9)
