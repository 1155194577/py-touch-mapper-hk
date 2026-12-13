"""Split a map into adjoining tiles with alignment keys for assembly.

Tile STLs are cut from a single printable map. Keys and matching notches
join the tiles below the continuous map relief.
"""

import math
from pathlib import Path

from manifold3d import CrossSection, Manifold, OpType

from .osm import Bounds, mercator_y
from .print_mesh import (
    BASE_HEIGHT_MM,
    _load_shells,
    _solid_facets,
    _write_stl,
)

# All sizes in millimetres.
KEY_DEPTH_MM = 2.4  # how far a key protrudes; how deep a notch is cut
KEY_LENGTH_MM = 6.0  # key span along the edge
KEY_LEAD_MM = 0.6  # chamfer on the key tip for easier insertion
CLEARANCE_MM = 0.2  # notches are larger than keys by this much per side
KEY_BOTTOM_MM = BASE_HEIGHT_MM + 0.25
KEY_TOP_MM = 2.2
KEY_JOIN_MM = 0.05
KEYED_BASE_MM = 2.6


def _mercator_lat(y):
    return math.degrees(math.atan(math.sinh(2 * math.pi * y)))


def split_bounds(bounds: Bounds, cols: int, rows: int):
    """Split bounds into an evenly sized ``rows`` x ``cols`` grid.

    Returns a list of rows from north to south; within a row, tiles run west
    to east. Rows are equal in Mercator y, so each tile covers the same print
    height; columns are equal in longitude.
    """
    if not (1 <= cols <= 10 and 1 <= rows <= 10):
        raise ValueError("--tiles must be between 1x1 and 10x10")
    north_y = mercator_y(bounds.north)
    south_y = mercator_y(bounds.south)
    step_y = (north_y - south_y) / rows
    step_x = (bounds.east - bounds.west) / cols
    tiles = []
    for row in range(rows):
        north = bounds.north if row == 0 else _mercator_lat(north_y - row * step_y)
        south = bounds.south if row == rows - 1 else _mercator_lat(north_y - (row + 1) * step_y)
        tiles.append([
            Bounds(bounds.west + col * step_x, south,
                   bounds.east if col == cols - 1 else bounds.west + (col + 1) * step_x, north)
            for col in range(cols)
        ])
    return tiles


def tile_name(row: int, col: int):
    """Directory name for the tile at ``row`` (0 = north) and ``col`` (0 = west)."""
    return f"tile-r{row + 1}c{col + 1}"


def cut_tiles(source: Path, output: Path, cols, rows, dimensions):
    names = ("map.stl", "map-rest.stl", "map-ways.stl")
    solids = [Manifold.batch_boolean(_load_shells(source / name), OpType.Add) for name in names]
    x0, y0, _, x1, y1, _ = solids[1].bounding_box()
    top = max(solid.bounding_box()[5] for solid in solids if not solid.is_empty())
    width, height = dimensions
    solids = [solid.translate((-x0, -y0, 0)).scale((cols * width / (x1 - x0), rows * height / (y1 - y0), 1))
              for solid in solids]
    foundation = Manifold.cube((width, height, KEYED_BASE_MM))
    for row in range(rows):
        for col in range(cols):
            x, y = col * width, (rows - 1 - row) * height
            cutter = Manifold.cube((width, height, top + 2)).translate((x, y, -1))
            directory = output / tile_name(row, col)
            directory.mkdir()
            for i, (name, solid) in enumerate(zip(names, solids)):
                part = (solid ^ cutter).translate((-x, -y, KEYED_BASE_MM))
                if i != 2:
                    part += foundation
                _write_stl(directory / name, _solid_facets(name, part, single_piece=i == 0))
            apply_tabs(directory / names[0], north=row > 0, east=col < cols - 1,
                       south=row < rows - 1, west=col > 0)


