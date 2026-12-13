import tempfile
import unittest
from pathlib import Path

from manifold3d import Manifold, OpType

from touch_mapper import tiling
from touch_mapper.osm import Bounds
from touch_mapper.print_mesh import _load_shells, _solid_facets, _write_stl

BASE = 114.2, 22.4, 114.22, 22.42
WIDTH_MM = 80.0
HEIGHT_MM = 100.0
FRAME_HEIGHT_MM = 3.2


def framed_tile():
    """A stand-in tile: flat base plus a raised border frame of known height."""
    base = Manifold.cube((WIDTH_MM, HEIGHT_MM, 0.6))
    outer = Manifold.cube((WIDTH_MM, HEIGHT_MM, FRAME_HEIGHT_MM))
    inner = Manifold.cube((WIDTH_MM - 2.4, HEIGHT_MM - 2.4, FRAME_HEIGHT_MM)).translate((1.2, 1.2, 0))
    return base + (outer - inner)


def write_tile(path: Path, solid: Manifold):
    _write_stl(path, _solid_facets(path.name, solid, single_piece=True))


def load(path: Path):
    return Manifold.batch_boolean(_load_shells(path, repair=True), OpType.Add)


class SplitBoundsTest(unittest.TestCase):
    def test_grid_shape_and_order(self):
        tiles = tiling.split_bounds(Bounds(*BASE), 3, 2)
        self.assertEqual(len(tiles), 2)
        self.assertEqual([len(row) for row in tiles], [3, 3])
        # Rows run north to south, columns west to east.
        self.assertAlmostEqual(tiles[0][0].north, BASE[3])
        self.assertEqual(tiles[0][0].west, BASE[0])
        self.assertAlmostEqual(tiles[-1][-1].south, BASE[1])
        self.assertEqual(tiles[-1][-1].east, BASE[2])
        self.assertAlmostEqual(tiles[0][0].south, tiles[1][0].north)

    def test_tiles_are_contiguous_and_valid(self):
        tiles = tiling.split_bounds(Bounds(*BASE), 2, 2)
        for row in tiles:
            for col in range(1, len(row)):
                self.assertEqual(row[col].west, row[col - 1].east)
        for above, below in zip(tiles, tiles[1:]):
            for left, right in zip(above, below):
                self.assertEqual(left.south, right.north)
                self.assertEqual(left.west, right.west)
                self.assertEqual(left.east, right.east)

    def test_tiles_have_equal_print_height(self):
        tiles = tiling.split_bounds(Bounds(*BASE), 1, 4)
        heights = [round(tile[0].print_dimensions(1000)[1], 6) for tile in tiles]
        self.assertEqual(len(set(heights)), 1)

    def test_rejects_absurd_grids(self):
        with self.assertRaises(ValueError):
            tiling.split_bounds(Bounds(*BASE), 0, 2)
        with self.assertRaises(ValueError):
            tiling.split_bounds(Bounds(*BASE), 11, 1)

    def test_tile_name_counts_from_north_west(self):
        self.assertEqual(tiling.tile_name(0, 0), "tile-r1c1")
        self.assertEqual(tiling.tile_name(1, 2), "tile-r2c3")

    def test_preserves_outer_bounds_exactly(self):
        bounds = Bounds(114.209, 22.426, 114.213, 22.43)
        tiles = tiling.split_bounds(bounds, 2, 2)
        self.assertEqual(tiles[0][0].north, bounds.north)
        self.assertEqual(tiles[-1][-1].south, bounds.south)
        self.assertEqual(tiles[-1][-1].east, bounds.east)


