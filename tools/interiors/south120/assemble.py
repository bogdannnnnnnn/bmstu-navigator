#!/usr/bin/env python3
"""south120/assemble.py — merge WEST + LOWER + EAST regions into the sheet-120 contract.

Walls: every solid raw wall piece as an independent SIMPLE polygon with real gaps for doors/windows
(NO boolean union, NO hole bridging, no self-intersections). Overlaps at wall junctions are small and hidden.
Slabs: three hand-authored simple closed section contours (slabs.py) along outer wall faces.
Paths are resolved relative to the project folder (the one that contains tools/ and public/),
so the clone directory may have any name; plain python3 stdlib is enough for the public JSON.
Writes:
  public/interiors/120.json       (id=120, w=4096, h=3512, unit=40.3; rooms incl. 61 nodeId + aux)
  public/atlas/120.json           (same slabs + walls, simple format)
  public/interiors/index.json     (via tools/interiors/update_index.py)
Optional QA previews (needs Pillow, never required for reproduction):
  python3 assemble.py --preview [out_dir]   (default out_dir: <project>/.studio/qa/navigator/p3/geo)
"""
import importlib.util
import json
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))           # <project>/tools/interiors/south120
PROJECT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))  # project root: any clone dir name
sys.path.insert(0, HERE)
import core  # noqa: E402
import slabs as slabs_mod  # noqa: E402

INT_DIR = os.path.join(PROJECT, 'public', 'interiors')
ATLAS_DIR = os.path.join(PROJECT, 'public', 'atlas')
TOOLS_INT = os.path.join(PROJECT, 'tools', 'interiors')
QA_DIR = os.path.join(PROJECT, '.studio', 'qa', 'navigator', 'p3', 'geo')  # optional previews only


def _load_region(zone, filename):
    zdir = os.path.join(HERE, zone)
    if zdir not in sys.path:
        sys.path.insert(0, zdir)
    spec = importlib.util.spec_from_file_location(f'south120_{zone}', os.path.join(zdir, filename))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.build()


def _is_simple(poly, eps=1e-9):
    n = len(poly)
    if n < 3 or core.poly_area(poly) < 1e-9:
        return False

    def o(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    def on(a, b, c):
        return (min(a[0], b[0]) - eps <= c[0] <= max(a[0], b[0]) + eps and
                min(a[1], b[1]) - eps <= c[1] <= max(a[1], b[1]) + eps)

    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        if abs(a[0] - b[0]) + abs(a[1] - b[1]) < eps:
            return False
        for j in range(i + 1, n):
            if j == i or (j + 1) % n == i or (i + 1) % n == j:
                continue
            c, d = poly[j], poly[(j + 1) % n]
            o1, o2, o3, o4 = o(a, b, c), o(a, b, d), o(c, d, a), o(c, d, b)
            if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)):
                return False
            if abs(o1) <= eps and on(a, b, c):
                return False
            if abs(o2) <= eps and on(a, b, d):
                return False
            if abs(o3) <= eps and on(c, d, a):
                return False
            if abs(o4) <= eps and on(c, d, b):
                return False
    return True


def _norm_stair_name(n):
    return str(n).strip().upper().replace('STAIR_', '').replace('_', '').replace('-', '')


# rounded facade pylons: 4 symmetric pairs, r=20 circles centred on the wall axes; only the part outside
# the outer wall face is exported, as a 10-gon round bulge (flat chord ON the outer face, apex +9 px -> Xmax 3971).
PYLONS = [
    # (wall axis x, outer face x, centre y, label)
    (3320.0, 3309.0, 38.0, 'D_west_38'), (3320.0, 3309.0, 133.0, 'D_west_133'),
    (3951.0, 3962.0, 38.0, 'D_east_38'), (3951.0, 3962.0, 133.0, 'D_east_133'),
    (3346.0, 3335.0, 467.0, 'hall_west_467'), (3346.0, 3335.0, 600.0, 'hall_west_600'),
    (3942.0, 3953.0, 467.0, 'hall_east_467'), (3942.0, 3953.0, 600.0, 'hall_east_600'),
]


