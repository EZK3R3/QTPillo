import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { CicloSesionService } from '../clientes/ciclo-sesion';
import { SUPERFICIE } from '../superficie/superficie-activa';
import { AsistenteCliente, ErrorTransmision } from './asistente.cliente';
import type { ConsultaAsistente, EventoAsistente, Llamada, MapaPlacas, RespuestaUi } from './asistente.logica';
import { AsistenteService } from './asistente.service';
import { HerramientasAsistente } from './herramientas-asistente';

@Component({ selector: 'qx-vacia-asistente', template: '' })
class VaciaComponent {}

type Emisor = (evento: EventoAsistente) => void;
type Guion = (emitir: Emisor, senal: AbortSignal) => Promise<void>;

const MOTOR = { modelo: 'innti-dev', degradado: false, audiencia: 'publico' as const, prompt_version: 'a1b2c3d4e5f6' };
const fin = (motivo: 'completo' | 'herramientas' | 'degradado' | 'limite_herramientas' = 'completo', extra: Partial<EventoAsistente> = {}): EventoAsistente => ({
  tipo: 'fin',
  motivo,
  enlaces: [],
  sugerencias: [],
  fuentes: [],
  motor: MOTOR,
  ...extra,
});
const texto = (t: string): EventoAsistente => ({ tipo: 'texto', texto: t });
const LLAMADA_PICO: Llamada = { id: 'call_1', nombre: 'consultar_pico_y_placa', argumentos: { ciudad: 'Medellín', placa: '[PLACA_1]' } };

/** Guion que emite los eventos y termina. */
const responde =
  (...eventos: EventoAsistente[]): Guion =>
  async (emitir) => {
    for (const e of eventos) emitir(e);
  };
/** Guion que falla con el error dado. */
const falla =
  (error: unknown, ...antes: EventoAsistente[]): Guion =>
  async (emitir) => {
    for (const e of antes) emitir(e);
    throw error;
  };
/** Guion que emite y se queda esperando hasta que abortan la señal. */
const cuelga =
  (...antes: EventoAsistente[]): Guion =>
  (emitir, senal) => {
    for (const e of antes) emitir(e);
    return new Promise((_resolver, rechazar) => senal.addEventListener('abort', () => rechazar(new ErrorTransmision('detenido'))));
  };

