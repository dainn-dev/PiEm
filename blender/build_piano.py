"""
Dựng bàn phím piano 88 phím + phần thân đàn mà camera nhìn thấy, rồi export GLB.

Script này là nguồn gốc duy nhất của mô hình: muốn sửa thì sửa ở đây rồi chạy lại.

Export GLB (headless, tiến trình riêng):
    blender --background --factory-startup --python blender/build_piano.py
Xem trước trong Blender đang mở (qua MCP) — chỉ dựng scene "PiEm", không export:
    import runpy; runpy.run_path(r"<repo>/blender/build_piano.py", run_name="__main__")

Không export từ phiên Blender đang mở: gọi exporter glTF với context override trên
scene mới tạo trong callback timer của MCP làm Blender 5.3 crash
(BKE_base_eval_flags, null pointer khi tính depsgraph).

Quy ước (mét, Blender Z-up; exporter glTF tự đổi sang Y-up):
- X: dọc bàn phím, A0 bên trái → C8 bên phải, tâm bàn phím ở x = 0
- Y: chiều sâu, mép trước phím ở y = 0, phía sau là +Y
- Z: mặt đỡ phím ở z = 0
- Mỗi phím là object `key_<midi>` (21..108), extras {midi, black, note}.
  Origin ở mép sau, đáy phím → trong Three.js xoay rotation.x dương để phím lún.
"""

import math
import os

import bmesh
import bpy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "models", "piano.glb")
SCENE = "PiEm"

# ---------------------------------------------------------------- kích thước (m)
W = 0.0235            # bước phím trắng (52 phím → 1.222 m)
GAP = 0.0010          # khe giữa 2 phím trắng
WL = 0.150            # dài phím trắng (phần nhìn thấy)
WH = 0.022            # dày phím trắng, mặt trên ở z = WH
BW = 0.0137           # rộng đáy phím đen
BW_TOP = 0.0105       # rộng mặt trên phím đen
BL = 0.095            # dài phím đen
BH = 0.0125           # phím đen cao hơn mặt phím trắng
B_BOTTOM = WH - 0.008 # đáy phím đen (nằm trong rãnh khuyết của phím trắng)
B_SLOPE = 0.010       # mặt trên phím đen lùi vào so với đáy ở mép trước
NOTCH_CLEAR = 0.0008  # khe giữa phím đen và rãnh khuyết
NOTCH_FRONT = 0.0015  # rãnh khuyết bắt đầu trước mép trước phím đen
KEY_BEVEL = 0.0008

FIRST, LAST = 21, 108
N_WHITE = 52
X0 = -N_WHITE * W / 2  # mép trái phím A0

BLACK_PCS = {1, 3, 6, 8, 10}
# Vị trí tâm phím đen tính theo W từ mép trái phím C của octave.
# Nhóm C–E chia 3W thành 5 phần bằng nhau, nhóm F–B chia 4W thành 7 phần.
BLACK_OFFSET = {
    1: 1.5 * 3 / 5,
    3: 3.5 * 3 / 5,
    6: 3 + 1.5 * 4 / 7,
    8: 3 + 3.5 * 4 / 7,
    10: 3 + 5.5 * 4 / 7,
}
WHITE_OFFSET = {0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6}
NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

# Thân đàn
CHEEK_W = 0.045
KB_HALF = N_WHITE * W / 2
CAB_HALF = KB_HALF + 0.0015 + CHEEK_W
FRONT_Y = -0.016       # mặt trước nẹp phím
BED_BOTTOM = -0.040


def is_black(n):
    return n % 12 in BLACK_PCS


def note_name(n):
    return f"{NAMES[n % 12]}{n // 12 - 1}"