def _pylon_poly(axis_x, face_x, cy, r=20.0, n=10):
    """10-gon rounded protrusion: flat side (chord) on the wall outer face, arc of the r=20 circle outside."""
    assert n == 10, 'rounded pylon is exported as a 10-gon'
    sgn = 1.0 if face_x > axis_x else -1.0
    c0 = math.acos(min(1.0, abs(face_x - axis_x) / r))     # half-angle of the visible arc (acos(11/20) = 56.63 deg)
    # 10 vertices: 2 chord endpoints on the outer face (phi=-c0, +c0), the apex vertex (phi=0 -> face+9 = Xmax/apex exact)
    # and 7 inner arc points (5 steps on the minus side, 4 on the plus side — sub-0.2 px asymmetry, smooth bulge).
    phis = [-c0 + c0 * j / 5.0 for j in range(5)] + [0.0] + [c0 * j / 4.0 for j in range(1, 5)]
    pts = []
    for phi in phis:
        x = axis_x + sgn * r * math.cos(phi)
        y = cy + r * math.sin(phi)
        pts.append([round(x, 3), round(y, 3)])
    pts[0][0] = round(face_x, 3)                           # chord endpoints exactly on the outer face
    pts[-1][0] = round(face_x, 3)
    return pts


# atlas contract: every wall polygon <= 16 vertices. Wide curved strips of the R=1100 class wall are split
# EXACTLY (same silhouette, shared radial edge) at the existing radial partitions inside their angular span.
ARC_CENTER = (3480.0, 2710.0)
ARC_PARTITIONS = [8.7, 18.3, 28.1, 38.6, 47.5, 57.4, 67.1]


def _arc_angle(pt):
    return math.degrees(math.atan2(ARC_CENTER[1] - pt[1], ARC_CENTER[0] - pt[0]))


def _split_wide_arc_wall(poly, partitions=ARC_PARTITIONS, max_verts=16):
    """Split a curved arc strip with >max_verts vertices into two abutting simple polygons along the radial
    division nearest to an existing partition angle (18.3/28.1/57.4/67.1 deg). The cut runs through an existing
    arc vertex and the radially opposite vertex of the same angle: NO new points are introduced, both parts share
    that vertex pair, the silhouette and the raster mask are exactly unchanged (all boundary chains keep their
    original vertices/edges). Returns (parts, partition_angle, cut_angle, [q_outer, q_inner]) or None."""
    if len(poly) <= max_verts:
        return None
    n = len(poly)
    angs = [_arc_angle(q) for q in poly]
    rads = [math.hypot(q[0] - ARC_CENTER[0], q[1] - ARC_CENTER[1]) for q in poly]
    a0, a1 = min(angs), max(angs)
    r_min, r_max = min(rads), max(rads)
    if a1 - a0 > 30.0 or r_max > 1600.0 or r_min < 800.0:
        return None
    r_mid = 0.5 * (r_min + r_max)
    outer = [i for i in range(n) if rads[i] > r_mid]      # contiguous outer chain: 0..m
    inner = [i for i in range(n) if rads[i] <= r_mid]     # inner chain: m+1..n-1 (angles descending)
    if not outer or not inner or outer != list(range(len(outer))) or inner != list(range(len(outer), n)):
        return None
    m = len(outer) - 1                                    # last outer index (e.g. 8 for an 18-gon strip)
    area0 = abs(core.signed_area(poly))
    for gamma in partitions:
        if not (a0 + 0.25 < gamma < a1 - 0.25):
            continue
        # candidate cut vertices: outer chain vertices nearest in angle to the partition axis
        cand = sorted(outer, key=lambda k: (abs(angs[k] - gamma), k))
        for k in cand:
            gcut = angs[k]
            if abs(gcut - gamma) > 0.8:
                break
            # matching inner-chain vertex on the same radial line (same sampled angle, inner chain)
            j_best = min(inner, key=lambda j: abs(angs[j] - gcut))
            if abs(angs[j_best] - gcut) > 0.01:
                continue
            j = j_best
            dy = poly[k][1] - ARC_CENTER[1]
            if dy * (poly[j][1] - ARC_CENTER[1]) <= 0 and abs(poly[k][1] - ARC_CENTER[1]) > 1e-9:
                continue                                  # must be on the same radial ray (not opposite)
            # angular order must be: outer k at gcut, inner j at gcut, with real spans on both sides
            if not (a0 + 0.2 < gcut < a1 - 0.2):
                continue
            part_a = [list(poly[i]) for i in range(0, k + 1)] + [list(poly[i]) for i in range(j, n)]
            part_b = [list(poly[i]) for i in range(k, m + 1)] + [list(poly[i]) for i in range(m + 1, j + 1)]
            if len(part_a) < 3 or len(part_b) < 3:
                continue
            if not (len(part_a) <= max_verts and len(part_b) <= max_verts):
                continue
            if not (_is_simple(part_a) and _is_simple(part_b)):
                continue
            sa, sb, s0 = core.signed_area(part_a), core.signed_area(part_b), core.signed_area(poly)
            if sa * s0 <= 0 or sb * s0 <= 0:
                continue
            if abs(abs(sa) + abs(sb) - area0) > 0.02:
                continue
            # both parts must really share the cut edge (the radial vertex pair k, j)
            qa, qb = list(poly[k]), list(poly[j])
            if not (any(q == qa for q in part_b) and any(q == qb for q in part_a)):
                continue
            return [part_a, part_b], gamma, gcut, [qa, qb]
    return None


