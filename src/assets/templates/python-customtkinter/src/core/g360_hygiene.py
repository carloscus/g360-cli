r"""Helpers de higiene de datos por stack para plantillas G360 (contrato docs/data-hygiene.md §1-4).

Roles y raices (Windows):
  config = %APPDATA%\G360\<app>                     (roaming, APPDATA)
  state  = %LOCALAPPDATA%\G360\<app>\state          (local, LOCALAPPDATA)
  cache  = %LOCALAPPDATA%\G360\<app>\cache
  logs   = %LOCALAPPDATA%\G360\<app>\logs
  tmp    = %LOCALAPPDATA%\G360\<app>\tmp
  data   = %LOCALAPPDATA%\G360\<app>\data

TTL (segundos, now - mtime > ttl estricto; mtime futuro no borra):
  cache = 30 dias, logs = 7 dias, tmp huérfanos = 24 h.
Topes (bytes):
  cache = 200 MB, logs = 20 MB, tmp = sin tope.

Sweep: solo archivos regulares, recursivo dentro del dir del rol,
no desciende symlinks/junctions (no los toca), no borra/renombra
directorios, NUNCA toca config/state/data, idempotente,
dir de rol ausente => no-op (no crear).
r"""

from __future__ import annotations

import os
import stat
import time
from pathlib import Path
from typing import Mapping, Optional

APP_ROLES = ('config', 'state', 'cache', 'logs', 'tmp', 'data')

# Solo estos roles se barre.
_SWEEP_ROLES = ('cache', 'logs', 'tmp')

# TTL en segundos (estricto: vencido solo si now - mtime > ttl).
_TTL_SECONDS = {
    'cache': 30 * 24 * 60 * 60,   # 30 dias
    'logs': 7 * 24 * 60 * 60,     # 7 dias
    'tmp': 24 * 60 * 60,          # 24 h
}

# Topes en bytes. None = sin tope.
_DEFAULT_LIMITS = {
    'cache': 200 * 1024 * 1024,   # 200 MB
    'logs': 20 * 1024 * 1024,     # 20 MB
    'tmp': None,
}

_MOUNT_POINT_TAG = getattr(stat, 'IO_REPARSE_TAG_MOUNT_POINT', 0xA0000003)
_SYMLINK_TAG = getattr(stat, 'IO_REPARSE_TAG_SYMLINK', 0xA000000C)


def _es_link_reparse(path: str, st=None) -> bool:
    """True si path es symlink o junction (reparse point).

    En Windows `DirEntry.is_symlink()` devuelve False para junctions; se usa
    `os.lstat` + `st_reparse_tag` para detectarlos determinista. Ante error,
    devuelve True (conservador: no seguir ni borrar).
    """
    if st is None:
        try:
            st = os.lstat(path)
        except OSError:
            return True
    try:
        if stat.S_ISLNK(st.st_mode):
            return True
    except OSError:
        return True
    tag = getattr(st, 'st_reparse_tag', 0) or 0
    return tag in (_MOUNT_POINT_TAG, _SYMLINK_TAG)

_SLUG_RE = None  # se compila perezoso abajo


def _slug_regex():
    import re
    global _SLUG_RE
    if _SLUG_RE is None:
        _SLUG_RE = re.compile(r'^[a-z0-9][a-z0-9._-]*$')
    return _SLUG_RE


def _es_slug_valido(app: str) -> bool:
    """Devuelve True si app cumple ^[a-z0-9][a-z0-9._-]*$."""
    if not isinstance(app, str) or not app:
        return False
    return _slug_regex().match(app) is not None


def _raiz_config(environ: Mapping[str, str]) -> Optional[Path]:
    """Raiz de config (roaming): platformdirs solo si environ es el real del
    proceso; si se inyecta un environ custom (dict de prueba/sandbox), se
    resuelve directo por APPDATA/XDG/Path.home() para ser determinista."""
    try:
        if environ is os.environ:
            from platformdirs import user_config_dir  # type: ignore
            base = Path(user_config_dir('G360', roaming=True))
            if base:
                return base
    except Exception:
        pass
    appdata = environ.get('APPDATA')
    if appdata:
        return Path(appdata) / 'G360'
    return Path.home() / '.config' / 'G360'


