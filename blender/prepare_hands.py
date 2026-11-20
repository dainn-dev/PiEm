"""
Chuẩn bị mô hình bàn tay cho PiEm từ WebXR Input Profiles "generic-hand" (MIT), export
assets/models/hands.glb (cả 2 tay).

Nguồn (không đưa vào repo, tải bằng npm, không chạy script của gói):
    npm pack @webxr-input-profiles/assets@1.0.20 --ignore-scripts
    tar -xzf webxr-input-profiles-assets-1.0.20.tgz
    → package/dist/profiles/generic-hand/{left,right}.glb

Chạy (headless, tiến trình riêng — KHÔNG export từ phiên Blender đang mở qua MCP, xem README):
    "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --factory-startup \
        --python blender/prepare_hands.py -- <thư-mục-generic-hand>
  hoặc đặt biến môi trường PIEM_HANDS_SRC=<thư-mục-generic-hand>.

Script làm gì:
1. Import left.glb / right.glb, bỏ các object phụ (Icosphere làm hình bone, empty xr_standard_*),
   bỏ material và UV (shader do three.js lo).
2. Khớp xương trong gói gốc nằm phẳng (mọi joint là con trực tiếp của Armature, vì WebXR đặt
   từng joint theo toạ độ thế giới). Dựng lại cây xương: wrist → *-metacarpal → phalanx-proximal
   → (phalanx-intermediate) → phalanx-distal → tip. Tên joint WebXR giữ nguyên.
   Mỗi bone: head = vị trí joint gốc, tail = joint con, trục Z của bone = pháp tuyến lòng bàn tay.
3. Đầu ngón: joint "*-tip" được dời tới TÂM của mặt cầu khớp với 8 mm cuối đầu ngón
   (least squares), bán kính lưu vào extras `tipRadius` của node tay. Khi bấm phím, three.js
   đặt tâm này cao hơn điểm bấm đúng bằng bán kính → đầu ngón chạm mặt phím mà không xuyên.
4. Xoay + dời + co giãn (áp thẳng vào dữ liệu xương và đỉnh, transform object = đơn vị):
   - gốc toạ độ của tay = khớp cổ tay (wrist);
   - lòng bàn tay úp xuống, ngón chỉ về −Z của glTF/three.js (về phía mép sau phím),
     ngón cái hướng vào giữa (tay phải: −X, tay trái: +X);
   - co giãn sao cho cổ tay → đầu ngón giữa (điểm xa nhất của lưới) = HAND_LENGTH.
5. Export GLB: node "HandL" / "HandR" (armature, extras {hand, tipRadius, length}), con là cây
   xương và SkinnedMesh "HandL_mesh" / "HandR_mesh". Không material, không animation.

Lưu ý: GLTFLoader của three.js đổi tên node trùng (tay thứ 2 có "wrist_1"…): tìm xương theo
userData.name hoặc bỏ hậu tố _<số>.
"""

import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "models", "hands.glb")

# Cổ tay (joint wrist) → đầu ngón giữa, mét. Tay người lớn ~18–19 cm.
HAND_LENGTH = 0.185
# Đoạn đầu ngón (m, tính từ điểm xa nhất) dùng để khớp mặt cầu.
TIP_FIT_DEPTH = 0.008

FINGERS = {
    "thumb": ["thumb-metacarpal", "thumb-phalanx-proximal", "thumb-phalanx-distal", "thumb-tip"],
}
for _f in ("index", "middle", "ring", "pinky"):
    FINGERS[_f] = [
        f"{_f}-finger-metacarpal",
        f"{_f}-finger-phalanx-proximal",
        f"{_f}-finger-phalanx-intermediate",
        f"{_f}-finger-phalanx-distal",
        f"{_f}-finger-tip",
    ]
JOINTS = ["wrist"] + [j for chain in FINGERS.values() for j in chain]


