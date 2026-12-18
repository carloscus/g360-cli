"""
g360_capture.py — Captura screenshot de una app Flet sin tocar su codigo.

Lanza el entrypoint de la app, espera el primer render, captura la ventana y
guarda un PNG. Pensado para el loop visual del agente:

    proponer UI -> g360 capture -> mirar captura -> iterar

Compatibilidad:
  - flet >= 0.28: la ventana visible (FLUTTER_RUNNER_WIN32_WINDOW) pertenece a
    un proceso hijo lanzado por flet-desktop. Se localiza por arbol de procesos
    y se captura con Win32 + Pillow, sin tocar la app.
  - flet 0.85+: page.enable_screenshots = True + page.take_screenshot() (devuelve
    bytes PNG del contenido, sin chrome de ventana).
  - flet con page.screenshot_async()/screenshot(): se usa esa API (legacy).

Uso:
    python g360_capture.py <entry.py> --out salida.png [--wait 3] [--timeout 45] [--ready-timeout 0]

Requiere: flet (mismo entorno de la app) + Pillow (solo para la vía Win32).
Autor: @carloscus — G360 ecosystem

Protocolo de estados (ADV-010): la app imprime `G360_UI_READY` por stdout cuando
el estado (G360_UI_STATE/THEME/VIEWPORT) esta listo. Con --ready-timeout > 0 se
espera esa linea antes de capturar; sin ella se conserva el comportamiento viejo
(espera --wait). La deteccion se hace envolviendo sys.stdout en un tee lector
instalado ANTES de ft.app(), y el marcador se espera dentro de _grab (mientras la
app ya esta corriendo), para que no falle siempre por "listo antes de arrancar".
"""

from __future__ import annotations

import argparse
import asyncio
import importlib.util
import inspect
import io
import os
import sys
import threading
import time
from pathlib import Path

TH32CS_SNAPPROCESS = 2
CONSOLE_CLASS = "ConsoleWindowClass"

# ---------------------------------------------------------------- marcador listo (ADV-010)

_ready_found = False
_ready_tee = None


class _StdoutTee(io.TextIOBase):
    """Duplica cada write al stdout original y a un buffer para detectar el marcador G360_UI_READY.

    Se instala ANTES de ft.app() para capturar la linea desde el arranque de la app.
    """

    def __init__(self):
        self.original = sys.stdout
        self.buffer = io.StringIO()
        self.found = False

    def write(self, data):
        try:
            self.original.write(data)
        except Exception:
            pass
        self.buffer.write(data)
        if "G360_UI_READY" in self.buffer.getvalue():
            self.found = True
        return len(data)

    def flush(self):
        try:
            self.original.flush()
        except Exception:
            pass


def _wait_for_ready(ready_timeout: float) -> bool:
    """Espera a que el tee detecte `G360_UI_READY` hasta ready_timeout segundos.

    Devuelve True si se encontro el marcador, False si se agoto el tiempo.
    Con ready_timeout <= 0 devuelve True inmediatamente (sin esperar).
    """
    global _ready_found
    if ready_timeout <= 0:
        return True
    deadline = time.monotonic() + ready_timeout
    while time.monotonic() < deadline and not _ready_found:
        time.sleep(0.05)
    return _ready_found


# ---------------------------------------------------------------- process tree


def _descendant_pids(root_pid: int) -> set:
    """PIDs del proceso raiz + toda su descendencia (por si flet lanza el
    renderer Flutter como proceso hijo)."""
    try:
        import ctypes
    except Exception:
        return {root_pid}

    kernel32 = ctypes.windll.kernel32

    class PROCESSENTRY32(ctypes.Structure):
        _fields_ = [
            ("dwSize", ctypes.c_ulong),
            ("cntUsage", ctypes.c_ulong),
            ("th32ProcessID", ctypes.c_ulong),
            ("th32DefaultHeapID", ctypes.c_size_t),
            ("th32ModuleID", ctypes.c_ulong),
            ("cntThreads", ctypes.c_ulong),
            ("th32ParentProcessID", ctypes.c_ulong),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", ctypes.c_ulong),
            ("szExeFile", ctypes.c_char * 260),
        ]

    snapshot = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if snapshot == -1:
        return {root_pid}

    entries = []
    pe = PROCESSENTRY32()
    pe.dwSize = ctypes.sizeof(PROCESSENTRY32)
    ok = kernel32.Process32First(snapshot, ctypes.byref(pe))
    while ok:
        entries.append((pe.th32ProcessID, pe.th32ParentProcessID))
        ok = kernel32.Process32Next(snapshot, ctypes.byref(pe))
    kernel32.CloseHandle(snapshot)

    pids = {root_pid}
    changed = True
    while changed:
        changed = False
        for pid, parent in entries:
            if parent in pids and pid not in pids:
                pids.add(pid)
                changed = True
    return pids


