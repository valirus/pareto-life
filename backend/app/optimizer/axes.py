from app.optimizer.types import ActivitySpec

DEFAULT_AXES: tuple[tuple[str, ...], ...] = (
    ("Propósito", "Formación", "Investigación", "Estudio", "Estudio / Trabajo", "Trabajo"),
    ("Salud", "Bienestar", "Ejercicio"),
    ("Hobbies", "Descanso", "Social", "Ocio", "Código", "Ocio / Personal", "Personal"),
)

AXIS_LABELS = (
    "Propósito/Formación",
    "Salud/Recuperación",
    "Hobbies/Ocio/Social",
)


def axis_for_pillar(pillar_name: str, axes=DEFAULT_AXES) -> int:
    name = pillar_name.strip().lower()
    for idx, names in enumerate(axes):
        if name in {n.lower() for n in names}:
            return idx
    return 2


def partition_axes(specs: list[ActivitySpec], axes=DEFAULT_AXES) -> list[list[int]]:
    groups: list[list[int]] = [[] for _ in axes]
    for idx, spec in enumerate(specs):
        groups[axis_for_pillar(spec.pillar, axes)].append(idx)
    return groups