def _raiz_local(environ: Mapping[str, str]) -> Optional[Path]:
    """Raiz local (no roaming): platformdirs solo si environ es el real del
    proceso; si se inyecta un environ custom, se resuelve directo por
    LOCALAPPDATA/XDG/Path.home()."""
    try:
        if environ is os.environ:
            from platformdirs import user_data_dir  # type: ignore
            base = Path(user_data_dir('G360', roaming=False))
            if base:
                return base
    except Exception:
        pass
    local = environ.get('LOCALAPPDATA')
    if local:
        return Path(local) / 'G360'
    return Path.home() / '.local' / 'share' / 'G360'


def get_dirs(app: str, environ: Optional[Mapping[str, str]] = None) -> dict:
    """Devuelve dict rol -> Path (no crea nada). Valida slug (ValueError)."""
    if not _es_slug_valido(app):
        raise ValueError(f'app invalida (slug requerido ^[a-z0-9][a-z0-9._-]*$): {app!r}')
    env = environ if environ is not None else os.environ
    config_root = _raiz_config(env)
    local_root = _raiz_local(env)
    app_local = local_root / app
    return {
        'config': config_root / app,
        'state': app_local / 'state',
        'cache': app_local / 'cache',
        'logs': app_local / 'logs',
        'tmp': app_local / 'tmp',
        'data': app_local / 'data',
    }


def ensure_dirs(app: str, environ: Optional[Mapping[str, str]] = None) -> dict:
    """Crea <app> config + state/cache/logs/tmp/data. Devuelve get_dirs(app). Valida slug."""
    dirs = get_dirs(app, environ)
    # config (raiz de app) + roles locales
    try:
        dirs['config'].mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    for rol in ('state', 'cache', 'logs', 'tmp', 'data'):
        try:
            dirs[rol].mkdir(parents=True, exist_ok=True)
        except OSError:
            pass
    return dirs


def _iter_regular_files(role_dir: Path):
    """Yields (path, stat_result) de archivos regulares bajo role_dir.

    No desciende symlinks/junctions y no los devuelve. Best-effort: errores
    de lectura se omiten (no abortan el sweep).
    """
    if not role_dir.exists():
        return
    try:
        entries = list(os.scandir(role_dir))
    except OSError:
        return
    for entry in entries:
        try:
            st = entry.stat(follow_symlinks=False)
            if _es_link_reparse(entry.path, st):
                # No se sigue ni se borra un symlink/junction (incluido
                # junction de Windows, que DirEntry.is_symlink() no detecta).
                continue
            if stat.S_ISDIR(st.st_mode):
                yield from _iter_regular_files(Path(entry.path))
            elif stat.S_ISREG(st.st_mode):
                yield Path(entry.path), st
        except OSError:
            continue


def _limite_para(rol: str, limits: Optional[Mapping[str, int]]) -> Optional[int]:
    if limits and rol in limits and limits[rol] is not None:
        return limits[rol]
    return _DEFAULT_LIMITS.get(rol)


