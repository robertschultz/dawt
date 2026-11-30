"""Export the tracked public stage meshes for the local WebGL booth."""
import json
from pathlib import Path

import bpy


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'assets'
WEB = ROOT / 'web' / 'webgl'
OUTPUT = WEB / 'models'


def apply_material(material, palette):
    values = palette.get(material.name)
    if not values or 'base_color' not in values:
        return
    material.use_nodes = True
    bsdf = next((node for node in material.node_tree.nodes if node.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is None:
        return
    bsdf.inputs['Base Color'].default_value = (*values['base_color'][:3], 1)
    for socket, key in (('Metallic', 'metallic'), ('Roughness', 'roughness'),
                        ('Emission Strength', 'emission_strength')):
        if key in values:
            bsdf.inputs[socket].default_value = values[key]
    if values.get('emission_color'):
        bsdf.inputs['Emission Color'].default_value = (*values['emission_color'][:3], 1)


def export(name, source, palette):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(source))
    for material in bpy.data.materials:
        apply_material(material, palette)
    for obj in list(bpy.context.scene.objects):
        if obj.type not in ('MESH', 'EMPTY', 'ARMATURE'):
            bpy.data.objects.remove(obj, do_unlink=True)
    if not any(obj.type == 'MESH' for obj in bpy.context.scene.objects):
        raise RuntimeError(f'{source.name} has no renderable geometry.')
    target = OUTPUT / f'{name}.glb'
    temporary = OUTPUT / f'{name}.tmp.glb'
    try:
        status = bpy.ops.export_scene.gltf(filepath=str(temporary), export_format='GLB',
                                           export_animations=False, export_yup=True, export_materials='EXPORT')
        if status != {'FINISHED'}:
            raise RuntimeError(f'{name} could not be exported.')
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    models = json.loads((WEB / 'public-models.json').read_text())
    sources = {name: (ROOT / path).resolve() for name, path in models.items()}
    if any(not path.is_relative_to(ASSETS) or path.suffix != '.fbx' or not path.is_file()
           for path in sources.values()):
        raise ValueError('Every public model needs an FBX source under assets/.')
    palette = {}
    for document in sorted((ASSETS / 'warehouse').glob('*materials.json')):
        palette.update(json.loads(document.read_text()))
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, source in sources.items():
        export(name, source, palette)
    print(f'Exported {len(sources)} public stage models.')


if __name__ == '__main__':
    main()