def source_dir():
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1 :]
        if args:
            return args[0]
    env = os.environ.get("PIEM_HANDS_SRC")
    if env:
        return env
    raise SystemExit(
        "Thiếu thư mục generic-hand: blender ... --python blender/prepare_hands.py -- <dir> "
        "(npm pack @webxr-input-profiles/assets@1.0.20 --ignore-scripts, giải nén, "
        "dir = package/dist/profiles/generic-hand)"
    )


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_hand(path, side):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in new if o.type == "ARMATURE")
    mesh = next(o for o in new if o.type == "MESH" and o.parent == arm)
    for pb in arm.pose.bones:
        pb.custom_shape = None
    for o in new:
        if o not in (arm, mesh):
            bpy.data.objects.remove(o, do_unlink=True)
    arm.name = arm.data.name = f"Hand{side}"
    mesh.name = mesh.data.name = f"Hand{side}_mesh"
    # Bỏ material + UV: shader làm trong three.js.
    mesh.data.materials.clear()
    while mesh.data.uv_layers:
        mesh.data.uv_layers.remove(mesh.data.uv_layers[0])
    names = {b.name for b in arm.data.bones}
    missing = [j for j in JOINTS if j not in names]
    if missing:
        raise SystemExit(f"{path}: thiếu joint {missing}")
    return arm, mesh


def joint_heads(arm):
    return {b.name: arm.matrix_world @ b.head_local for b in arm.data.bones}


def hand_frame(heads, side):
    """Trục tay trong toạ độ Blender: f = hướng ngón, s = phía ngón cái, n = pháp tuyến lòng bàn tay."""
    w = heads["wrist"]
    f = (heads["middle-finger-phalanx-proximal"] - w).normalized()
    s = heads["index-finger-phalanx-proximal"] - heads["pinky-finger-phalanx-proximal"]
    s = (s - f * s.dot(f)).normalized()
    n = f.cross(s) if side == "L" else s.cross(f)
    return f, s, n


def vertex_world(mesh):
    mw = mesh.matrix_world
    return [mw @ v.co for v in mesh.data.vertices]


def finger_vertices(mesh, verts, bones, min_weight=0.5):
    idx = {mesh.vertex_groups[b].index for b in bones if b in mesh.vertex_groups}
    out = []
    for v in mesh.data.vertices:
        w = sum(g.weight for g in v.groups if g.group in idx)
        if w >= min_weight:
            out.append(verts[v.index])
    return out


def fit_sphere(points):
    """Mặt cầu bình phương tối thiểu (đại số): |p|² = 2c·p + (r² − |c|²)."""
    import numpy as np

    p = np.array([tuple(v) for v in points])
    a = np.hstack([2 * p, np.ones((len(p), 1))])
    b = (p * p).sum(axis=1)
    sol, *_ = np.linalg.lstsq(a, b, rcond=None)
    c = Vector(sol[:3])
    r = math.sqrt(max(1e-12, sol[3] + c.length_squared))
    return c, r


def tip_spheres(arm, mesh):
    """finger → (tâm mặt cầu đầu ngón, bán kính, điểm xa nhất theo hướng đốt cuối)."""
    heads = joint_heads(arm)
    verts = vertex_world(mesh)
    out = {}
    for finger, chain in FINGERS.items():
        distal, tip = chain[-2], chain[-1]
        d0 = heads[distal]
        axis = (heads[tip] - d0).normalized()
        pts = finger_vertices(mesh, verts, [distal, tip])
        smax = max((p - d0).dot(axis) for p in pts)
        cap = [p for p in pts if (p - d0).dot(axis) >= smax - TIP_FIT_DEPTH]
        c, r = fit_sphere(cap)
        out[finger] = (c, r, d0 + axis * smax)
    return out


def orient(arm, mesh, side):
    heads = joint_heads(arm)
    f, s, n = hand_frame(heads, side)
    spheres = tip_spheres(arm, mesh)
    # Chiều dài tay: cổ tay → điểm xa nhất của đầu ngón giữa.
    length = (spheres["middle"][2] - heads["wrist"]).length
    k = HAND_LENGTH / length
    # Đích (Blender Z-up; exporter đổi sang glTF Y-up: (x, y, z) → (x, z, −y)):
    # ngón → +Y Blender (= −Z glTF), lòng bàn tay → −Z Blender (= −Y glTF), ngón cái vào giữa.
    ft = Vector((0, 1, 0))
    nt = Vector((0, 0, -1))
    st = Vector((-1, 0, 0)) if side == "R" else Vector((1, 0, 0))
    src = Matrix((f, s, n)).transposed()  # cột = f, s, n
    dst = Matrix((ft, st, nt)).transposed()
    rot = dst @ src.transposed()
    m = Matrix.Scale(k, 4) @ rot.to_4x4() @ Matrix.Translation(-heads["wrist"])
    print(f"Hand{side}: dài gốc {length * 100:.1f} cm → hệ số {k:.4f}")
    return m, k, spheres


