"""Tests unitarios puros (sin GUI) para la deteccion del marcador G360_UI_READY
de g360_capture. No requiere flet ni ventana."""

from __future__ import annotations

import io
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from g360_capture import _StdoutTee, _wait_for_ready, _pick_free_port  # noqa: E402


def test_tee_detecta_marcador_g360_ui_ready():
    original = io.StringIO()
    tee = _StdoutTee()
    tee.original = original
    tee.write("inicio de app\n")
    assert tee.found is False
    assert "G360_UI_READY" not in tee.buffer.getvalue()
    tee.write("G360_UI_READY\n")
    assert tee.found is True
    assert "G360_UI_READY" in tee.buffer.getvalue()


def test_tee_duplica_al_stdout_original():
    original = io.StringIO()
    tee = _StdoutTee()
    tee.original = original
    tee.write("hola\n")
    assert original.getvalue() == "hola\n"


def test_wait_for_ready_timeout_cero_devuelve_true_sin_esperar():
    inicio = time.monotonic()
    assert _wait_for_ready(0) is True
    assert time.monotonic() - inicio < 0.5  # no duerme


def test_wait_for_ready_valor_negativo_devuelve_true():
    assert _wait_for_ready(-1) is True


def test_pick_free_port_devuelve_puerto_libre_y_disponible():
    port = _pick_free_port()
    assert isinstance(port, int)
    assert 1024 < port < 65535
    # El puerto devuelto debe estar libre (se puede conectar nada: falla conexion).
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(1.0)
        result = s.connect_ex(("127.0.0.1", port))
    assert result != 0, f"el puerto {port} no estaba libre"
    # Dos llamadas distintas no devuelven el mismo puerto.
    port2 = _pick_free_port()
    assert port2 != port
