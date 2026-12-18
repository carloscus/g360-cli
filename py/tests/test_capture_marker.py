"""Tests unitarios puros (sin GUI) para la deteccion del marcador G360_UI_READY
de g360_capture. No requiere flet ni ventana."""

from __future__ import annotations

import io
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from g360_capture import _StdoutTee, _wait_for_ready  # noqa: E402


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