def octave_c_x(n):
    """x mép trái phím C của octave chứa n (C0 nằm ngoài đàn, ở bên trái A0)."""
    c = n - n % 12
    white_index_of_c = 2 + 7 * ((c - 24) // 12)  # A0 = 0, B0 = 1, C1 = 2
    return X0 + white_index_of_c * W


def black_center_x(n):
    return octave_c_x(n) + BLACK_OFFSET[n % 12] * W


def white_left_x(n):
    return octave_c_x(n) + WHITE_OFFSET[n % 12] * W


# ---------------------------------------------------------------- vật liệu
def _socket(node, identifier):
    return next(s for s in node.inputs if s.identifier == identifier)


def material(name, color, roughness, coat=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    try:
        if not m.use_nodes:
            m.use_nodes = True
    except AttributeError:
        pass
    bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    _socket(bsdf, "Base Color").default_value = (*color, 1.0)
    _socket(bsdf, "Roughness").default_value = roughness
    _socket(bsdf, "Metallic").default_value = 0.0
    try:
        _socket(bsdf, "Coat Weight").default_value = coat
        _socket(bsdf, "Coat Roughness").default_value = 0.05
    except StopIteration:
        pass
    m.diffuse_color = (*color, 1.0)
    return m


# ---------------------------------------------------------------- hình học
def loft(name, bottom, z0, top, z1, origin):
    """Khối từ đa giác đáy (z0) tới đa giác đỉnh (z1), cùng số đỉnh, thứ tự ngược chiều kim đồng hồ."""
    ox, oy, oz = origin
    bm = bmesh.new()
    vb = [bm.verts.new((x - ox, y - oy, z0 - oz)) for x, y in bottom]
    vt = [bm.verts.new((x - ox, y - oy, z1 - oz)) for x, y in top]
    bm.faces.new(list(reversed(vb)))
    bm.faces.new(vt)
    k = len(vb)
    for i in range(k):
        j = (i + 1) % k
        bm.faces.new([vb[i], vb[j], vt[j], vt[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return me


def white_outline(n):
    xl = white_left_x(n) + GAP / 2
    xr = white_left_x(n) + W - GAP / 2
    yn = WL - BL - NOTCH_FRONT
    bl = black_center_x(n - 1) + BW / 2 + NOTCH_CLEAR if n - 1 >= FIRST and is_black(n - 1) else xl
    br = black_center_x(n + 1) - BW / 2 - NOTCH_CLEAR if n + 1 <= LAST and is_black(n + 1) else xr
    pts = [(xl, 0.0), (xr, 0.0)]
    if br < xr:
        pts += [(xr, yn), (br, yn)]
    pts += [(br, WL), (bl, WL)]
    if bl > xl:
        pts += [(bl, yn), (xl, yn)]
    return pts


def black_outlines(n):
    xc = black_center_x(n)
    yf = WL - BL
    bottom = [(xc - BW / 2, yf), (xc + BW / 2, yf), (xc + BW / 2, WL), (xc - BW / 2, WL)]
    top = [
        (xc - BW_TOP / 2, yf + B_SLOPE),
        (xc + BW_TOP / 2, yf + B_SLOPE),
        (xc + BW_TOP / 2, WL),
        (xc - BW_TOP / 2, WL),
    ]
    return xc, bottom, top


def add_bevel(obj, width, segments=2):
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(30)


def link(coll, name, mesh, mat, location=(0, 0, 0), parent=None):
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.data.materials.append(mat)
    coll.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def box(coll, name, x0, x1, y0, y1, z0, z1, mat, bevel, parent):
    rect = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    obj = link(coll, name, loft(name, rect, z0, rect, z1, (0, 0, 0)), mat, parent=parent)
    add_bevel(obj, bevel, 3)
    return obj


# ---------------------------------------------------------------- scene
def _purge_orphans():
    for pool in (bpy.data.meshes, bpy.data.collections, bpy.data.lights, bpy.data.cameras, bpy.data.worlds):
        for block in list(pool):
            if block.users == 0:
                pool.remove(block)


def fresh_scene():
    if bpy.app.background:
        # Tiến trình headless dùng một lần: dọn scene mặc định và dựng thẳng vào đó.
        scene = bpy.context.scene
        for obj in list(scene.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        _purge_orphans()
        return scene

    # Phiên Blender đang mở: dựng trong scene riêng, không đụng scene của người dùng.
    old = bpy.data.scenes.get(SCENE)
    if old is not None:
        other = next(s for s in bpy.data.scenes if s != old) if len(bpy.data.scenes) > 1 else bpy.data.scenes.new("Scene")
        for win in bpy.context.window_manager.windows:
            if win.scene == old:
                win.scene = other
        for obj in list(old.collection.all_objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.scenes.remove(old)
    _purge_orphans()
    scene = bpy.data.scenes.new(SCENE)
    scene.unit_settings.system = "METRIC"
    return scene


def add_preview_rig(scene):
    """Đèn + camera chỉ để xem trong Blender, không export."""
    coll = bpy.data.collections.new("Preview")
    scene.collection.children.link(coll)

    sun = bpy.data.lights.new("Sun", "SUN")
    sun.energy = 3.0
    sun_obj = bpy.data.objects.new("Sun", sun)
    sun_obj.rotation_euler = (math.radians(50), 0, math.radians(20))
    coll.objects.link(sun_obj)

    cam = bpy.data.cameras.new("PlayerCam")
    cam.lens = 35
    cam_obj = bpy.data.objects.new("PlayerCam", cam)
    cam_obj.location = (0.0, -0.55, 0.45)
    cam_obj.rotation_euler = (math.radians(52), 0, 0)
    coll.objects.link(cam_obj)
    scene.camera = cam_obj

    world = bpy.data.worlds.new("PiEmWorld")
    world.color = (0.05, 0.05, 0.06)
    scene.world = world


def build():
    scene = fresh_scene()

    mat_white = material("KeyWhite", (0.80, 0.77, 0.70), 0.35)
    mat_black = material("KeyBlack", (0.015, 0.015, 0.015), 0.30, coat=0.3)
    mat_lacquer = material("Lacquer", (0.008, 0.008, 0.009), 0.15, coat=1.0)
    mat_felt = material("Felt", (0.30, 0.015, 0.025), 1.0)

    coll = bpy.data.collections.new("Piano")
    scene.collection.children.link(coll)

    root = bpy.data.objects.new("Piano", None)
    coll.objects.link(root)
    keys_root = bpy.data.objects.new("Keys", None)
    keys_root.parent = root
    coll.objects.link(keys_root)
    cab_root = bpy.data.objects.new("Cabinet", None)
    cab_root.parent = root
    coll.objects.link(cab_root)

    # Phím
    for n in range(FIRST, LAST + 1):
        name = f"key_{n}"
        if is_black(n):
            xc, bottom, top = black_outlines(n)
            origin = (xc, WL, 0.0)
            mesh = loft(name, bottom, B_BOTTOM, top, WH + BH, origin)
            obj = link(coll, name, mesh, mat_black, origin, keys_root)
        else:
            outline = white_outline(n)
            xc = white_left_x(n) + W / 2
            origin = (xc, WL, 0.0)
            mesh = loft(name, outline, 0.0, outline, WH, origin)
            obj = link(coll, name, mesh, mat_white, origin, keys_root)
        add_bevel(obj, KEY_BEVEL)
        obj["midi"] = n
        obj["black"] = is_black(n)
        obj["note"] = note_name(n)

    # Thân đàn
    box(coll, "KeyBed", -CAB_HALF, CAB_HALF, FRONT_Y, 0.36, BED_BOTTOM, 0.0, mat_lacquer, 0.002, cab_root)
    box(coll, "KeySlip", -KB_HALF, KB_HALF, FRONT_Y, -0.0015, BED_BOTTOM, 0.010, mat_lacquer, 0.002, cab_root)
    for side in (-1, 1):
        x_in, x_out = KB_HALF + 0.0015, CAB_HALF
        x0, x1 = (x_in, x_out) if side > 0 else (-x_out, -x_in)
        box(coll, f"Cheek_{'R' if side > 0 else 'L'}", x0, x1, FRONT_Y, 0.20, BED_BOTTOM, 0.050, mat_lacquer, 0.004, cab_root)
    box(coll, "Felt", -KB_HALF, KB_HALF, WL + 0.0005, WL + 0.006, 0.0, 0.030, mat_felt, 0.0005, cab_root)
    box(coll, "Fallboard", -KB_HALF, KB_HALF, WL + 0.006, WL + 0.036, 0.0, 0.065, mat_lacquer, 0.008, cab_root)
    box(coll, "CabinetTop", -CAB_HALF, CAB_HALF, WL + 0.036, 0.36, 0.0, 0.050, mat_lacquer, 0.003, cab_root)

    # Giá nhạc nghiêng ra sau 15°
    desk = box(coll, "MusicDesk", -0.30, 0.30, 0.0, 0.012, 0.0, 0.30, mat_lacquer, 0.003, cab_root)
    desk.location = (0.0, 0.27, 0.050)
    desk.rotation_euler = (math.radians(-15), 0, 0)
    box(coll, "DeskLedge", -0.30, 0.30, 0.245, 0.275, 0.050, 0.064, mat_lacquer, 0.003, cab_root)

    add_preview_rig(scene)
    return scene, coll


def export(coll):
    """Chỉ gọi trong tiến trình headless, nơi scene đang dựng chính là context.scene."""
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    view_layer = bpy.context.view_layer
    view_layer.update()
    for obj in bpy.context.scene.objects:
        obj.select_set(obj.name in coll.all_objects)
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_extras=True,
        export_yup=True,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
    )


def main():
    scene, coll = build()
    keys = [o for o in coll.objects if o.name.startswith("key_")]
    blacks = sum(1 for o in keys if o["black"])
    print(f"keys={len(keys)} white={len(keys) - blacks} black={blacks}")
    print(f"keyboard width={N_WHITE * W:.4f} m, A0 x={X0:.4f}")
    if bpy.app.background:
        export(coll)
        print(f"exported {OUT} ({os.path.getsize(OUT) / 1024:.1f} KB)")
    else:
        print(f"preview scene '{scene.name}' built; export: blender --background --factory-startup --python {__file__}")


if __name__ == "__main__":
    main()
