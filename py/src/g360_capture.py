"""
g360_capture.py — Captura screenshot de una app Flet sin tocar su codigo.

Modos:
  - desktop (legacy): lanza la app con ft.app(view=FLET_APP) y captura la
    ventana visible de Windows (Win32 + Pillow). Entregable desktop de flet <1.0.
  - web (--web): orquesta un servidor local con ft.run(view=WEB_BROWSER) en un
    proceso hijo (--serve), luego abre Chromium headless con Playwright, va a
    http://127.0.0.1:<port>/ y hace screenshot. Entregable desktop desarrollado
    en vista web con flet 1.x + Playwright.

Lanza el entrypoint de la app, espera el primer render, captura y guarda un PNG.
Pensado para el loop visual del agente:

    proponer UI -> g360 capture -> mirar captura -> iterar

Compatibilidad desktop (flet >= 0.28):
  - la ventana visible (FLUTTER_RUNNER_WIN32_WINDOW) pertenece a un proceso hijo
    lanzado por flet-desktop. Se localiza por arbol de procesos y se captura con
    Win32 + Pillow, sin tocar la app.
  - flet 0.85+: page.enable_screenshots = True + page.take_screenshot() (devuelve
    bytes PNG del contenido, sin chrome de ventana).
  - flet con page.screenshot_async()/screenshot(): se usa esa API (legacy).

Uso desktop:
    python g360_capture.py <entry.py> --out salida.png [--wait 3] [--timeout 45] [--ready-timeout 0]

Uso web:
    python g360_capture.py <entry.py> --out salida.png --web [--port <p>] [--wait 1] [--ready-timeout 10] [--timeout 45]

Requiere: flet (mismo entorno de la app) + Pillow (solo para la vía Win32).
Modo web requiere: playwright==1.66.0 (misma revisión chromium del cache
ms-playwright que @playwright/test).
Autor: @carloscus — G360 ecosystem

Protocolo de estados (ADV-010): la app imprime `G360_UI_READY` por stdout cuando
el estado (G360_UI_STATE/THEME/VIEWPORT) esta listo. Con --ready-timeout > 0 se
espera esa linea antes de capturar; sin ella se conserva el comportamiento viejo
(espera --wait). La deteccion se hace envolviendo sys.stdout en un tee lector
instalado ANTES de ft.run/ft.app(), y el marcador se espera dentro de _grab
(mientras la app ya esta corriendo), para que no falle siempre por "listo antes
de arrancar".
"""

from __future__ import annotations

import argparse
import asyncio
import importlib.util
import inspect
import io
import os
import socket
import sys
import threading
import time
from pathlib import Path

TH32CS_SNAPPROCESS = 2
CONSOLE_CLASS = "ConsoleWindowClass"

# Puertos predeterminados por viewport (desktop/mobile son solo pista; el
# puerto real se elige libre en runtime).
_DEFAULT_VIEWPORTS = {
    "desktop": (1440, 900),
    "mobile": (390, 844),
}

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