def rebuild_skeleton(arm, mesh, m, k, spheres):
    """Áp m vào xương + đỉnh, dựng lại cây xương, dời joint tip tới tâm mặt cầu đầu ngón."""
    heads = {name: m @ p for name, p in joint_heads(arm).items()}
    mesh.data.transform(mesh.matrix_world)  # lưới về toạ độ thế giới trước (thường là đơn vị)
    mesh.data.transform(m)
    mesh.matrix_world = Matrix.Identity(4)
    arm.matrix_world = Matrix.Identity(4)
    tips = {}
    radius = {}
    for finger, (c, r, _far) in spheres.items():
        tips[FINGERS[finger][-1]] = m @ c
        radius[finger] = round(r * k, 5)
    heads.update(tips)

    palm_n = Vector((0, 0, -1))
    bpy.context.view_layer.objects.active = arm
    for o in bpy.context.view_layer.objects:
        o.select_set(o == arm)
    bpy.ops.object.mode_set(mode="EDIT")
    ebs = arm.data.edit_bones
    for eb in list(ebs):
        if eb.name not in JOINTS:
            ebs.remove(eb)
    for eb in ebs:
        eb.parent = None
        eb.use_connect = False

    def place(name, tail, parent):
        eb = ebs[name]
        eb.head = heads[name]
        eb.tail = tail
        eb.align_roll(palm_n)
        eb.parent = ebs[parent] if parent else None
        eb.use_connect = False

    wrist = heads["wrist"]
    knuckles = sum((heads[FINGERS[f][1]] for f in ("index", "middle", "ring", "pinky")), Vector()) / 4
    place("wrist", wrist + (knuckles - wrist).normalized() * 0.03, None)
    for chain in FINGERS.values():
        for i, name in enumerate(chain):
            parent = "wrist" if i == 0 else chain[i - 1]
            if i + 1 < len(chain):
                tail = heads[chain[i + 1]]
            else:  # tip: kéo dài theo hướng đốt cuối
                tail = heads[name] + (heads[name] - heads[chain[i - 1]]).normalized() * 0.008
            place(name, tail, parent)
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    return radius


def measure(arm, mesh, side):
    xs = [v.co for v in mesh.data.vertices]
    lo = Vector((min(p.x for p in xs), min(p.y for p in xs), min(p.z for p in xs)))
    hi = Vector((max(p.x for p in xs), max(p.y for p in xs), max(p.z for p in xs)))
    size = hi - lo
    print(
        f"Hand{side}: rộng {size.x * 100:.1f} cm, dài {size.y * 100:.1f} cm, dày {size.z * 100:.1f} cm; "
        f"ngón giữa tới y = {hi.y * 100:.1f} cm (Blender Y = −Z three.js)"
    )


def build(src):
    fresh()
    hands = []
    for side, fname in (("L", "left.glb"), ("R", "right.glb")):
        arm, mesh = import_hand(os.path.join(src, fname), side)
        m, k, spheres = orient(arm, mesh, side)
        radius = rebuild_skeleton(arm, mesh, m, k, spheres)
        arm["hand"] = side
        arm["tipRadius"] = radius
        arm["length"] = HAND_LENGTH
        # Hai tay cùng nằm ở gốc toạ độ; three.js tự đặt vị trí.
        measure(arm, mesh, side)
        print(f"Hand{side}: bán kính đầu ngón (mm) " + ", ".join(f"{f}={r * 1000:.1f}" for f, r in radius.items()))
        hands.append((arm, mesh))
    return hands


def export(hands):
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    keep = {o for pair in hands for o in pair}
    for o in list(bpy.data.objects):
        if o not in keep:
            bpy.data.objects.remove(o, do_unlink=True)
    for o in bpy.context.view_layer.objects:
        o.select_set(o in keep)
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_extras=True,
        export_yup=True,
        export_normals=True,
        export_tangents=False,
        export_materials="NONE",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=True,
        export_morph=False,
    )


def main():
    # build() gọi read_factory_settings (xoá sạch phiên) → chỉ chạy trong tiến trình headless riêng.
    # Xem trước: import assets/models/hands.glb vào một scene riêng trong Blender đang mở.
    if not bpy.app.background:
        raise SystemExit("prepare_hands.py chỉ chạy headless (--background --factory-startup)")
    hands = build(source_dir())
    export(hands)
    print(f"exported {OUT} ({os.path.getsize(OUT) / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
