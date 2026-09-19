"""Ponderación, renormalización y vetos por evidencia (cálculo puro)."""

from __future__ import annotations

from typing import Any, Optional

from .contratos import (
    MOTIVOS_OMISION,
    ErrorContractual,
    ResultadoInvalido,
    CorridaIncompleta,
    SenalesInsuficientes,
    sanear_explicacion,
    validar_detalle_seguro,
)

from .normalizacion import normalizar


def banda_score(score: float, umbral_bajo: float, umbral_alto: float) -> str:
    """Única definición de banda: descartar (<bajo) / revisar (<alto) / aceptar."""
    if score < umbral_bajo:
        return "descartar"
    if score < umbral_alto:
        return "revisar"
    return "aceptar"


def _evaluar_veto(
    valor_crudo: Any,
    veto_cfg: dict[str, Any],
    confianza: Optional[float],
    confianza_minima: float,
) -> Optional[dict[str, Any]]:
    """Retorna el veto aplicado o None (disparo + confianza mínima)."""
    if veto_cfg is None or valor_crudo is None:
        return None
    if not isinstance(valor_crudo, (int, float, bool)):
        return None
    valor_num = 1.0 if valor_crudo is True else 0.0 if valor_crudo is False else float(valor_crudo)
    operador = veto_cfg.get("operador")
    umbral_veto = float(veto_cfg.get("valor"))
    dispara = (
        (valor_num >= umbral_veto)
        if operador == "gte"
        else (valor_num <= umbral_veto)
        if operador == "lte"
        else False
    )
    if not dispara:
        return None
    # Confianza mínima: por debajo degrada pero no topa.
    if confianza is None or float(confianza) < float(confianza_minima):
        return None
    return {
        "valor": float(valor_num),
        "umbral_veto": float(umbral_veto),
        "tope_score": int(veto_cfg.get("tope_score")),
        "operador": operador,
    }