# ---------------------------------------------------------------- window search


def _find_app_window(min_area: int = 200 * 200):
    """Rect (left, top, right, bottom) de la ventana principal de la app:
    primero la clase FLUTTER_RUNNER_WIN32_WINDOW del arbol de procesos,
    si no, la ventana visible mas grande con titulo de ese arbol."""
    try:
        import ctypes
        from ctypes import wintypes
    except Exception:
        return None

    user32 = ctypes.windll.user32
    pids = _descendant_pids(os.getpid())

    flutter = None
    best = {"area": 0, "rect": None}

    def enum_cb(hwnd, _lparam):
        nonlocal flutter, best
        if not user32.IsWindowVisible(hwnd):
            return True
        wpid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(wpid))
        if wpid.value not in pids:
            return True
        cls = ctypes.create_unicode_buffer(128)
        user32.GetClassNameW(hwnd, cls, 128)
        if cls.value == CONSOLE_CLASS:
            return True
        title = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(hwnd, title, 256)
        rect = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rect))
        w = rect.right - rect.left
        h = rect.bottom - rect.top
        if cls.value == "FLUTTER_RUNNER_WIN32_WINDOW" and w * h >= min_area:
            flutter = (rect.left, rect.top, rect.right, rect.bottom)
            return False  # encontrado: detener
        if title.value and w * h > best["area"] and w * h >= min_area:
            best["area"] = w * h
            best["rect"] = (rect.left, rect.top, rect.right, rect.bottom)
        return True

    try:
        user32.EnumWindows(
            ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)(enum_cb),
            0,
        )
    except Exception:
        return None

    return flutter or best["rect"]


def _grab_window_sync(rect):
    """Captura el rectangulo de pantalla con Pillow (Windows, sin deps extra)."""
    from PIL import ImageGrab

    return ImageGrab.grab(bbox=rect)


# ---------------------------------------------------------------- close helpers


def _call_closer(closer) -> bool:
    """Ejecuta una funcion de cierre; si devuelve un awaitable (flet 0.85),
    lo ejecuta en el event loop actual. Devuelve True si cerro algo."""
    result = closer()
    if inspect.isawaitable(result):
        try:
            loop = asyncio.get_event_loop()
            if loop.is_running():
                # No podemos await desde una funcion sync; devolver False para
                # que el caller async lo gestione.
                return None
            loop.run_until_complete(result)
        except Exception:
            return False
    return True


async def _close_page(page) -> None:
    """Cierra la pagina/app probando las APIs de flet (await si es coroutine)."""
    closed = False
    for closer in (
        lambda: page.window.close(),
        lambda: page.window.destroy(),
        lambda: page.app_exit(),
    ):
        try:
            result = closer()
            if inspect.isawaitable(result):
                await result
            closed = True
            break
        except Exception:
            continue
    if not closed:
        os._exit(0)
        return
    threading.Timer(4.0, lambda: os._exit(0)).start()


def _close_page_sync(page) -> None:
    """Version sincronica de cierre para contextos no async (main)."""
    closed = False
    for closer in (
        lambda: page.window.close(),
        lambda: page.window.destroy(),
        lambda: page.app_exit(),
    ):
        try:
            closer()
            closed = True
            break
        except Exception:
            continue
    if not closed:
        os._exit(0)
        return
    threading.Timer(4.0, lambda: os._exit(0)).start()


# -------------------------------------------------------------------- grab loop