def _orient_stair_polygon(poly, flight):
    """Cyclically rotate 4 vertices (winding unchanged) so that mid(p3,p2)-mid(p0,p1) is along `flight`.
    floor3d.js extrudes real 3D steps from edge p0,p1 to edge p3,p2; `flight` is used by SVG only."""
    fx, fy = flight[2] - flight[0], flight[3] - flight[1]
    Lf = math.hypot(fx, fy)
    assert Lf > 1e-9, 'stair flight has zero length'
    best = None
    for k in range(4):
        p = [poly[(k + i) % 4] for i in range(4)]
        m01 = ((p[0][0] + p[1][0]) / 2.0, (p[0][1] + p[1][1]) / 2.0)
        m32 = ((p[3][0] + p[2][0]) / 2.0, (p[3][1] + p[2][1]) / 2.0)
        dx, dy = m32[0] - m01[0], m32[1] - m01[1]
        Ld = math.hypot(dx, dy)
        cos = (dx * fx + dy * fy) / (Ld * Lf) if Ld > 0 else -2.0
        if best is None or cos > best[0]:
            best = (cos, k, p)
    cos, k, p = best
    assert cos > 0.9999, f'stair polygon cannot be aligned with flight: cos={cos}'
    return p, k, cos


def _clean_ring(poly, eps=1e-6):
    """Drop consecutive duplicate vertices (and closing duplicate) from a polygon ring."""
    out = []
    for p in poly:
        q = [round(float(p[0]), 6), round(float(p[1]), 6)]
        if not out or abs(q[0] - out[-1][0]) + abs(q[1] - out[-1][1]) > eps:
            out.append(q)
    while len(out) > 1 and abs(out[0][0] - out[-1][0]) + abs(out[0][1] - out[-1][1]) <= eps:
        out.pop()
    return out


