"""Bake the static Dario-and-Sorrel export into the SFT1 layout in figure.ts.

Mesh indices, materials, UV rectangles and ground contacts refer to that export.
"""

import argparse
import json
import struct
from io import BytesIO
from pathlib import Path

import fast_simplification
import meshoptimizer as mo
import numpy as np
import trimesh
from PIL import Image, ImageFilter
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes


def read_glb(source):
    def chunk(stream, expected):
        length, tag = struct.unpack("<I4s", stream.read(8))
        if tag != expected:
            raise ValueError("Expected a GLB with embedded buffers")
        return stream.read(length)

    with source.open("rb") as stream:
        magic, version, length = struct.unpack("<4sII", stream.read(12))
        if magic != b"glTF" or version != 2 or length != source.stat().st_size:
            raise ValueError("Expected a glTF 2.0 binary")
        doc = json.loads(chunk(stream, b"JSON"))
        data = chunk(stream, b"BIN\0")

    # This export has already baked all skinning and node transforms.
    if (
        len(doc["meshes"]) != 68
        or doc["meshes"][0]["name"] != "Bay coat"
        or doc["meshes"][17]["name"] != "Portrait • skin"
        or not all(set(n) <= {"mesh", "extras", "name"} for n in doc["nodes"])
        or any(v.get("byteStride") for v in doc["bufferViews"])
        or any(a.get("byteOffset") for a in doc["accessors"])
    ):
        raise ValueError("Expected the static Dario-and-Sorrel GLB")
    return doc, data


def cage(positions):
    # Form one watertight envelope around the seated rider and horse.
    # Sweep away strands/straps narrower than a fingertip.
    pts = np.vstack(
        [positions(i) for i in [0, 6, 7, 9, 15, 17, 26, 30, 32, 37, 40, 44, 47, 49, 52, 63]]
    )
    step = 0.018
    lo = pts.min(axis=0) - 0.22
    ijk = ((pts - lo) / step).round().astype(int)
    occ = np.zeros(ijk.max(axis=0) + 12, dtype=bool)
    occ[tuple(ijk.T)] = True
    solid = nd.binary_fill_holes(nd.distance_transform_edt(~occ) < 4.3)
    field = nd.gaussian_filter(nd.distance_transform_edt(solid), 1.25)
    v, t, _, _ = marching_cubes(field, 2.85)
    mesh = trimesh.Trimesh(v * step + lo, t)

    def largest(mesh):
        return max(mesh.split(only_watertight=False), key=lambda m: len(m.faces))

    mesh = largest(mesh)
    mesh.fix_normals()
    v, t = fast_simplification.simplify(
        mesh.vertices.copy(), mesh.faces.copy(), target_count=414, agg=6
    )
    mesh = largest(trimesh.Trimesh(v, t))
    mesh.fix_normals()
    if not mesh.is_volume or len(mesh.vertices) > 256:
        raise ValueError("Failed to build a closed cage with at most 256 nodes")
    v = np.asarray(mesh.vertices).copy()
    # Keep all four hooves on one plane even after simplification.
    contact = (v[:, 1] < 0.063) & (v[:, 2] > -1)
    v[contact, 1] = 0
    v[:, 1] = np.maximum(0, v[:, 1])
    return v, mesh.faces.copy()