def _prism(edge, edge_coord, center, *, notch):
    clearance = CLEARANCE_MM if notch else 0
    start = -1 if notch else -KEY_JOIN_MM
    mouth = KEY_LENGTH_MM / 2 + clearance
    tip = mouth - KEY_LEAD_MM
    contour = [(-mouth, start), (mouth, start), (mouth, 0), (tip, KEY_DEPTH_MM)]
    if notch:
        contour.extend([(tip, KEY_DEPTH_MM + clearance), (-tip, KEY_DEPTH_MM + clearance)])
    contour.extend([(-tip, KEY_DEPTH_MM), (-mouth, 0)])
    section = CrossSection([contour])
    bottom = KEY_BOTTOM_MM - clearance
    height = KEY_TOP_MM + clearance - bottom
    if edge in ("north", "south"):
        return section.extrude(height).translate((center, edge_coord, bottom))
    return section.rotate(-90).extrude(height).translate((edge_coord, center, bottom))


def apply_tabs(stl_path: Path, *, north=False, east=False, south=False, west=False, dimensions=None):
    """Machine alignment keys and notches into a finished tile's map STL.

    Keys protrude from the north and east interior edges; matching notches are
    cut into the south and west interior edges. Dimensions, if given, are the
    shared tile footprint in millimetres. The STLs are rewritten in place.
    """
    wanted = (("north", north), ("east", east), ("south", south), ("west", west))
    if not any(flag for _, flag in wanted) and dimensions is None:
        return
    paths = (stl_path, stl_path.with_name("map-rest.stl"), stl_path.with_name("map-ways.stl"))
    solids = {path: Manifold.batch_boolean(_load_shells(path), OpType.Add)
              for path in paths if path == stl_path or path.is_file()}
    full = solids[stl_path]
    x0, y0, z0, x1, y1, _ = solids.get(paths[1], full).bounding_box()
    if z0 != 0:
        raise ValueError(f"cannot add alignment keys to {stl_path.name}: the base is not on the build plane")
    if dimensions is not None:
        width, height = dimensions
        solids = {path: solid.translate((-x0, -y0, 0)).scale((width / (x1 - x0), height / (y1 - y0), 1))
                  for path, solid in solids.items()}
        full = solids[stl_path]
        x0, y0, x1, y1 = 0, 0, width, height
    additions, removals = [], []
    for edge, flag in wanted:
        if not flag:
            continue
        center = (x0 + x1) / 2 if edge in ("north", "south") else (y0 + y1) / 2
        edge_coord = y1 if edge == "north" else y0 if edge == "south" else x1 if edge == "east" else x0
        notch = edge in ("south", "west")
        inward = edge_coord if notch else edge_coord - KEY_JOIN_MM
        z_top = KEY_TOP_MM + (CLEARANCE_MM if notch else 0)
        if edge in ("north", "south"):
            probe = Manifold.cube((KEY_LENGTH_MM, KEY_JOIN_MM, KEY_JOIN_MM))
            probe = probe.translate((center - KEY_LENGTH_MM / 2, inward, z_top))
        else:
            probe = Manifold.cube((KEY_JOIN_MM, KEY_LENGTH_MM, KEY_JOIN_MM))
            probe = probe.translate((inward, center - KEY_LENGTH_MM / 2, z_top))
        if (full ^ probe).volume() < probe.volume() * 0.9:
            raise ValueError(f"map has no raised border on its {edge} edge; alignment keys need the default borders")
        if notch:
            removals.append(_prism(edge, edge_coord, center, notch=True))
        else:
            additions.append(_prism(edge, edge_coord, center, notch=False))
    facets = {}
    for path, solid in solids.items():
        if path != paths[2]:
            solid = Manifold.batch_boolean([solid, *additions], OpType.Add)
        for prism in removals:
            solid = solid - prism
        facets[path] = _solid_facets(path.name, solid, single_piece=path == stl_path)
    for path, data in facets.items():
        _write_stl(path, data)