def assemble(verbose=True):
    t0 = time.time()
    west = _load_region('west', 'build_west.py')
    lower = _load_region('lower', 'build_lower.py')
    east = _load_region('east', 'build_east.py')
    regs = [('west', west), ('lower', lower), ('east', east)]

    # ---- rooms: remaining node rooms sorted by preserved N (gaps allowed), then auxiliary (no nodeId).
    # Teaching names come from one canonical table in core.py; unnamed remaining rooms stay ''.
    node_rooms = []
    aux_rooms = []
    for zn, r in regs:
        for rm in r['rooms']:
            n = int(rm['nodeId'].split(':')[-1])
            node_rooms.append({'nodeId': rm['nodeId'], 'name': core.ROOM_NAMES.get(n, ''),
                               'polygon': _clean_ring(rm['polygon']), 'center': rm['center'],
                               'role': rm.get('role', 'room'), 'zone': zn})
        for rm in r['aux']:
            aux_rooms.append({'name': '', 'polygon': _clean_ring(rm['polygon']), 'center': rm['center'],
                              'role': rm.get('role', 'aux'), 'zone': zn})
    node_rooms.sort(key=lambda x: int(x['nodeId'].split(':')[-1]))
    ids_got = [r['nodeId'] for r in node_rooms]
    if ids_got != core.EXPECTED_NODE_IDS:
        raise AssertionError(f'nodeId set mismatch: missing={sorted(set(core.EXPECTED_NODE_IDS) - set(ids_got))} '
                             f'extra={sorted(set(ids_got) - set(core.EXPECTED_NODE_IDS))}')
    rooms = node_rooms + aux_rooms

    # ---- walls: independent simple solid pieces with real openings (no union, no bridges)
    walls = []
    input_wall_count = 0
    for zn, r in regs:
        for p in r['walls_raw']:
            pp = [[round(float(q[0]), 6), round(float(q[1]), 6)] for q in p]
            if not _is_simple(pp):
                raise AssertionError(f'{zn}: raw wall piece is not simple: {pp[:3]}')
            walls.append(pp)
            input_wall_count += 1
    # atlas contract: every wall polygon <= 16 vertices. Split wide arc strips of the R=1100 class wall
    # into two abutting parts at an existing radial partition (exact cut: shared vertex pair, same silhouette).
    arc_splits = []
    i = 0
    while i < len(walls):
        if len(walls[i]) > 16:
            res_split = _split_wide_arc_wall(walls[i], ARC_PARTITIONS, 16)
            if res_split is None:
                raise AssertionError(f'wall[{i}] has {len(walls[i])} vertices (>16) and no valid radial split')
            parts, gamma, gcut, cut_pair = res_split
            walls[i] = parts[0]
            walls.insert(i + 1, parts[1])
            arc_splits.append({'wall_index': i, 'angle': gamma, 'cut_angle': round(gcut, 6),
                               'deviation_deg': round(gcut - gamma, 6),
                               'vertices': [len(parts[0]), len(parts[1])],
                               'cut': cut_pair, 'shared_pair': cut_pair})
            i += 2
        else:
            i += 1
    for k, w in enumerate(walls):
        assert len(w) <= 16, f'wall[{k}] has {len(w)} vertices (>16)'
    raw_wall_count = len(walls)                   # 284 = 280 input + 4 extra parts of the split arc strips
    # export the 8 rounded facade protrusions as real 10-gon wall polygons (visible in 2D + 3D);
    # they legitimately protrude ~9 px beyond the slab edge; preview draws them once (from walls).
    pylon_walls = []
    for (axis_x, face_x, cy, lab) in PYLONS:
        pp = _pylon_poly(axis_x, face_x, cy)
        assert len(pp) == 10 and _is_simple(pp), f'pylon {lab} is not a simple 10-gon'
        walls.append(pp)
        pylon_walls.append(pp)

    # ---- slabs: manual section outer contours (simple, no holes)
    slabs = [[[round(float(q[0]), 3), round(float(q[1]), 3)] for q in p] for p in slabs_mod.build_slabs()]
    for i, p in enumerate(slabs):
        if not _is_simple(p):
            raise AssertionError(f'slab section {i} is not simple')
        if len(p) > 700:
            raise AssertionError(f'slab section {i} has {len(p)} vertices (>700)')
    if verbose:
        print(f'walls: {len(walls)} simple raw pieces; slabs: {len(slabs)} manual sections, verts {[len(p) for p in slabs]}')

    # ---- concat doors/windows/stairs/free/details
    doors, windows, stairs, free = [], [], [], []
    details = {}
    meta = {
        'regions': {},
        'seams': {
            'west_lower': 'a=327 face line x=660.4442+0.052*y for y 2710..2972; corridor seam x=815.33 for y 2972..3110; u35 wall x=642 (faces 638/646) for y 3110..3375',
            'lower_east': 'radial wall alpha=0 axis y=2710 x=2018..2569 (thickness 22); outer arc R=1462 starts at (2018,2710)',
        },
        'reper_tower_joint': [3954, 1570],
        'unit_m': 40.3,
        'thickness': {'T_OUT': 22, 'T_STR': 17, 'T_IN': 8, 'T_AUX': 6, 'T_COR': 21, 'arc_classes_R1100': 18, 'arc_radial_partitions': 9},
        'walls_note': f'walls = {input_wall_count} independent simple raw pieces (4 wide R=1100 arc strips split into 8 abutting parts -> {raw_wall_count} along radial divisions at 18.3/28.1/57.4/67.1 deg via existing outer+inner arc vertex pairs: no new points, shared pair, same silhouette and raster mask) + 8 ten-gon rounded facade pylons (flat chord on outer wall face, apex +9 px, Xmax=3971); every wall polygon <= 16 vertices; no boolean union, no hole bridges',
        'arc_wall_splits': arc_splits,
        'pylons_note': 'rounded pylons: r=20 circles centred on wall axes, exported part outside the outer face as 10-gon bulge; 4 pairs: D (3320/3951, y=38/133), hall u59 (3346/3942, y=467/600)',
        'stairs_note': 'each stairs[i].polygon is cyclically shifted (winding kept) so mid(p3,p2)-mid(p0,p1) runs along flight (floor3d uses p0,p1 -> p3,p2; SVG uses flight)',
        'slabs_note': 'slabs = 3 manual simple section contours (west, lower, east) along outer wall faces, +0.3 px outward margin',
        'arc_windows_outer_alpha': [5.2, 12.0, 15.5, 21.9, 25.4, 31.7, 35.1, 41.3, 44.6, 51.1, 54.5, 60.6, 64.0, 70.3, 73.9],
        'arc_windows_inner_alpha': [3.5, 13.9, 23.0, 32.7, 42.6, 52.1, 62.0, 72.3],
        'corrections': 'Astra 19.12 (p9/120.md): west merge u6+7, dining u16 (u16+17+18+closets, corner L wall), u35=u35+36+37, u38=u38+39, Z=u62/313юа=u63, V split u49 (325юв) + free vestibule, I jumper removed / u57 open gallery; names 43 in rooms[].name; nodeId remains u:120:N (gaps allowed)',
    }
    meta['names'] = {f'u:120:{n}': nm for n, nm in sorted(core.ROOM_NAMES.items())}
    for zn, r in regs:
        doors.extend(r['doors'])
        windows.extend(r['windows'])
        for st in r['stairs']:
            st2 = dict(st)
            st2['source_name'] = st.get('name')
            st2['name'] = _norm_stair_name(st.get('name'))
            if st.get('flight'):
                p_rot, k, cos = _orient_stair_polygon(st['polygon'], st['flight'])
                st2['polygon'] = p_rot
                st2['vertex_shift'] = k
                st2['step_align_cos'] = round(cos, 9)
            stairs.append(st2)
        free.extend([{'polygon': _clean_ring(f['polygon']), 'role': f.get('role', 'free'), 'zone': zn} for f in r['free']])
        for k, v in (r.get('details') or {}).items():
            if isinstance(v, list):
                details.setdefault(k, []).extend(v)
            else:
                details.setdefault(k, v)
        meta['regions'][zn] = r.get('meta', {})
    # stable stair order: A1,A2,B1,B2,V1,V2,I1,I2,I3,D1,D2
    order = {k: i for i, k in enumerate(['A1', 'A2', 'B1', 'B2', 'V1', 'V2', 'I1', 'I2', 'I3', 'D1', 'D2'])}
    stairs.sort(key=lambda s: order.get(s['name'], 99))
    meta['pylons_in_walls'] = [{'wall_index': raw_wall_count + i, 'axis_x': a, 'face_x': f, 'center_y': c,
                                'apex_x': round(f + (9.0 if f > a else -9.0), 3), 'vertices': 10}
                               for i, (a, f, c, _) in enumerate(PYLONS)]
    meta['counts'] = {
        'rooms_node': len(node_rooms), 'rooms_named': sum(1 for r in node_rooms if r['name']), 'rooms_aux': len(aux_rooms),
        'walls': len(walls), 'slabs': len(slabs),
        'doors': len(doors), 'windows': len(windows), 'stairs': len(stairs), 'free': len(free),
        'wall_raw_pieces': input_wall_count, 'arc_wall_splits': len(arc_splits),
        'walls_before_pylons': raw_wall_count, 'rounded_pylon_walls': len(pylon_walls),
    }

    doc = {'id': 120, 'w': 4096, 'h': 3512, 'unit': 40.3,
           'slabs': slabs, 'walls': walls, 'rooms': rooms,
           'doors': doors, 'windows': windows, 'stairs': stairs, 'free': free,
           'details': details, 'meta': meta}
    atlas = {'w': 4096, 'h': 3512, 'walls': walls, 'slabs': slabs}

    os.makedirs(INT_DIR, exist_ok=True)
    os.makedirs(ATLAS_DIR, exist_ok=True)
    core.dump_json(doc, os.path.join(INT_DIR, '120.json'))
    core.dump_json(atlas, os.path.join(ATLAS_DIR, '120.json'))

    # ---- update interiors/index.json with the project tool
    spec = importlib.util.spec_from_file_location('update_index_mod', os.path.join(TOOLS_INT, 'update_index.py'))
    uim = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(uim)
    uim.main()

    if verbose:
        print(f'assembled in {time.time() - t0:.2f}s: {meta["counts"]}')
    return doc


def main():
    argv = sys.argv[1:]
    with_preview = '--preview' in argv
    qa_dir = QA_DIR
    if with_preview:
        i = argv.index('--preview')
        if i + 1 < len(argv) and not argv[i + 1].startswith('--'):
            qa_dir = os.path.abspath(argv[i + 1])
    doc = assemble(verbose=True)
    if with_preview:                      # optional QA previews (needs Pillow); plain assemble writes only public JSON
        import render_preview
        render_preview.render_all(doc, qa_dir)
        core.dump_json(doc['meta']['counts'] | {'unit': doc['unit'], 'id': doc['id'], 'w': doc['w'], 'h': doc['h']},
                       os.path.join(qa_dir, 'build_report.json'))
        print('previews ->', qa_dir)


if __name__ == '__main__':
    main()
