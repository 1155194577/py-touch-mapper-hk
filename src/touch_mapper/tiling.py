"""Split a map into adjoining tiles with alignment keys for assembly.

Every tile is a normal ``generate`` run on a sub-bounds at the same scale.
Afterwards small keys (north and east interior edges) and matching notches
(south and west interior edges) are machined into the raised border frame of
each tile's ``map.stl``, so neighbours register when the tiles are butted
together on a backing board. The keys live inside the border band the pinned
converter draws around every map; their vertical extent is measured from the
finished STL instead of assumed from converter constants.
"""

import math
from pathlib import Path

from manifold3d import CrossSection, Error, Manifold, OpType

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
KEY_PROBE_MM = 4.0  # probe box half-length along the edge when measuring the band
BAND_WIDTH_MM = 1.2  # pinned upstream converter/tactile_constants.py frame width
CLEARANCE_MM = 0.2  # notches are larger than keys by this much per side
FLOOR_MM = 0.2  # key bottom above the notch bottom
MIN_BAND_TOP_MM = 2.4  # shortest usable frame band top for a 1 mm key
CAP_MM = 0.35  # material left above a notch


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
        north = _mercator_lat(north_y - row * step_y)
        south = _mercator_lat(north_y - (row + 1) * step_y)
        tiles.append([
            Bounds(bounds.west + col * step_x, south, bounds.west + (col + 1) * step_x, north)
            for col in range(cols)
        ])
    return tiles


def tile_name(row: int, col: int):
    """Directory name for the tile at ``row`` (0 = north) and ``col`` (0 = west)."""
    return f"tile-r{row + 1}c{col + 1}"


def _band_top(solid: Manifold, edge: str, center: float):
    """Measure the top of the raised border frame at the middle of an edge."""
    x0, y0, _, x1, y1, _ = solid.bounding_box()
    depth = BAND_WIDTH_MM + 0.05
    if edge == "north":
        size, offset = (2 * KEY_PROBE_MM, depth, 20), (center - KEY_PROBE_MM, y1 - depth, -1)
    elif edge == "south":
        size, offset = (2 * KEY_PROBE_MM, depth, 20), (center - KEY_PROBE_MM, y0, -1)
    elif edge == "east":
        size, offset = (depth, 2 * KEY_PROBE_MM, 20), (x1 - depth, center - KEY_PROBE_MM, -1)
    else:
        size, offset = (depth, 2 * KEY_PROBE_MM, 20), (x0, center - KEY_PROBE_MM, -1)
    probe = Manifold.cube(size).translate(offset)
    band = Manifold.batch_boolean([solid, probe], OpType.Intersect)
    if band.is_empty():
        raise ValueError(f"map has no raised border on its {edge} edge; alignment keys need the default borders")
    top = band.bounding_box()[5]
    if top < MIN_BAND_TOP_MM:
        raise ValueError(f"map border on the {edge} edge is too short for alignment keys")
    return top


def _key_section():
    """Trapezoid cross-section: wide mouth at y=0, chamfered tip at y=KEY_DEPTH_MM."""
    thin = 0.01
    mouth = CrossSection.square((KEY_LENGTH_MM, thin), center=True).translate((0, thin / 2))
    tip = CrossSection.square((KEY_LENGTH_MM - 2 * KEY_LEAD_MM, thin), center=True).translate(
        (0, KEY_DEPTH_MM - thin / 2)
    )
    return CrossSection.compose([mouth, tip]).hull()


def _notch_section():
    """Notch cross-section: the key profile grown by the fit clearance, with its
    wide mouth reaching 1 mm past the edge face for a clean cut."""
    thin = 0.01
    length = KEY_LENGTH_MM + 2 * CLEARANCE_MM
    depth = KEY_DEPTH_MM + CLEARANCE_MM
    mouth = CrossSection.square((length, thin), center=True).translate((0, -1 + thin / 2))
    tip = CrossSection.square((length - 2 * KEY_LEAD_MM, thin), center=True).translate((0, depth - thin / 2))
    return CrossSection.compose([mouth, tip]).hull()


def _prism(section, section_width: float, edge: str, edge_coord: float, center: float, z_bottom: float, z_top: float):
    """Extrude a tab cross-section onto one edge and place it in map coordinates.

    The section runs from its mouth at local y=0 towards +y; ``rotate(-90)``
    turns that into +x for the east and west edges. ``edge_coord`` is the map
    coordinate of the edge face.
    """
    if edge in ("north", "south"):
        return section.extrude(z_top - z_bottom).translate((center - section_width / 2, edge_coord, 0))
    # Rotate the section, not the solid: Manifold.rotate is unusable here.
    return section.rotate(-90).extrude(z_top - z_bottom).translate((edge_coord, center, 0))


def apply_tabs(stl_path: Path, *, north=False, east=False, south=False, west=False):
    """Machine alignment keys and notches into a finished tile's map STL.

    Keys protrude from the north and east interior edges; matching notches are
    cut into the south and west interior edges. The STL is rewritten in place.
    """
    wanted = (("north", north), ("east", east), ("south", south), ("west", west))
    if not any(flag for _, flag in wanted):
        return
    solid = Manifold.batch_boolean(_load_shells(stl_path, repair=True), OpType.Add)
    x0, y0, z0, x1, y1, _ = solid.bounding_box()
    if abs(z0) > 0.5:
        raise ValueError(f"cannot add alignment keys to {stl_path.name}: the base is not on the build plane")
    width, height = x1 - x0, y1 - y0
    z_bottom = BASE_HEIGHT_MM + FLOOR_MM
    key_top = notch_top = None
    additions, removals = [], []
    for edge, flag in wanted:
        if not flag:
            continue
        center = (y0 + y1) / 2 if edge in ("north", "south") else (x0 + x1) / 2
        edge_coord = y1 if edge == "north" else y0 if edge == "south" else x1 if edge == "east" else x0
        band = _band_top(solid, edge, center)
        z_top = band - CAP_MM
        if z_top - z_bottom < 1.0:
            raise ValueError(f"map border on the {edge} edge is too short for alignment keys")
        if edge in ("north", "east"):
            additions.append(_prism(_key_section(), KEY_LENGTH_MM, edge, edge_coord, center, z_bottom, z_top))
        else:
            removals.append(_prism(
                _notch_section(), KEY_LENGTH_MM + 2 * CLEARANCE_MM,
                edge, edge_coord, center, BASE_HEIGHT_MM, z_top + FLOOR_MM,
            ))
    for prism in additions:
        solid = solid + prism
    for prism in removals:
        solid = solid - prism
    if solid.status() != Error.NoError or solid.is_empty():
        raise ValueError(f"could not add alignment keys to {stl_path.name}")
    _write_stl(stl_path, _solid_facets(stl_path.name, solid, single_piece=True))
