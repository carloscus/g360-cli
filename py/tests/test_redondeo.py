"""Tests del módulo redondeo (semántica ROUND_HALF_UP / away from zero).

Los empates de medio centavo se redondean lejos de cero: 0.005 -> 0.01,
2.5 -> 3, -0.005 -> -0.01. Nunca "redondeo al par" (banker's).
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
import pytest

from g360_core.redondeo import (
    REDONDEAR_PRECIO,
    REDONDEAR_PORCENTAJE,
    REDONDEAR_SOLES,
    redondear,
    redondear_serie,
)


class TestRedondear:
    @pytest.mark.parametrize(
        ("x", "n", "esperado"),
        [
            (0.005, 2, 0.01),  # empate -> lejos de cero
            (-0.005, 2, -0.01),  # negativo -> lejos de cero
            (2.675, 2, 2.68),  # ruido binario: Decimal("2.675") -> 2.68
            (1.005, 2, 1.01),
            (2.5, 0, 3.0),  # entero, mitad -> arriba
            (2.4, 0, 2.0),
            (2.6, 0, 3.0),
            (0.333333333, 5, 0.33333),
            (0.00001, 5, 0.00001),  # 5e-6 -> half-up 5 dec (no 0.0)
            (0.000005, 5, 0.00001),  # empate a 5 dec -> lejos de cero
            (0.0000049, 5, 0.0),  # por debajo del empate
            (100.000005, 5, 100.00001),  # empate con parte entera grande
            (-0.333333333, 5, -0.33333),
            (-100.000005, 5, -100.00001),  # negativo away from zero
            (0, 5, 0.0),
            (1, 5, 1.0),
            ("0.005", 2, 0.01),  # str sin paso por float
            ("2.675", 2, 2.68),
            ("", 2, None),  # cadena vacia -> None
            (None, 2, None),
        ],
    )
    def test_valores_empates_y_bordes(self, x, n, esperado):
        resultado = redondear(x, n)
        if esperado is None:
            assert resultado is None
        elif math.isnan(esperado):
            assert math.isnan(resultado)
        else:
            assert resultado == pytest.approx(esperado)

    def test_na_n_se_preserva(self):
        assert math.isnan(redondear(float("nan")))
        assert math.isnan(redondear(float("nan"), 5))

    def test_inf_se_preserva(self):
        assert redondear(float("inf")) == float("inf")
        assert redondear(float("-inf")) == float("-inf")

    def test_enteros(self):
        assert redondear(7, 2) == 7.0
        assert redondear(7, 0) == 7.0

    def test_constantes_de_escala(self):
        assert REDONDEAR_SOLES == 2
        assert REDONDEAR_PRECIO == 5
        assert REDONDEAR_PORCENTAJE == 4

    def test_float_a_str_evita_ruido_binario(self):
        # np.round(2.675, 2) da 2.67 por representacion binaria; aqui 2.68.
        assert redondear(2.675, 2) == 2.68


class TestRedondearSerie:
    def test_lista_5_dec(self):
        entrada = [0.00001, 0.000005, 0.333333333, -0.000005]
        esperado = [0.00001, 0.00001, 0.33333, -0.00001]
        resultado = redondear_serie(entrada, 5)
        assert resultado == pytest.approx(esperado)

    def test_ndarray_preserva_shape(self):
        arr = np.array([[0.005, -0.005], [2.675, 1.005]])
        esperado = np.array([[0.01, -0.01], [2.68, 1.01]])
        resultado = redondear_serie(arr, 2)
        assert resultado.shape == arr.shape
        assert np.allclose(resultado, esperado)

    def test_series_preserva_na_n(self):
        s = pd.Series([0.005, float("nan"), None, "", -0.005])
        resultado = redondear_serie(s, 2)
        assert isinstance(resultado, pd.Series)
        assert resultado.iloc[0] == 0.01
        assert math.isnan(resultado.iloc[1])
        assert math.isnan(resultado.iloc[2])  # None -> NaN en Serie
        assert math.isnan(resultado.iloc[3])  # "" -> NaN en Serie
        assert resultado.iloc[4] == -0.01

    def test_series_inf_preservado(self):
        s = pd.Series([float("inf"), float("-inf"), 0.005])
        resultado = redondear_serie(s, 2)
        assert resultado.iloc[0] == float("inf")
        assert resultado.iloc[1] == float("-inf")
        assert resultado.iloc[2] == 0.01

    def test_escalar_devuelve_float(self):
        assert isinstance(redondear_serie(0.005, 2), float)
        assert redondear_serie(0.005, 2) == 0.01
