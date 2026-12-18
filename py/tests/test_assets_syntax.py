"""Valida sintaxis de los archivos Python generados en assets."""

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
KIT_DIR = REPO_ROOT / "src" / "assets" / "kit"
TEMPLATES_DIR = REPO_ROOT / "src" / "assets" / "templates"


def _iter_python_files(*roots: Path):
    for root in roots:
        for path in root.rglob("*.py"):
            parts = path.parts
            if "__pycache__" in parts:
                continue
            yield path


def test_assets_python_syntax_compiles():
    errors = []
    for path in _iter_python_files(KIT_DIR, TEMPLATES_DIR):
        try:
            compile(path.read_text(encoding="utf-8"), str(path), "exec")
        except SyntaxError as exc:
            errors.append(f"{path}:{exc.lineno}: {exc.msg}")
    assert not errors, "Errores de sintaxis en assets Python:\n" + "\n".join(errors)
