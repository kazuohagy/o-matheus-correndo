"""
Converte as animações do Mixamo (FBX) do MatLouz num único .glb leve para o navegador.

Uso (Blender 4.4+):
  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
      -P scripts/fbx-to-glb.py -- <pasta_com_fbx> <saida.glb> [proporcao_decimate] [textura_px] [qualidade_jpeg]

Espera na pasta: Run.fbx, Slow Run*.fbx, Start Walking.fbx, Standing Jump*.fbx (e, se houver, Capoeira.fbx, Sitting Clap.fbx e Jump From Wall.fbx)
O primeiro (Run.fbx) fornece malha + esqueleto; dos outros só as animações são usadas.
"""
import bpy, sys, os, glob

argv = sys.argv[sys.argv.index('--') + 1:]
src_dir, out_path = argv[0], argv[1]
ratio = float(argv[2]) if len(argv) > 2 else 0.15
tex_size = int(argv[3]) if len(argv) > 3 else 2048
jpeg_q = int(argv[4]) if len(argv) > 4 else 92

def find(pattern):
    hits = sorted(glob.glob(os.path.join(src_dir, pattern)), key=os.path.getmtime)
    if not hits:
        raise SystemExit(f'arquivo não encontrado: {pattern}')
    return hits[-1]  # o mais recente

CLIPS = [
    ('Run', find('Run.fbx')),
    ('SlowRun', find('Slow Run*.fbx')),
    ('StartWalking', find('Start Walking*.fbx')),
    ('Jump', find('Standing Jump*.fbx')),
]
# opcionais do duende: comemorações e pulo do muro na lembrança
for name, pattern in (('Capoeira', 'Capoeira*.fbx'), ('Clap', 'Sitting Clap*.fbx'), ('JumpWall', 'Jump From Wall*.fbx')):
    if glob.glob(os.path.join(src_dir, pattern)):
        CLIPS.append((name, find(pattern)))

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 30

def import_fbx(path):
    before_obj = set(bpy.data.objects)
    before_act = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path, automatic_bone_orientation=False)
    return [o for o in bpy.data.objects if o not in before_obj], [a for a in bpy.data.actions if a not in before_act]

main_arm = None
main_mesh = None
actions = {}
for i, (name, path) in enumerate(CLIPS):
    print(f'[fbx] importando {name}: {path}')
    objs, acts = import_fbx(path)
    if not acts:
        raise SystemExit(f'sem animação em {path}')
    act = acts[0]
    act.name = name
    act.use_fake_user = True
    actions[name] = act
    if i == 0:
        main_arm = next(o for o in objs if o.type == 'ARMATURE')
        main_mesh = next(o for o in objs if o.type == 'MESH')
    else:
        for o in objs:
            data = o.data
            bpy.data.objects.remove(o, do_unlink=True)
            if data is not None and data.users == 0:
                if isinstance(data, bpy.types.Mesh):
                    bpy.data.meshes.remove(data)
                elif isinstance(data, bpy.types.Armature):
                    bpy.data.armatures.remove(data)

main_arm.name = 'MatLouz'

# --- reduz a malha (mantendo pesos dos ossos)
print(f'[fbx] faces antes: {len(main_mesh.data.polygons)}')
bpy.context.view_layer.objects.active = main_mesh
for o in bpy.context.view_layer.objects:
    o.select_set(o == main_mesh)
if ratio < 1:
    dec = main_mesh.modifiers.new('Decimate', 'DECIMATE')
    dec.ratio = ratio
    dec.use_symmetry = False
    dec.use_collapse_triangulate = True
    bpy.ops.object.modifier_move_to_index(modifier='Decimate', index=0)
    bpy.ops.object.modifier_apply(modifier='Decimate')
print(f'[fbx] faces depois: {len(main_mesh.data.polygons)}')

# --- texturas (4096 original -> tex_size)
for im in bpy.data.images:
    if im.size[0] > tex_size:
        im.scale(tex_size, tex_size)

# --- cada animação vira uma trilha NLA (o exportador gera um clipe por trilha)
ad = main_arm.animation_data or main_arm.animation_data_create()
ad.action = None
for name, act in actions.items():
    track = ad.nla_tracks.new()
    track.name = name
    start = int(act.frame_range[0])
    strip = track.strips.new(name, start, act)
    if hasattr(strip, 'action_slot') and hasattr(act, 'slots') and len(act.slots):
        try:
            strip.action_slot = act.slots[0]
        except Exception as e:  # noqa
            print('[fbx] slot:', e)
    track.mute = False

os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=out_path,
    export_format='GLB',
    export_animations=True,
    export_animation_mode='NLA_TRACKS',
    export_skins=True,
    export_apply=False,
    export_image_format='JPEG',
    export_jpeg_quality=jpeg_q,
    export_yup=True,
)
print('[fbx] exportado', out_path, os.path.getsize(out_path) // 1024, 'KB')