class CutTilesTest(unittest.TestCase):
    def test_preserves_tall_road_relief(self):
        with tempfile.TemporaryDirectory() as name:
            source = Path(name)
            base = framed_tile()
            road = Manifold.cube((10, 2, 8)).translate((WIDTH_MM / 2 - 5, 10, 0.6))
            write_tile(source / "map.stl", base + road)
            write_tile(source / "map-rest.stl", base)
            _write_stl(source / "map-ways.stl", _solid_facets("map-ways.stl", road))

            tiling.cut_tiles(source, source, 2, 1, (WIDTH_MM / 2, HEIGHT_MM))

            for col in (1, 2):
                for part in ("map.stl", "map-ways.stl"):
                    with self.subTest(col=col, part=part):
                        tile = load(source / f"tile-r1c{col}" / part)
                        height = load(source / part).bounding_box()[5] + tiling.KEYED_BASE_MM
                        self.assertAlmostEqual(tile.bounding_box()[5], height, places=5)


class ApplyTabsTest(unittest.TestCase):
    def test_keys_and_notches_change_the_solid(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "map.stl"
            write_tile(path, framed_tile())
            original = load(path)
            tiling.apply_tabs(path, north=True, south=True)
            changed = load(path)
            self.assertEqual(len(changed.decompose()), 1)
            # The north key adds material; the south notch removes more.
            self.assertGreater(changed.volume(), original.volume())
            self.assertLess(changed.bounding_box()[5], FRAME_HEIGHT_MM + tiling.KEY_DEPTH_MM + 0.01)

    def test_neighbouring_tabs_mate(self):
        with tempfile.TemporaryDirectory() as name:
            work = Path(name)
            south_tile, north_tile = work / "south.stl", work / "north.stl"
            write_tile(south_tile, framed_tile())
            write_tile(north_tile, framed_tile())
            tiling.apply_tabs(south_tile, north=True)
            tiling.apply_tabs(north_tile, south=True)
            key_solid, socket_solid = load(south_tile), load(north_tile)
            shifted = key_solid.translate((0, HEIGHT_MM, 0))
            overlap = Manifold.batch_boolean([shifted, socket_solid], OpType.Intersect)
            # The key sits inside the notch void, so the assembled solids touch
            # but do not interpenetrate beyond the fit clearance.
            self.assertLess(overlap.volume(), 0.05)
            self.assertEqual(len(key_solid.decompose()), 1)
            self.assertEqual(len(socket_solid.decompose()), 1)

    def test_outer_edges_are_untouched(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "map.stl"
            write_tile(path, framed_tile())
            tiling.apply_tabs(path, east=True)
            changed = load(path)
            # An east key protrudes past the print edge by the key depth.
            self.assertAlmostEqual(changed.bounding_box()[3], WIDTH_MM + tiling.KEY_DEPTH_MM, places=3)

    def test_rectangular_neighbours_mate_on_both_axes_above_build_plane(self):
        for key, notch, axis in (("north", "south", 1), ("east", "west", 0)):
            with self.subTest(key=key), tempfile.TemporaryDirectory() as name:
                key_path = Path(name) / "key.stl"
                notch_path = Path(name) / "notch.stl"
                write_tile(key_path, framed_tile())
                write_tile(notch_path, framed_tile().scale((1.02, 0.99, 0.85)))
                footprint = WIDTH_MM, HEIGHT_MM
                tiling.apply_tabs(key_path, **{key: True}, dimensions=footprint)
                tiling.apply_tabs(notch_path, **{notch: True}, dimensions=footprint)
                positive, negative = load(key_path), load(notch_path)
                outward = [0, 0, 0]
                outward[axis] = footprint[axis]
                tab = positive.trim_by_plane(tuple(int(i == axis) for i in range(3)), footprint[axis])
                self.assertGreater(tab.volume(), 15)
                self.assertAlmostEqual(tab.bounding_box()[2], tiling.KEY_BOTTOM_MM)
                self.assertAlmostEqual((tab.bounding_box()[1 - axis] + tab.bounding_box()[4 - axis]) / 2,
                                       footprint[1 - axis] / 2)
                self.assertLess((positive ^ negative.translate(outward)).volume(), 0.001)

    def test_split_stls_keep_the_same_keyed_geometry(self):
        with tempfile.TemporaryDirectory() as name:
            full, rest, ways = (Path(name) / part for part in ("map.stl", "map-rest.stl", "map-ways.stl"))
            frame = framed_tile()
            road = Manifold.cube((4, 4, 1)).translate((38, 1.2, 0.6))
            write_tile(full, frame + road)
            write_tile(rest, frame)
            _write_stl(ways, _solid_facets(ways.name, road))
            tiling.apply_tabs(full, east=True, south=True)
            self.assertGreater(load(rest).bounding_box()[3], WIDTH_MM)
            self.assertAlmostEqual(load(full).volume(), load(rest).volume() + load(ways).volume(), places=3)

    def test_requires_a_border_frame(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "map.stl"
            write_tile(path, Manifold.cube((WIDTH_MM, HEIGHT_MM, 2.0)))
            with self.assertRaises(ValueError):
                tiling.apply_tabs(path, north=True)

    def test_noop_without_edges(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "map.stl"
            write_tile(path, framed_tile())
            before = path.stat().st_mtime_ns
            tiling.apply_tabs(path)
            self.assertEqual(path.stat().st_mtime_ns, before)


if __name__ == "__main__":
    unittest.main()


class TileMapsTest(unittest.TestCase):
    def test_grid_generates_once_and_cuts_shared_road_and_building(self):
        import argparse
        import json
        from unittest.mock import patch

        from touch_mapper import cli

        args = argparse.Namespace(
            bbox=list(BASE), tiles=(2, 2), scale=3100, out_dir=Path("grid"),
            content_mode="normal", road_density=None, building_height_mm=None,
            road_height_mm=None, path_height_mm=None, railway_height_mm=None,
        )
        with tempfile.TemporaryDirectory() as name:
            args.out_dir = Path(name) / "grid"
            def render(runtime, source_args):
                source = source_args.out_dir
                source.mkdir()
                width, height = (cm * 10 for cm in Bounds(*BASE).print_dimensions(args.scale))
                plate = Manifold.cube((width, height, 0.6))
                building = Manifold.cube((8, 8, 3)).translate((width / 2 - 4, height / 2 - 4, 0.6))
                road = Manifold.cube((width, 2, 1)).translate((0, height / 3, 0.6))
                write_tile(source / "map.stl", plate + building + road)
                write_tile(source / "map-rest.stl", plate + building)
                _write_stl(source / "map-ways.stl", _solid_facets("map-ways.stl", road))

            with patch.object(cli, "generate", side_effect=render) as fake:
                manifest = cli.tile_maps(object(), args)
            fake.assert_called_once()
            self.assertEqual(fake.call_args.args[1].bbox, list(BASE))
            self.assertEqual(fake.call_args.args[1].out_dir.name, "whole-map")
            self.assertEqual(manifest["grid"], {"cols": 2, "rows": 2})
            self.assertEqual(len(manifest["tiles"]), 4)
            self.assertEqual(manifest["tiles"][0]["keys"], ["east"])
            self.assertEqual(manifest["tiles"][0]["notches"], ["south"])
            self.assertEqual(manifest["tiles"][-1]["keys"], ["north"])
            self.assertEqual(manifest["tiles"][-1]["notches"], ["west"])
            recorded = json.loads((args.out_dir / "tiles.json").read_text())
            self.assertEqual([t["name"] for t in recorded["tiles"]], manifest and
                             [t["name"] for t in manifest["tiles"]])
            width, height = manifest["tileWidthMm"], manifest["tileHeightMm"]
            sw, se = (args.out_dir / f"tile-r2c{col}" for col in (1, 2))
            for part, z in (("map-ways.stl", 3.5), ("map-rest.stl", 5)):
                left, right = (load(tile / part).slice(z) for tile in (sw, se))
                delta = 0.01
                edge = tiling.CrossSection.square((delta, height))
                left = (left ^ edge.translate((width - delta, 0))).translate((-width + delta, 0))
                right ^= edge
                self.assertGreater(left.area(), 0.01)
                self.assertLess((left - right).area() + (right - left).area(), 0.0001)