async def _grab(page, out: Path, wait: float, window_wait: float = 25.0, ready_timeout: float = 0.0) -> None:
    # 0) Esperar el marcador G360_UI_READY (si se pidio). El tee ya esta
    # instalado desde main() y captura la linea desde que arranca la app.
    if ready_timeout > 0:
        if not _wait_for_ready(ready_timeout):
            print("G360_CAPTURE_ERROR:ready timeout", file=sys.stderr)
            await _close_page(page)
            os._exit(6)

    # 1) Espera a que la ventana exista (la app puede tardar en construir el layout)
    deadline = time.monotonic() + window_wait
    rect = None
    while time.monotonic() < deadline:
        rect = _find_app_window()
        if rect:
            break
        await asyncio.sleep(0.5)
    if not rect:
        print("G360_CAPTURE_ERROR:ventana de la app no encontrada", file=sys.stderr)
        await _close_page(page)
        return

    try:
        result = page.window.to_front()
        if inspect.isawaitable(result):
            await result
    except Exception:
        pass  # version sin to_front o sin page.window

    await asyncio.sleep(wait)

    # 2) API nativa flet 0.85: enable_screenshots + take_screenshot (antes de legacy)
    data = None
    try:
        page.enable_screenshots = True
        data = await page.take_screenshot()
    except AttributeError:
        data = None
    except Exception as exc:
        print(f"G360_CAPTURE_ERROR:take_screenshot fallo: {exc}", file=sys.stderr)
        data = None

    # 3) Legacy: page.screenshot_async() / page.screenshot()
    if data is None:
        try:
            data = await page.screenshot_async()
        except AttributeError:
            data = None
        except Exception as exc:
            print(f"G360_CAPTURE_ERROR:screenshot_async fallo: {exc}", file=sys.stderr)

    if data is None:
        try:
            data = page.screenshot()
        except (AttributeError, TypeError):
            data = None
        except Exception as exc:
            print(f"G360_CAPTURE_ERROR:screenshot fallo: {exc}", file=sys.stderr)

    # 4) Fallback: captura de ventana Win32
    if data is None:
        loop = asyncio.get_event_loop()
        try:
            img = await loop.run_in_executor(None, _grab_window_sync, rect)
        except Exception as exc:
            print(f"G360_CAPTURE_ERROR:captura de ventana fallo: {exc}", file=sys.stderr)
            await _close_page(page)
            return
        if not img:
            print("G360_CAPTURE_ERROR:captura vacia", file=sys.stderr)
            await _close_page(page)
            return
        out.parent.mkdir(parents=True, exist_ok=True)
        try:
            img.save(out, format="PNG")
        except Exception as exc:
            print(f"G360_CAPTURE_ERROR:guardado PNG fallo: {exc}", file=sys.stderr)
            await _close_page(page)
            return
    else:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(data)

    print(f"G360_CAPTURE_OK:{out}")
    await _close_page(page)


# -------------------------------------------------------------------- entrypoint


def _load_entry(entry: Path):
    """Importa el entrypoint y devuelve su funcion main(page)."""
    sys.path.insert(0, str(entry.resolve().parent))
    spec = importlib.util.spec_from_file_location("g360_capture_target", entry)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"No se pudo cargar el entrypoint: {entry}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)

    main_fn = getattr(module, "main", None)
    if not callable(main_fn):
        raise RuntimeError(
            f"{entry.name} no expone una funcion main(page). "
            "G360 no puede capturarla automaticamente."
        )
    return main_fn


def main() -> int:
    parser = argparse.ArgumentParser(description="Captura screenshot de una app Flet")
    parser.add_argument("entry", help="Archivo entrypoint (ej. main.py)")
    parser.add_argument("--out", required=True, help="Ruta del PNG de salida")
    parser.add_argument("--wait", type=float, default=3.0, help="Segundos de espera tras el render")
    parser.add_argument("--timeout", type=float, default=45.0, help="Hard timeout en segundos")
    parser.add_argument("--ready-timeout", type=float, default=0.0, help="Segundos esperando G360_UI_READY antes de capturar (0 = comportamiento viejo, solo --wait)")
    args = parser.parse_args()

    entry = Path(args.entry)
    out = Path(args.out)

    if not entry.exists():
        print(f"G360_CAPTURE_ERROR:entrypoint no existe: {entry}", file=sys.stderr)
        return 2

    try:
        import flet  # noqa: F401
    except ImportError:
        print("G360_CAPTURE_ERROR:flet no instalado (pip install flet)", file=sys.stderr)
        return 3

    try:
        target = _load_entry(entry)
    except Exception as exc:
        print(f"G360_CAPTURE_ERROR:import fallo: {exc}", file=sys.stderr)
        return 4

    # Instalar tee de stdout ANTES de ft.app para capturar G360_UI_READY desde el arranque.
    global _ready_found, _ready_tee
    if args.ready_timeout > 0:
        _ready_found = False
        _ready_tee = _StdoutTee()
        sys.stdout = _ready_tee

    def force_quit():
        print("G360_CAPTURE_ERROR:timeout alcanzado", file=sys.stderr)
        os._exit(5)

    threading.Timer(args.timeout, force_quit).start()

    def wrapped(page):
        try:
            target(page)
        except Exception as exc:
            print(f"G360_CAPTURE_ERROR:main() fallo: {exc}", file=sys.stderr)
            _close_page_sync(page)
            return
        page.run_task(_grab, page, out, args.wait, 25.0, args.ready_timeout)

    import flet as ft

    try:
        ft.app(target=wrapped, view=ft.AppView.FLET_APP)
    except TypeError:
        ft.app(target=wrapped)
    return 0


if __name__ == "__main__":
    sys.exit(main())
