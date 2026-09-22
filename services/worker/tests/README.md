# Pruebas del worker

Las suites se ejecutan con `uv` desde el workspace. El gate ordinario excluye
los tests marcados `integracion` y nunca requiere red ni secretos.

* `test_neurocnt_vlm.py`: configuración fail-closed, preflight atómico,
  transporte `httpx.MockTransport`, normalización, doble validación, contenido
  impropio, reintentos y telemetría segura. Cubre la convención de la región
  examinada completa (`[0,0,1,1]` para un hecho indeterminado sin región) y
  verifica que la estrictez no se relaja: hecho determinado sin área, caja fuera
  de bordes, coordenadas fuera de `[0,1]` y soportes vacíos siguen rechazados.
* `test_neurocnt_vlm_smoke.py`: exits del CLI con transporte mock, incluido el
  rechazo semántico del núcleo con `neurocnt_vlm_hechos_invalidos` /
  `validacion_nucleo` y `motivos` seguros; el caso live
  está marcado `integracion` y requiere autorización/variables inyectadas por
  el operador.
* `test_ia_generada.py` y las demás suites: regresiones de productores previos.

La orquestación NeuroCNT, lease, persistencia por fases y pruebas con roles
reales pertenecen a la posición 7 y no se declaran cubiertas aquí.