def pack(source, out):
    doc, dat = read_glb(source)

    def view(i):
        v = doc["bufferViews"][i]
        off = v.get("byteOffset", 0)
        return memoryview(dat)[off : off + v["byteLength"]]

    def array(i):
        a = doc["accessors"][i]
        n = int(a["type"][-1]) if "VEC" in a["type"] else 1
        return np.frombuffer(
            view(a["bufferView"]),
            {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]],
        ).reshape(-1, n)

    def image(i):
        return Image.open(
            BytesIO(view(doc["images"][doc["textures"][i]["source"]]["bufferView"]))
        ).convert("RGBA")

    def attrs(i):
        return doc["meshes"][i]["primitives"][0]["attributes"]

    def positions(i):
        return array(attrs(i)["POSITION"])

    v, t = cage(positions)

    # Preserve the face, coat, eye and hair texture detail in a single atlas.
    atlas = Image.new("RGBA", (2048, 1024), "white")
    tiles = {
        1: (0, 0, 1024, 1024),
        12: (1024, 0, 512, 1024),
        9: (1536, 0, 512, 512),
        14: (1536, 512, 256, 256),
        3: (1792, 512, 256, 256),
        13: (1536, 768, 256, 256),
    }
    for idx, (x, y, w, h) in tiles.items():
        atlas.paste(image(idx).resize((w - 4, h - 4), Image.Resampling.LANCZOS), (x + 2, y + 2))
    # Per-mesh triangle budgets keep detail in the coat, face and curls.
    levels = {
        0: 44000,
        1: 1450,
        2: 1150,
        3: 200,
        5: 120,
        6: 1800,
        7: 650,
        9: 900,
        10: 980,
        11: 5600,
        13: 1400,
        15: 7800,
        17: 12500,
        21: 2900,
        22: 3600,
        24: 620,
        25: 400,
        26: 2800,
        27: 12500,
        30: 2000,
        32: 7500,
        33: 1800,
        35: 650,
        36: 380,
        37: 4700,
        38: 600,
        39: 1100,
        40: 850,
        41: 400,
        42: 1400,
        44: 1750,
        46: 300,
        47: 4100,
        48: 600,
        49: 3300,
        50: 1400,
        51: 910,
        52: 6300,
        53: 1500,
        54: 2000,
        56: 6500,
        58: 2400,
        60: 3200,
        62: 400,
        63: 2400,
        64: 400,
        65: 2100,
    }
    tree = cKDTree(v)
    pieces = []
    indices = []
    count = 0
    for i, target in levels.items():
        pr = doc["meshes"][i]["primitives"][0]
        a = attrs(i)
        m = doc["materials"][pr["material"]]["pbrMetallicRoughness"]
        xyz = positions(i)
        normals = array(a["NORMAL"])
        triangles = array(pr["indices"]).ravel().astype("u4")
        # Keep authored vertices at UV and material boundaries.
        if len(triangles) > target * 3:
            dst = np.empty_like(triangles)
            num = mo.simplify(dst, triangles, xyz, target_index_count=target * 3, target_error=1.0)
            triangles = dst[:num].copy()
        if not len(triangles):
            continue
        keep, tri = np.unique(triangles, return_inverse=True)
        pos = xyz[keep]
        colors = np.ones((len(keep), 4), dtype="f4")
        colors[:, :3] *= m.get("baseColorFactor", [1] * 4)[:3]
        if "COLOR_0" in a:
            colors[:, :3] *= array(a["COLOR_0"])[keep, :3].astype("f4") / 255
        # The fourth pigment channel controls specular intensity in figure.ts.
        colors[:, 3] = 0.011
        if i in (1, 6, 9, 21, 22, 44):
            colors[:, 3] = 0.08
        elif i in (25, 46, 54, 58, 62, 63):
            colors[:, 3] = 0.28
        elif i in (0, 17, 47, 52):
            colors[:, 3] = 0.026
        uv = np.full((len(keep), 2), [0.96, 0.96], dtype="f4")
        if "baseColorTexture" in m:
            tex = m["baseColorTexture"]["index"]
            coords = array(a["TEXCOORD_0"])[keep]
            if tex in tiles and i != 10:
                x, y, w, h = tiles[tex]
                uv[:] = (coords * [w - 5, h - 5] + [x + 2.5, y + 2.5]) / [2048, 1024]
            else:
                im = image(tex)
                pix = np.asarray(im.filter(ImageFilter.GaussianBlur(1.8)))
                px, py = np.floor(np.mod(coords, 1) * im.size).astype(int).T
                srgb = pix[py % im.height, px % im.width, :3] / 255
                colors[:, :3] *= np.where(
                    srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4
                )
        # Four neighboring nodes, compactly supported and continuous across UV seams.
        dist, ids = tree.query(pos, k=5)
        w = (1 - dist[:, :4] / np.maximum(1e-5, dist[:, 4:])) ** 2 / np.maximum(0.035, dist[:, :4])
        w /= w.sum(axis=1, keepdims=True)
        if not np.isfinite(w).all():
            raise ValueError(f"Invalid skin weights for mesh {i}")
        pieces.append((pos, normals[keep], uv, colors, ids[:, :4], w))
        indices.append(tri.ravel() + count)
        count += len(pos)
    # Write the collision mesh, then the skinned surface and raw RGBA atlas.
    with out.open("wb") as dest:
        dest.write(
            struct.pack(
                "<4sIIIIII",
                b"SFT1",
                len(v),
                t.size,
                count,
                sum(a.size for a in indices),
                *atlas.size,
            )
        )
        for data, dt in [(v, "<f4"), (t, "<u4"), (np.concatenate(indices), "<u4")]:
            np.asarray(data, dtype=dt).tofile(dest)
        for vals in zip(*pieces):
            np.vstack(vals).astype("<f4").tofile(dest)
        dest.write(atlas.tobytes())
    print(f"{out}: {len(v)} nodes, {count} vertices, {sum(a.size for a in indices) // 3} triangles")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Static Dario-and-Sorrel.glb")
    parser.add_argument("output", type=Path, help="Destination .mesh file")
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve():
        parser.error("Choose a different path for the output")
    pack(args.source, args.output)