def _pick_free_port() -> int:
    """Devuelve un puerto TCP libre en 127.0.0.1 (abre y cierra un socket)."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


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


# ------------------------------------------------------- modo web (flet 1.x)


def _serve_web(entry: Path, port: int) -> None:
    """Proceso hijo del modo web: carga el entry y levanta ft.run en WEB_BROWSER.

    ft.run es bloqueante: este proceso vive hasta que se termina desde fuera.
    Si la version instalada de flet no acepta algun kwarg (host/no_cdn),
    se hace fallback a la firma mas reducida.
    """
    target = _load_entry(entry)

    def wrapped(page):
        try:
            target(page)
        except Exception as exc:
            print(f"G360_CAPTURE_ERROR:main() fallo: {exc}", file=sys.stderr)
            _close_page_sync(page)
            return
        # En modo web el marcador G360_UI_READY se imprime desde la app; el
        # hilo lector del padre lo detecta a traves de stdout del child.
        page.run_task(_grab, page, Path(os.environ.get("G360_CAPTURE_OUT", "")), 0.0, 25.0, 0.0)

    import flet as ft

    try:
        ft.run(
            wrapped,
            view=ft.AppView.WEB_BROWSER,
            host="127.0.0.1",
            port=port,
            no_cdn=True,
        )
    except TypeError:
        ft.run(wrapped, view=ft.AppView.WEB_BROWSER, port=port)


def _run_web(entry: Path, out: Path, port: int, wait: float, ready_timeout: float, timeout: float) -> int:
    """Orquesta el modo web: spawn del servidor, readiness, playwright, screenshot.

    Devuelve un codigo de salida (0 ok, 3 sin playwright, 6 ready timeout, 5 timeout hard).
    """
    import flet  # noqa: F401  (valida que flet este instalado en este entorno)

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print(
            "G360_CAPTURE_ERROR:playwright no instalado (pip install playwright==1.66.0)",
            file=sys.stderr,
        )
        return 3

    # (4) puerto libre ya se paso como argumento; se valida que siga libre.
    # (1) viewport de env G360_UI_VIEWPORT (desktop -> 1440x900, mobile -> 390x844, default desktop)
    viewport_name = os.environ.get("G360_UI_VIEWPORT", "desktop").lower()
    width, height = _DEFAULT_VIEWPORTS.get(viewport_name, _DEFAULT_VIEWPORTS["desktop"])

    # (3) spawn del servidor flet (--serve) con env filtrado + marcadores.
    child_env = dict(os.environ)
    child_env["FLET_DISPLAY_URL_PREFIX"] = ""
    child_env["FLET_SERVER_PORT"] = str(port)
    child_env["PYTHONUNBUFFERED"] = "1"  # el marcador G360_UI_READY llega por el pipe sin flush
    child_env["G360_CAPTURE_OUT"] = str(out)

    proc = None
    ready_event = threading.Event()
    reader_stop = threading.Event()
    stdout_chunks = []

    def _reader(stream, sink):
        for line in iter(stream.readline, b""):
            if reader_stop.is_set():
                break
            try:
                text = line.decode("utf-8", errors="replace")
            except Exception:
                text = ""
            sink.append(text)
            if "G360_UI_READY" in text:
                ready_event.set()
                break

    try:
        subprocess = __import__("subprocess")
        proc = subprocess.Popen(
            [sys.executable, __file__, "--serve", str(entry), "--port", str(port)],
            cwd=str(entry.resolve().parent),
            env=child_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
    except Exception as exc:
        print(f"G360_CAPTURE_ERROR:no se pudo lanzar servidor flet: {exc}", file=sys.stderr)
        return 2

    reader_t = threading.Thread(target=_reader, args=(proc.stdout, stdout_chunks), daemon=True)
    reader_t.start()

    # (2) poll TCP connect hasta ~30s, abortando si el child muere.
    connect_deadline = time.monotonic() + 30.0
    connected = False
    while time.monotonic() < connect_deadline:
        if proc.poll() is not None:
            break
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=1.0):
                connected = True
                break
        except OSError:
            time.sleep(0.2)

    if not connected:
        reader_stop.set()
        try:
            proc.terminate()
        except Exception:
            pass
        try:
            proc.wait(timeout=5)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
        err = "".join(stdout_chunks)
        print(
            f"G360_CAPTURE_ERROR:servidor flet no levanto en 127.0.0.1:{port}: {err or 'sin salida'}",
            file=sys.stderr,
        )
        return 2

    exit_code = 5  # default si el watchdog hard lo alcanza
    try:
        url = f"http://127.0.0.1:{port}/"
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                ctx = browser.new_context(
                    viewport={"width": width, "height": height}, device_scale_factor=1
                )
                page = ctx.new_page()
                try:
                    page.goto(url, wait_until="load", timeout=30000)
                except Exception as exc:
                    print(f"G360_CAPTURE_ERROR:goto fallo: {exc}", file=sys.stderr)
                    return 4

                # (5) Esperar el marcador G360_UI_READY (si se pidio) DESPUES de
                # que la pagina cargo (en modo web main(page) corre al conectarse el cliente).
                if ready_timeout > 0:
                    if not ready_event.wait(ready_timeout):
                        print("G360_CAPTURE_ERROR:ready timeout", file=sys.stderr)
                        return 6
                elif ready_timeout == 0:
                    pass  # sin espera de marcador

                time.sleep(wait)
                out.parent.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(out))
                print(f"G360_CAPTURE_OK:{out}")
                exit_code = 0
            finally:
                try:
                    ctx.close()
                except Exception:
                    pass
                try:
                    browser.close()
                except Exception:
                    pass
    finally:
        reader_stop.set()
        reader_t.join(timeout=2)
        if proc and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()

    return exit_code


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
    parser.add_argument("entry", nargs="?", help="Archivo entrypoint (ej. main.py)")
    parser.add_argument("--out", help="Ruta del PNG de salida")
    parser.add_argument("--wait", type=float, default=3.0, help="Segundos de espera tras el render")
    parser.add_argument("--timeout", type=float, default=45.0, help="Hard timeout en segundos")
    parser.add_argument("--ready-timeout", type=float, default=0.0, help="Segundos esperando G360_UI_READY antes de capturar (0 = comportamiento viejo, solo --wait)")
    parser.add_argument("--web", action="store_true", help="Modo web: servidor local ft.run(WEB_BROWSER) + Playwright headless (entregable desktop desarrollado en web)")
    parser.add_argument("--serve", help="[interno] ejecuta ft.run sobre este entrypoint (usado por --web); no usarlo directamente")
    parser.add_argument("--port", type=int, help="Puerto del servidor web (opcional; si no se indica se elige uno libre)")
    args = parser.parse_args()

    if args.serve:
        entry_arg = args.serve
        out_arg = None
    else:
        entry_arg = args.entry
        out_arg = args.out
        if not entry_arg or not out_arg:
            parser.error("se requieren <entry> y --out (usa --serve solo internamente con --web)")

    # _ready_found / _ready_tee son globales del modulo (usados por _wait_for_ready
    # y por el tee de stdout); se declaran al inicio de main() para que Python no
    # las trate como locales en ninguna rama de la funcion.
    global _ready_found, _ready_tee

    def force_quit():
        print("G360_CAPTURE_ERROR:timeout alcanzado", file=sys.stderr)
        os._exit(5)

    # --- Modo interno --serve: el proceso hijo levanta ft.run y termina aqui ---
    if args.serve:
        entry = Path(args.serve)
        if not entry.exists():
            print(f"G360_CAPTURE_ERROR:entrypoint no existe: {entry}", file=sys.stderr)
            return 2
        try:
            target = _load_entry(entry)
        except Exception as exc:
            print(f"G360_CAPTURE_ERROR:import fallo: {exc}", file=sys.stderr)
            return 4

        # Tee de stdout para propagar G360_UI_READY (el padre lo lee).
        if os.environ.get("G360_UI_READY_TIMEOUT", "0") and float(os.environ.get("G360_UI_READY_TIMEOUT", "0")) > 0:
            _ready_found = False
            _ready_tee = _StdoutTee()
            sys.stdout = _ready_tee

        def wrapped(page):
            try:
                target(page)
            except Exception as exc:
                print(f"G360_CAPTURE_ERROR:main() fallo: {exc}", file=sys.stderr)
                _close_page_sync(page)
                return
            # En modo web el screenshot lo hace el padre via Playwright; no hay
            # captura interna en este proceso.

        import flet as ft
        port = args.port or int(os.environ.get("FLET_SERVER_PORT", "0"))
        try:
            ft.run(
                wrapped,
                view=ft.AppView.WEB_BROWSER,
                host="127.0.0.1",
                port=port,
                no_cdn=True,
            )
        except TypeError:
            ft.run(wrapped, view=ft.AppView.WEB_BROWSER, port=port)
        return 0

    # --- Modo web --web: orquestador + playwright ---
    if args.web:
        entry = Path(entry_arg)
        out = Path(out_arg)
        if not entry.exists():
            print(f"G360_CAPTURE_ERROR:entrypoint no existe: {entry}", file=sys.stderr)
            return 2
        port = args.port or _pick_free_port()
        return _run_web(entry, out, port, args.wait, args.ready_timeout, args.timeout)

    # --- Camino desktop (legacy): ft.app(view=FLET_APP) ---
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

    # Instalar tee de stdout ANTES de ft.app/ft.run para capturar G360_UI_READY desde el arranque.
    if args.ready_timeout > 0:
        _ready_found = False
        _ready_tee = _StdoutTee()
        sys.stdout = _ready_tee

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

    if hasattr(ft, "run"):
        # flet 1.x: ft.run reemplaza a ft.app.
        try:
            ft.run(wrapped, view=ft.AppView.FLET_APP)
        except TypeError:
            ft.run(wrapped)
    else:
        try:
            ft.app(target=wrapped, view=ft.AppView.FLET_APP)
        except TypeError:
            ft.app(target=wrapped)
    return 0


if __name__ == "__main__":
    sys.exit(main())