def sweep(
    app: str,
    environ: Optional[Mapping[str, str]] = None,
    now: Optional[float] = None,
    limits: Optional[Mapping[str, Optional[int]]] = None,
) -> dict:
    """Barre cache/logs/tmp segun TTL y topes. Devuelve resumen por rol:
    {'cache': {'borrados': n, 'bytes': n}, ...}.

    Best-effort: un error por archivo no aborta. No crea directorios. No
    sigue symlinks/junctions. Solo archivos regulares. Idempotente.
    Dir de rol ausente => no-op.
    """
    if not _es_slug_valido(app):
        raise ValueError(f'app invalida (slug requerido): {app!r}')
    env = environ if environ is not None else os.environ
    if now is None:
        now = time.time()
    dirs = get_dirs(app, env)
    resumen: dict = {}
    for rol in _SWEEP_ROLES:
        role_dir = dirs[rol]
        resumen[rol] = {'borrados': 0, 'bytes': 0}
        if not role_dir.exists():
            continue
        ttl = _TTL_SECONDS[rol]
        limite = _limite_para(rol, limits)
        # Recolectar archivos regulares con (path, mtime, size).
        archivos = []
        try:
            for fpath, st in _iter_regular_files(role_dir):
                try:
                    mtime = st.st_mtime
                    size = st.st_size
                except OSError:
                    continue
                archivos.append((fpath, mtime, size))
        except OSError:
            continue
        # Edad: now - mtime. mtime futuro => edad negativa => no vence.
        por_ttl = []
        restantes = []
        total_restantes = 0
        for fpath, mtime, size in archivos:
            edad = now - mtime
            if edad > ttl and mtime <= now:
                por_ttl.append((fpath, size))
            else:
                restantes.append((fpath, mtime, size))
                total_restantes += size
        # Borrar vencidos por TTL.
        borrados = 0
        bytes_borrados = 0
        for fpath, size in por_ttl:
            try:
                fpath.unlink()
                bytes_borrados += size
                borrados += 1
            except OSError:
                continue
        # Si aun excede el tope, borrar regulares mas antiguos (oldest-first).
        if limite is not None and total_restantes > limite:
            restantes.sort(key=lambda t: t[1])  # por mtime asc
            for fpath, mtime, size in restantes:
                if total_restantes <= limite:
                    break
                try:
                    fpath.unlink()
                    total_restantes -= size
                    bytes_borrados += size
                    borrados += 1
                except OSError:
                    continue
        resumen[rol] = {'borrados': borrados, 'bytes': bytes_borrados}
    return resumen


def _slugify(nombre: str) -> str:
    """Slug simple: solo ASCII; lowercase, ranuras no alfanumericas -> '-',
    limpia bordes. Nunca devuelve slug no-ASCII (el validador lo rechazaría)."""
    out = []
    for ch in str(nombre).lower():
        if (ch.isascii() and ch.isalnum()) or ch in '._-':
            out.append(ch)
        else:
            out.append('-')
    slug = ''.join(out).strip('._-')
    if not slug:
        return 'app'
    return slug


def _buscar_skill_json() -> Optional[Path]:
    """Busca skill.json hacia arriba desde el helper y desde cwd."""
    candidatos = []
    here = Path(__file__).resolve()
    for p in list(here.parents) + [Path.cwd().resolve()]:
        cand = p / 'skill.json'
        if cand.is_file():
            candidatos.append(cand)
    # el mas cercano (primero encontrado hacia arriba)
    return candidatos[0] if candidatos else None


def _app_id_desde_skill() -> Optional[str]:
    """Lee name de skill.json y lo slugifica. None si no hay skill."""
    try:
        skill_path = _buscar_skill_json()
        if skill_path is None:
            return None
        import json
        with open(skill_path, encoding='utf-8') as f:
            datos = json.load(f)
        nombre = datos.get('name')
        if isinstance(nombre, str) and nombre.strip():
            return _slugify(nombre)
    except Exception:
        return None
    return None


def _app_id_desde_proyecto() -> str:
    """Nombre del directorio del proyecto (cwd) slugificado."""
    return _slugify(Path.cwd().resolve().name) or 'app'


def sweep_at_startup(
    environ: Optional[Mapping[str, str]] = None,
    now: Optional[float] = None,
    limits: Optional[Mapping[str, Optional[int]]] = None,
) -> None:
    """Llama sweep al inicio de la app (best-effort, silencioso).

    Deriva el app id de skill.json (name) o del nombre del proyecto (slug).
    Cualquier excepcion se traga: nunca interrumpe el arranque.
    """
    try:
        app = _app_id_desde_skill() or _app_id_desde_proyecto()
        sweep(app, environ=environ, now=now, limits=limits)
    except Exception:
        pass