describe('AsistenteService', () => {
  let guiones: Guion[];
  let consultas: ConsultaAsistente[];
  let anuncios: string[];
  let servicio: AsistenteService;
  let ejecutarHerramienta: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    guiones = [];
    consultas = [];
    anuncios = [];
    ejecutarHerramienta = vi.fn(async () => ({ disponible: true }));
    const cliente = {
      configurado: true,
      transmitir: vi.fn(async (consulta: ConsultaAsistente, alEvento: Emisor, senal: AbortSignal) => {
        consultas.push(structuredClone(consulta));
        const guion = guiones.shift();
        if (!guion) throw new Error('sin guion');
        await guion(alEvento, senal);
      }),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: VaciaComponent }]),
        { provide: AsistenteCliente, useValue: cliente },
        { provide: LiveAnnouncer, useValue: { announce: vi.fn(async (m: string) => void anuncios.push(m)) } },
        { provide: SUPERFICIE, useValue: 'portal' },
        { provide: HerramientasAsistente, useValue: { ejecutar: ejecutarHerramienta } },
      ],
    });
    await TestBed.inject(Router).navigateByUrl('/infracciones/pico-y-placa?x=1');
    servicio = TestBed.inject(AsistenteService);
  });

  const ultimaRespuesta = () => servicio.mensajes().at(-1) as RespuestaUi;

  it('envía la pregunta sin la placa, pinta los fragmentos, cierra con fin y anuncia una sola vez', async () => {
    guiones.push(responde(texto('Hoy '), texto('**sí** aplica.'), fin('completo', { enlaces: [{ ruta: '/infracciones/pico-y-placa', etiqueta: 'Pico y placa' }] })));
    await servicio.enviar('  ¿Mi placa ABC123 tiene pico y placa hoy en Medellín?  ');

    expect(consultas[0]).toEqual({
      mensajes: [{ rol: 'usuario', texto: '¿Mi placa [PLACA_1] tiene pico y placa hoy en Medellín?' }],
      contexto: { superficie: 'portal', ruta: '/infracciones/pico-y-placa', herramientas: ['consultar_infracciones', 'consultar_pico_y_placa', 'verificar_expediente', 'consultar_cifras_publicas'] },
    });
    const [pregunta, respuesta] = servicio.mensajes();
    expect(pregunta).toMatchObject({ rol: 'persona', texto: '¿Mi placa ABC123 tiene pico y placa hoy en Medellín?', nota: 'Enviamos tu mensaje sin tu placa.' });
    expect(respuesta).toMatchObject({ rol: 'asistente', texto: 'Hoy **sí** aplica.', estado: 'completa', enlaces: [{ ruta: '/infracciones/pico-y-placa', etiqueta: 'Pico y placa' }] });
    expect(servicio.estado()).toBe('inactivo');
    expect(servicio.ocupado()).toBe(false);
    expect(anuncios).toEqual(['Respuesta del asistente: Hoy sí aplica.']);

    // La siguiente pregunta lleva el historial con la respuesta anterior.
    guiones.push(responde(texto('Listo.'), fin()));
    await servicio.enviar('¿Y mañana?');
    expect(consultas[1]?.mensajes.map((m) => m.rol)).toEqual(['usuario', 'asistente', 'usuario']);
    expect(consultas[1]?.mensajes[1]).toEqual({ rol: 'asistente', texto: 'Hoy **sí** aplica.' });
  });

  it('ignora textos vacíos y un segundo envío mientras responde', async () => {
    await servicio.enviar('   ');
    expect(consultas).toHaveLength(0);
    guiones.push(cuelga(texto('...')));
    const primera = servicio.enviar('Hola');
    await vi.waitFor(() => expect(servicio.estado()).toBe('transmitiendo'));
    await servicio.enviar('Otra');
    expect(consultas).toHaveLength(1);
    servicio.detener();
    await primera;
  });

  it('herramientas: se ejecutan en el dispositivo con la placa del mapa local y se reenvía el historial con el resultado (AS-R07, AS-R08)', async () => {
    const vistas: (string | null)[] = [];
    const ejecutor = vi.fn(async (llamada: Llamada, placas: MapaPlacas) => {
      vistas.push(servicio.estado(), servicio.herramienta(), ultimaRespuesta().estado);
      // La herramienta recupera la placa solo en el dispositivo; el resultado lleva el marcador.
      expect(placas.resolver(String(llamada.argumentos['placa']))).toBe('ABC123');
      return { disponible: true, motivo: 'aplica', placa: '[PLACA_1]' };
    });
    servicio.usarEjecutor(ejecutor);
    guiones.push(responde(texto('Déjame revisar. '), { tipo: 'herramientas', llamadas: [LLAMADA_PICO] }, fin('herramientas')));
    guiones.push(responde(texto('Hoy tienes pico y placa.'), fin()));

    await servicio.enviar('¿Mi placa ABC-123 tiene pico y placa hoy en Medellín?');

    expect(ejecutor).toHaveBeenCalledTimes(1);
    expect(vistas).toEqual(['herramienta', 'consultar_pico_y_placa', 'herramienta']);
    expect(consultas[1]?.mensajes).toEqual([
      { rol: 'usuario', texto: '¿Mi placa [PLACA_1] tiene pico y placa hoy en Medellín?' },
      { rol: 'asistente', texto: 'Déjame revisar. ', llamadas: [LLAMADA_PICO] },
      { rol: 'herramienta', llamada_id: 'call_1', nombre: 'consultar_pico_y_placa', resultado: { disponible: true, motivo: 'aplica', placa: '[PLACA_1]' } },
    ]);
    expect(ultimaRespuesta()).toMatchObject({ texto: 'Déjame revisar. Hoy tienes pico y placa.', estado: 'completa', herramienta: null });
    expect(servicio.herramienta()).toBeNull();
    // AC-08.1: la placa no aparece en ningún cuerpo enviado.
    expect(JSON.stringify(consultas)).not.toMatch(/ABC[\s-]?123/);
    // El turno completo queda como contexto: la ronda de herramientas y la respuesta final.
    guiones.push(responde(texto('Ok.'), fin()));
    await servicio.enviar('Gracias');
    expect(consultas[2]?.mensajes.map((m) => m.rol)).toEqual(['usuario', 'asistente', 'herramienta', 'asistente', 'usuario']);
    expect(consultas[2]?.mensajes[3]).toEqual({ rol: 'asistente', texto: 'Hoy tienes pico y placa.' });
  });

  it('sin ejecutor inyectado carga HerramientasAsistente con import() la primera vez', async () => {
    const ejecutar = ejecutarHerramienta;
    guiones.push(responde({ tipo: 'herramientas', llamadas: [{ id: 'c9', nombre: 'consultar_cifras_publicas', argumentos: {} }] }, fin('herramientas')));
    guiones.push(responde(texto('Cifras.'), fin()));
    await servicio.enviar('¿Cuántos reportes hay?');
    expect(ejecutar).toHaveBeenCalledWith({ id: 'c9', nombre: 'consultar_cifras_publicas', argumentos: {} }, expect.objectContaining({ ahora: expect.any(Date) }));
    expect(ultimaRespuesta().estado).toBe('completa');
  });

  it('más de 3 rondas de herramientas: error sin reintento y el historial vuelve a la pregunta', async () => {
    servicio.usarEjecutor(async () => ({ disponible: true }));
    for (let i = 0; i < 4; i++) guiones.push(responde({ tipo: 'herramientas', llamadas: [{ ...LLAMADA_PICO, id: `c${i}` }] }, fin('herramientas')));
    await servicio.enviar('Pregunta');
    expect(consultas).toHaveLength(4);
    expect(ultimaRespuesta()).toMatchObject({ estado: 'error', error: { codigo: 'ASI-RONDAS', reintentable: false } });
    expect(servicio.estado()).toBe('error');
    guiones.push(responde(texto('Hola'), fin()));
    await servicio.enviar('Otra');
    expect(consultas[4]?.mensajes).toEqual([
      { rol: 'usuario', texto: 'Pregunta' },
      { rol: 'usuario', texto: 'Otra' },
    ]);
  });

  it('fin con motivo herramientas sin llamadas: respuesta fuera de contrato', async () => {
    guiones.push(responde(fin('herramientas')));
    await servicio.enviar('Hola');
    expect(ultimaRespuesta()).toMatchObject({ estado: 'error', error: { codigo: 'ASI-FORMA' } });
  });

  it('corte a mitad (evento error): conserva lo recibido, queda en el historial y se puede reintentar (AS-R14)', async () => {
    guiones.push(responde(texto('Parcial'), { tipo: 'error', code: 'motor_interrumpido' }));
    await servicio.enviar('Pregunta');
    expect(ultimaRespuesta()).toMatchObject({ texto: 'Parcial', estado: 'error', error: { codigo: 'ASI-CORTE', reintentable: true } });
    expect(servicio.estado()).toBe('error');
    expect(anuncios.at(-1)).toContain('El asistente no pudo responder.');

    guiones.push(responde(texto('Completa.'), fin()));
    await servicio.reintentar();
    expect(consultas[1]?.mensajes).toEqual([{ rol: 'usuario', texto: 'Pregunta' }]);
    expect(servicio.mensajes()).toHaveLength(2);
    expect(ultimaRespuesta()).toMatchObject({ texto: 'Completa.', estado: 'completa' });
    // Reintentar sin una respuesta fallida no hace nada.
    await servicio.reintentar();
    expect(consultas).toHaveLength(2);
  });

  it('problema HTTP (429): mensaje con los segundos de espera; una falla desconocida es de red', async () => {
    guiones.push(falla(new ErrorTransmision('limite_asistente', 429, 42)));
    await servicio.enviar('Pregunta');
    expect(ultimaRespuesta().error).toEqual({ mensaje: 'Hiciste muchas preguntas seguidas. Intenta de nuevo en 42 segundos.', codigo: 'ASI-LIMITE', reintentable: false });
    guiones.push(falla(new Error('inesperado'), texto('Algo')));
    await servicio.enviar('Otra');
    expect(ultimaRespuesta()).toMatchObject({ texto: 'Algo', error: { codigo: 'ASI-CONEXION' } });
    expect(consultas[1]?.mensajes.map((m) => m.rol)).toEqual(['usuario', 'usuario']);
  });

  it('Detener conserva lo recibido, queda detenida y se puede reintentar (AC-04.2)', async () => {
    guiones.push(cuelga(texto('Hasta aquí')));
    const envio = servicio.enviar('Pregunta');
    await vi.waitFor(() => expect(servicio.ocupado()).toBe(true));
    servicio.detener();
    await envio;
    expect(ultimaRespuesta()).toMatchObject({ texto: 'Hasta aquí', estado: 'detenida' });
    expect(servicio.estado()).toBe('inactivo');
    expect(anuncios.at(-1)).toBe('Respuesta detenida.');
    guiones.push(responde(texto('Ahora sí.'), fin()));
    await servicio.reintentar();
    expect(consultas[1]?.mensajes).toEqual([{ rol: 'usuario', texto: 'Pregunta' }]);
  });

  it('Detener mientras corre una herramienta: su resultado no entra al historial', async () => {
    let liberar!: () => void;
    servicio.usarEjecutor(
      () =>
        new Promise((resolver) => {
          liberar = () => resolver({ disponible: true });
        }),
    );
    guiones.push(responde({ tipo: 'herramientas', llamadas: [LLAMADA_PICO] }, fin('herramientas')));
    const envio = servicio.enviar('ABC123 en Medellín');
    await vi.waitFor(() => expect(servicio.estado()).toBe('herramienta'));
    servicio.detener();
    liberar();
    await envio;
    expect(ultimaRespuesta().estado).toBe('detenida');
    guiones.push(responde(texto('Hola'), fin()));
    await servicio.enviar('Otra');
    expect(consultas[1]?.mensajes.map((m) => m.rol)).toEqual(['usuario', 'usuario']);
  });

  it('Nueva conversación borra todo (también el mapa de placas) y corta lo que esté en curso', async () => {
    guiones.push(responde(texto('Uno'), fin()));
    await servicio.enviar('Placa DEF456');
    guiones.push(cuelga(texto('...')));
    const envio = servicio.enviar('Otra');
    await vi.waitFor(() => expect(servicio.ocupado()).toBe(true));
    servicio.nuevaConversacion();
    await envio;
    expect(servicio.mensajes()).toEqual([]);
    expect(servicio.vacia()).toBe(true);
    expect(servicio.estado()).toBe('inactivo');
    guiones.push(responde(texto('Hola'), fin()));
    await servicio.enviar('Mi placa XYZ789');
    expect(consultas.at(-1)?.mensajes).toEqual([{ rol: 'usuario', texto: 'Mi placa [PLACA_1]' }]);
  });

  it('al cerrarse la sesión o pasar a otra cuenta borra la conversación y el mapa de placas, y corta lo que esté en curso', async () => {
    guiones.push(responde(texto('Uno'), fin()));
    await servicio.enviar('Placa DEF456');
    guiones.push(cuelga(texto('...')));
    const envio = servicio.enviar('Otra');
    await vi.waitFor(() => expect(servicio.ocupado()).toBe(true));
    TestBed.inject(CicloSesionService).notificarCambioDeUsuario();
    await envio;
    expect(servicio.mensajes()).toEqual([]);
    expect(servicio.estado()).toBe('inactivo');
    guiones.push(responde(texto('Hola'), fin()));
    await servicio.enviar('Mi placa XYZ789');
    expect(consultas.at(-1)?.mensajes).toEqual([{ rol: 'usuario', texto: 'Mi placa [PLACA_1]' }]);
  });
});
