"""DA-96 — `consultar_ficha_integrada`: rol del personal, sin placa, contexto observado/persistido, fuentes caídas,
fallo cerrado por sección y auditoría sin placa ni datos de la ficha."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import date
from uuid import UUID

import dobles_dominio as d
import pytest

from qtpillo_dominio.casos_uso.ficha_integrada import ACCION_FICHA, armar_ficha, consultar_ficha_integrada
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import (
    ContextoRegistros,
    ExpedienteFicha,
    FichaRegistros,
    RegistroAuditoria,
    SeccionRegistro,
    VehiculoObjetivo,
)

PLACA = "QTP123"
PROPIETARIO = {
    "tipo_persona": "natural",
    "nombre": "Persona Sintetica Prueba",
    "documento": {"tipo": "CC", "numero": "1000000001"},
    "municipio": "Medellín",
    "direccion": "Calle 1 # 2-3",
    "telefono": "+57 300 555 0000",
    "correo": "persona.sintetica@correo.example",
    "propietario_desde": "2022-03-15",
}
SIMIT = {"paz_y_salvo": True, "total_pendiente": 0, "acuerdos_pago": 0, "comparendos": []}


def usuario(*, anonimo: bool = False) -> Usuario:
    return Usuario(uid=d.UID, anonimo=anonimo, jwt="jwt-de-prueba", claims={"sub": str(d.UID)})


@dataclass
class LectorFalso:
    rol: str | None = "validador"
    expediente: ExpedienteFicha | None = None
    llamadas: list[str] = field(default_factory=list)

    def rol_perfil(self, u: Usuario) -> str | None:
        self.llamadas.append("rol")
        return self.rol

    def expediente_ficha(self, u: Usuario, reporte_id: UUID) -> ExpedienteFicha | None:
        self.llamadas.append("expediente")
        return self.expediente


@dataclass
class ProveedorFalso:
    respuesta: FichaRegistros | Exception | None = None
    nombre: str = "simulado"
    simulado: bool = True
    consultas: list[tuple[str, ContextoRegistros]] = field(default_factory=list)

    def consultar(self, placa: str, contexto: ContextoRegistros) -> FichaRegistros:
        self.consultas.append((placa, contexto))
        if isinstance(self.respuesta, Exception):
            raise self.respuesta
        assert self.respuesta is not None
        return self.respuesta


@dataclass
class AuditorFalso:
    filas: list[RegistroAuditoria] = field(default_factory=list)

    def auditar(self, registro: RegistroAuditoria) -> None:
        self.filas.append(registro)


def expediente(vehiculo: VehiculoObjetivo | None = VehiculoObjetivo(placa=PLACA, tipo_vehiculo="carro")) -> ExpedienteFicha:
    return ExpedienteFicha(
        reporte_id=d.REPORTE_ID, ciudad_codigo="05001", ciudad_nombre="Medellín", tipo_vehiculo_declarado="moto",
        vehiculo=vehiculo,
    )


def registros(**cambios: SeccionRegistro) -> FichaRegistros:
    base = {
        "vehiculo": SeccionRegistro("no_disponible"),
        "propietario": SeccionRegistro("ok", PROPIETARIO),
        "licencia": SeccionRegistro("sin_resultado"),
        "simit": SeccionRegistro("ok", SIMIT),
    }
    base.update(cambios)
    return FichaRegistros(**base)


def consultar(lector: LectorFalso, proveedor: ProveedorFalso, auditor: AuditorFalso, *, anonimo: bool = False):
    return consultar_ficha_integrada(
        usuario(anonimo=anonimo), d.REPORTE_ID, lector=lector, proveedor=proveedor, reloj=d.RelojFijo(), auditor=auditor
    )


@pytest.mark.parametrize("rol", ["ciudadano", None, "otro"])
def test_sin_rol_de_personal_es_no_autorizado_sin_leer_el_expediente(rol: str | None) -> None:
    lector, proveedor, auditor = LectorFalso(rol=rol, expediente=expediente()), ProveedorFalso(registros()), AuditorFalso()
    with pytest.raises(ErrorDominio) as exc:
        consultar(lector, proveedor, auditor)
    assert (exc.value.code, exc.value.tipo) == ("no_autorizado", "prohibido")
    assert lector.llamadas == ["rol"] and proveedor.consultas == []
    [fila] = auditor.filas
    assert (fila.accion, fila.resultado, fila.reporte_id, fila.objeto_id) == (ACCION_FICHA, "no_autorizado", None, d.REPORTE_ID)


def test_sesion_anonima_no_consulta_ni_el_rol() -> None:
    lector, auditor = LectorFalso(rol="validador", expediente=expediente()), AuditorFalso()
    with pytest.raises(ErrorDominio) as exc:
        consultar(lector, ProveedorFalso(registros()), auditor, anonimo=True)
    assert exc.value.code == "no_autorizado" and lector.llamadas == []


def test_reporte_inexistente_o_invisible_es_404() -> None:
    auditor = AuditorFalso()
    with pytest.raises(ErrorDominio) as exc:
        consultar(LectorFalso(rol="administrador", expediente=None), ProveedorFalso(registros()), auditor)
    assert (exc.value.code, exc.value.tipo) == ("reporte_no_encontrado", "no_encontrado")
    assert auditor.filas[0].resultado == "reporte_no_encontrado" and auditor.filas[0].reporte_id is None


@pytest.mark.parametrize(
    "vehiculo",
    [None, VehiculoObjetivo(placa=None), VehiculoObjetivo(placa=PLACA, placa_legible=False), VehiculoObjetivo(placa="AB-12")],
)
def test_sin_placa_legible_no_consulta_ninguna_fuente(vehiculo: VehiculoObjetivo | None) -> None:
    proveedor, auditor = ProveedorFalso(registros()), AuditorFalso()
    ficha = consultar(LectorFalso(expediente=expediente(vehiculo)), proveedor, auditor)
    assert ficha.estado == "sin_placa" and ficha.placa is None and ficha.fuentes == []
    assert (ficha.vehiculo, ficha.propietario, ficha.licencia, ficha.simit) == (None, None, None, None)
    assert proveedor.consultas == []
    assert auditor.filas[0].detalle == {"proveedor": "simulado", "estado": "sin_placa", "fuentes": {}}


def test_ficha_consultada_con_contexto_observado_y_persistido_y_auditoria_sin_placa() -> None:
    vehiculo = VehiculoObjetivo(
        placa=PLACA, tipo_vehiculo="taxi", color="BLANCO", marca="KIA", runt_snapshot={"clase": "AUTOMOVIL"},
        color_observado="amarillo", color_observado_confianza=0.91, marca_observada="Kia", marca_observada_confianza=0.7,
        clase_observada="automovil", clase_observada_confianza=0.8,
    )
    proveedor, auditor = ProveedorFalso(registros()), AuditorFalso()
    ficha = consultar(LectorFalso(expediente=expediente(vehiculo)), proveedor, auditor)
    [(placa, contexto)] = proveedor.consultas
    assert placa == PLACA
    assert contexto.tipo_vehiculo == "taxi", "el tipo observado manda sobre el declarado"
    assert (contexto.color_registral, contexto.marca_registral, contexto.runt_snapshot) == ("BLANCO", "KIA", {"clase": "AUTOMOVIL"})
    assert (contexto.color_observado, contexto.color_observado_confianza) == ("amarillo", 0.91)
    assert (contexto.ciudad_codigo, contexto.ciudad_nombre) == ("05001", "Medellín")
    assert contexto.fecha_referencia == date(2026, 9, 15)
    assert ficha.estado == "consultada" and ficha.simulado is True and ficha.placa.root == PLACA
    assert [(f.sistema, f.modo, f.estado) for f in ficha.fuentes] == [
        ("runt_vehiculos", "simulado", "no_disponible"),
        ("runt_personas", "simulado", "ok"),
        ("runt_licencias", "simulado", "sin_resultado"),
        ("simit", "simulado", "ok"),
    ]
    assert ficha.vehiculo is None and ficha.licencia is None and ficha.propietario is not None
    [fila] = auditor.filas
    assert (fila.accion, fila.resultado, fila.reporte_id, fila.objeto_tipo, fila.actor_id) == (
        ACCION_FICHA, "ok", d.REPORTE_ID, "reporte", d.UID
    )
    assert fila.detalle == {
        "proveedor": "simulado",
        "estado": "consultada",
        "fuentes": {"runt_vehiculos": "no_disponible", "runt_personas": "ok", "runt_licencias": "sin_resultado", "simit": "ok"},
    }
    texto = json.dumps(fila.detalle, ensure_ascii=False)
    assert PLACA not in texto and "1000000001" not in texto and "Sintetica" not in texto


def test_tipo_declarado_cuando_el_objetivo_no_trae_tipo() -> None:
    proveedor = ProveedorFalso(registros())
    consultar(LectorFalso(expediente=expediente(VehiculoObjetivo(placa=PLACA))), proveedor, AuditorFalso())
    assert proveedor.consultas[0][1].tipo_vehiculo == "moto"


def test_proveedor_caido_deja_las_cuatro_fuentes_no_disponibles() -> None:
    auditor = AuditorFalso()
    ficha = consultar(LectorFalso(expediente=expediente()), ProveedorFalso(RuntimeError("caido")), auditor)
    assert ficha.estado == "consultada" and {f.estado for f in ficha.fuentes} == {"no_disponible"} and len(ficha.fuentes) == 4
    assert (ficha.vehiculo, ficha.propietario, ficha.licencia, ficha.simit) == (None, None, None, None)
    assert auditor.filas[0].resultado == "ok"


def test_seccion_fuera_de_contrato_se_descarta_y_su_fuente_queda_no_disponible() -> None:
    mala = dict(PROPIETARIO, documento={"tipo": "CC", "numero": "con espacios"})
    ficha = consultar(
        LectorFalso(expediente=expediente()), ProveedorFalso(registros(propietario=SeccionRegistro("ok", mala))), AuditorFalso()
    )
    assert ficha.propietario is None
    assert {f.sistema: f.estado for f in ficha.fuentes}["runt_personas"] == "no_disponible"
    assert ficha.simit is not None


def test_proveedor_real_declara_modo_real() -> None:
    ficha = armar_ficha(d.REPORTE_ID, consultado_en="2026-10-02T19:30:00+00:00", simulado=False, placa=PLACA, registros=registros())
    assert ficha.simulado is False and {f.modo for f in ficha.fuentes} == {"real"}


def test_rol_con_base_caida_se_propaga_como_dependencia() -> None:
    class LectorCaido(LectorFalso):
        def rol_perfil(self, u: Usuario) -> str | None:
            raise ErrorDominio("base_datos_no_disponible", "dependencia")

    with pytest.raises(ErrorDominio) as exc:
        consultar(LectorCaido(expediente=expediente()), ProveedorFalso(registros()), AuditorFalso())
    assert exc.value.code == "base_datos_no_disponible"
