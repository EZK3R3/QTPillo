# Pruebas de `qtpillo_clasificador`

Pruebas unitarias con dobles de los tres proveedores (percepción, consulta normativa y evaluación): sin HTTP,
base de datos ni credenciales. Ejecución: `python -m uv run --frozen python -m pytest packages/clasificador -q`.
La suite entra al gate del monorepo (`scripts/verify.py`).

| archivo | cubre |
|---|---|
| `dobles_clasificador.py` | payloads canónicos de los diez contratos y constructores de hechos, soportes, fragmentos, consultas, candidatos y resultados; `PercepcionFalsa`, `ConsultaFalsa` y `EvaluacionFalsa` |
| `conftest.py` | fixtures con dobles frescos; añade la carpeta a `sys.path` para `--import-mode=importlib` |
| `test_contratos.py` | carga de los diez schemas, validación con `$ref` entre esquemas, rechazos de `{}`/versión/campo extra/nulo, errores sin valores y `construir_trabajo` |
| `test_percepcion.py` | extracción determinada/indeterminada y vacía, clave o valor fuera del catálogo, versión divergente, cardinalidad única repetida, evidencia ajena, caja sin área o fuera de bordes, respuesta inválida e instrucciones inertes |
| `test_caso_capacidades.py` | partición exhaustiva y disjunta, motivos cerrados, hecho indeterminado como existente, precedencia de motivos de restricción por placa y partición rota |
| `test_consultas.py` | solicitud sin campos prohibidos, orden no contiguo, consulta ajena con fuente válida, autorizadas duplicadas, fuente vencida, URL fuera de host/ruta, orden duplicado, huella inconsistente, estado↔fragmentos, instante futuro, jurisdicción e inyección |
| `test_evaluacion_clasificador.py` | candidatas válidas/mixtas/todas inválidas, par fuera del catálogo, hecho o soporte no entregado, hechos indeterminados, coherencia por capacidad de `sin_coincidencias` y `datos_insuficientes`, versiones por etapa y orden de fragmentos |
| `test_cierre_error.py` | coherencia de `completado` con y sin omisiones, ids duplicados, error seguro por etapa/código/mensaje y `diagnostico_seguro` sin valores |
| `test_evaluacion_v3_clasificador.py` | solicitud v3 con y sin casos de referencia desde la salida real de `casos_parecidos()`: apartado exacto sin ids ni fechas, uno, varios y cero patrones, suprimida, recorte a `max_casos` con la suma conservada, niveles 2 y 3, forma inválida, interruptor válido e inválido, casos solo en v3 y depuración (los casos nunca fundamentan; candidatas solo del catálogo) |
| `test_casos_referencia_inyeccion.py` | corpus de intentos de instrucción por campo de los casos (texto libre, identificadores con guiones bajos, claves, propiedades extra, enums): 100 % descartados por contrato o por detección, medido, y ningún texto hostil en la solicitud |
| `test_fronteras_clasificador.py` | la frontera del paquete: sin SQL, red, credenciales, proveedores concretos ni servicios del monorepo; terceros solo `jsonschema`/`referencing`; `hashlib` solo para huellas; `__all__` publicado |