def calcular_evidencia(
    evidencia_id: str,
    mediciones: list[dict[str, Any]],
    perfil: Any,
) -> dict[str, Any]:
    """Score puro de una evidencia.

    mediciones: una por señal con claves:
      clave, familia, estado (evaluada|omitida|fallida), motivo_omision,
      valor, valor_bool, confianza, modelo_id, explicacion, detalle,
      evidencia_salida_id (opcional).

    Retorna dict listo para `resultado_antifraude.v1` evidencias[].
    Lanza SenalesInsuficientes si el piso no se cumple (sin score).
    """
    from .contratos import validar_clave_senal, validar_uuid

    validar_uuid(evidencia_id, "evidencia_id")
    if not mediciones:
        raise SenalesInsuficientes("evidencia sin mediciones")

    evaluadas: list[dict[str, Any]] = []
    no_evaluadas: list[dict[str, Any]] = []
    senales_out: list[dict[str, Any]] = []
    suma_nominal = 0.0

    for med in mediciones:
        clave = med.get("clave")
        validar_clave_senal(clave)
        familia = med.get("familia")
        estado = med.get("estado", "evaluada")
        motivo = med.get("motivo_omision")
        if estado not in ("evaluada", "shadow", "omitida", "fallida"):
            raise ResultadoInvalido(f"{clave}: estado {estado!r} inválido")
        umbral_cfg = perfil.umbrales.get(clave)
        if umbral_cfg is None:
            raise ResultadoInvalido(f"{clave}: sin umbral declarado en el perfil")
        familia_perfil = umbral_cfg.get("familia") or familia
        if familia is not None and familia != familia_perfil:
            raise ResultadoInvalido(
                f"{clave}: familia de medición {familia!r} no coincide con el perfil"
            )
        try:
            peso_nominal = float(perfil.peso_nominal(clave, familia_perfil))
        except KeyError as exc:
            raise ResultadoInvalido(f"{clave}: sin peso declarado ({exc})") from exc
        confianza = med.get("confianza")
        if confianza is not None and not 0 <= float(confianza) <= 1:
            raise ResultadoInvalido(f"{clave}: confianza 0..1")

        if estado == "shadow":
            if motivo is not None:
                raise ResultadoInvalido(f"{clave}: shadow no lleva motivo")
            modelo_id = med.get("modelo_id")
            validar_uuid(modelo_id, f"{clave}.modelo_id")
            detalle = validar_detalle_seguro(dict(med.get("detalle", {}) or {}))
            senales_out.append(
                {
                    "clave": clave,
                    "familia": familia_perfil,
                    "estado_evaluacion": "shadow",
                    "motivo_omision": None,
                    "valor": med.get("valor"),
                    "valor_bool": med.get("valor_bool"),
                    "puntaje": None,
                    "confianza": med.get("confianza"),
                    "peso_nominal": 0.0,
                    "peso": 0.0,
                    "contribucion": 0.0,
                    "penalizacion": 0.0,
                    "umbral_aplicado": None,
                    "modelo_id": modelo_id,
                    "explicacion": sanear_explicacion(
                        str(med.get("explicacion") or f"señal {clave} shadow")
                    ),
                    "evidencia_salida_id": med.get("evidencia_salida_id"),
                    "detalle": detalle,
                }
            )
            continue
        if estado == "evaluada":
            if motivo is not None:
                raise ResultadoInvalido(f"{clave}: evaluada no lleva motivo")
            puntaje, umbral_aplicado = normalizar(
                clave, med.get("valor"), med.get("valor_bool"), umbral_cfg
            )
            if not 0 <= puntaje <= 100:
                raise ResultadoInvalido(f"{clave}: puntaje 0..100")
            if puntaje is None:
                raise ResultadoInvalido(f"{clave}: evaluada exige puntaje")
            evaluadas.append(
                {"clave": clave, "peso_nominal": peso_nominal, "med": med,
                 "puntaje": puntaje, "umbral_aplicado": umbral_aplicado,
                 "familia": familia_perfil}
            )
            suma_nominal += peso_nominal
        else:
            if motivo not in MOTIVOS_OMISION:
                raise ResultadoInvalido(
                    f"{clave}: motivo_omision obligatorio si {estado}"
                )
            if med.get("valor") is not None or med.get("valor_bool") is not None:
                raise ResultadoInvalido(
                    f"{clave}: no evaluada no trae valor ni valor_bool"
                )
            if estado == "fallida" and umbral_cfg.get("politica") == "bloqueante":
                raise CorridaIncompleta(
                    f"señal bloqueante {clave} fallida: {motivo}",
                    evidencia_id=evidencia_id,
                    senal=clave,
                )
            no_evaluadas.append({"clave": clave, "motivo": motivo, "estado": estado})

    # Piso de señales: mínimo + familias obligatorias con al menos una evaluada.
    n_eval = len(evaluadas)
    if n_eval < perfil.minimo_senales:
        raise SenalesInsuficientes(
            f"senales_insuficientes: {n_eval} evaluadas, mínimo {perfil.minimo_senales}"
        )
    fams_eval = {e["familia"] for e in evaluadas}
    for obligatoria in perfil.familias_obligatorias:
        if obligatoria not in fams_eval:
            raise SenalesInsuficientes(
                f"senales_insuficientes: familia obligatoria {obligatoria} sin señal evaluada"
            )
    if suma_nominal <= 0:
        raise SenalesInsuficientes("senales_insuficientes: suma nominal 0")

    score_bruto = 0.0
    vetos: list[dict[str, Any]] = []
    confianzas: list[float] = []
    min_dup: Optional[float] = None

    for item in evaluadas:
        clave = item["clave"]
        med = item["med"]
        puntaje = item["puntaje"]
        peso_efectivo = item["peso_nominal"] / suma_nominal
        contribucion = round(puntaje * peso_efectivo, 2)
        penalizacion = round((100.0 - puntaje) * peso_efectivo, 2)
        score_bruto += contribucion
        umbral_cfg = perfil.umbrales[clave]
        valor_crudo = med.get("valor")
        if valor_crudo is None and med.get("valor_bool") is not None:
            valor_crudo = med.get("valor_bool")
        veto = _evaluar_veto(
            valor_crudo,
            umbral_cfg.get("veto") if umbral_cfg.get("politica") == "bloqueante" else None,
            med.get("confianza"), perfil.confianza_minima_veto,
        )
        if veto is not None:
            veto = {"clave": clave, **veto}
            vetos.append(veto)
        if med.get("confianza") is not None:
            confianzas.append(float(med["confianza"]))
        # pHash is retained in the evidence and score card, but the CA4
        # profile makes it informational. Historical profiles may still carry
        # the old blocking policy, so the policy is read from the frozen
        # profile rather than inferred from the signal name.
        if (
            item["familia"] == "duplicado"
            and umbral_cfg.get("politica") != "informativa"
        ):
            min_dup = puntaje if min_dup is None else min(min_dup, puntaje)
        detalle = validar_detalle_seguro(dict(med.get("detalle", {}) or {}))
        senales_out.append(
            {
                "clave": clave,
                "familia": item["familia"],
                "estado_evaluacion": "evaluada",
                "motivo_omision": None,
                "valor": med.get("valor"),
                "valor_bool": med.get("valor_bool"),
                "puntaje": round(float(puntaje), 2),
                "confianza": med.get("confianza"),
                "peso_nominal": round(float(item["peso_nominal"]), 4),
                "peso": round(float(peso_efectivo), 4),
                "contribucion": contribucion,
                "penalizacion": penalizacion,
                "umbral_aplicado": item["umbral_aplicado"],
                "modelo_id": med.get("modelo_id"),
                "explicacion": sanear_explicacion(
                    str(med.get("explicacion") or f"señal {clave} medida")
                ),
                "evidencia_salida_id": med.get("evidencia_salida_id"),
                "detalle": detalle,
            }
        )

    # Señales no evaluadas: peso 0, puntaje/valor null, estado preservado
    # (`fallida` se serializa como `fallida`, nunca como `omitida`).
    for omit in no_evaluadas:
        clave = omit["clave"]
        estado_salida = omit["estado"]
        umbral_cfg = perfil.umbrales[clave]
        senales_out.append(
            {
                "clave": clave,
                "familia": umbral_cfg.get("familia") or "contexto",
                "estado_evaluacion": estado_salida,
                "motivo_omision": omit["motivo"],
                "valor": None,
                "valor_bool": None,
                "puntaje": None,
                "confianza": None,
                "peso_nominal": 0.0,
                "peso": 0.0,
                "contribucion": 0.0,
                "penalizacion": 0.0,
                "umbral_aplicado": None,
                "modelo_id": None,
                "explicacion": sanear_explicacion(f"señal {clave} {estado_salida}: {omit['motivo']}"),
                "evidencia_salida_id": None,
                "detalle": {},
            }
        )

    # Rounded contributions can overshoot the contractual 100 ceiling by a
    # few hundredths even when every individual puntaje is within range.
    score_bruto = min(100.0, round(score_bruto, 2))
    tope = min((v["tope_score"] for v in vetos), default=None)
    score = round(min(score_bruto, tope) if tope is not None else score_bruto, 2)
    if not score <= score_bruto:
        raise ErrorContractual("score no puede superar al bruto")
    decision = banda_score(score, perfil.umbral_bajo, perfil.umbral_alto)
    confianza_media = (
        round(sum(confianzas) / len(confianzas), 3) if confianzas else None
    )
    prob_plagio = (
        round((100.0 - float(min_dup)) / 100.0, 4) if min_dup is not None else None
    )

    return {
        "evidencia_id": evidencia_id,
        "senales": sorted(senales_out, key=lambda s: s["clave"]),
        "score_bruto": score_bruto,
        "score": score,
        "decision_umbral": decision,
        "probabilidad_plagio": prob_plagio,
        "vetos_aplicados": vetos,
        "senales_omitidas": sorted(
            ({"clave": o["clave"], "motivo": o["motivo"]} for o in no_evaluadas),
            key=lambda o: o["clave"],
        ),
        "senales_evaluadas": n_eval,
        "confianza_media": confianza_media,
    }
