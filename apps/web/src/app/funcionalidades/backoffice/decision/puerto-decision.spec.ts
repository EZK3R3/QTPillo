import { TestBed } from '@angular/core/testing';

import { environment } from '../../../../environments/environment';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { DecisionApiAdapter } from './decision-api.adapter';
import { DecisionInsertAdapter } from './decision-insert.adapter';
import { ETIQUETA_FIRMA, ETIQUETA_SELLO, PUERTO_DECISION, elegirViaDecision } from './puerto-decision';

/** DA-22 — el puerto se elige por `environment.decisionAdaptador`; `api` sin `PUBLIC_API_URL` cae en `insert`. */
describe('PUERTO_DECISION', () => {
  it('elegirViaDecision: api solo con URL; insert en cualquier otro caso', () => {
    expect(elegirViaDecision({ decisionAdaptador: 'api', apiUrl: 'https://api.example.test' })).toBe('api');
    expect(elegirViaDecision({ decisionAdaptador: 'api', apiUrl: '   ' })).toBe('insert');
    expect(elegirViaDecision({ decisionAdaptador: 'insert', apiUrl: 'https://api.example.test' })).toBe('insert');
    expect(elegirViaDecision({ decisionAdaptador: 'insert', apiUrl: '' })).toBe('insert');
  });

  it('el token raíz entrega el adaptador que corresponde al entorno generado', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente: { from: () => ({}), auth: { getSession: async () => ({ data: { session: null } }) } } } }],
    });
    const puerto = TestBed.inject(PUERTO_DECISION);
    const esperado = elegirViaDecision(environment);
    expect(puerto.via).toBe(esperado);
    expect(puerto).toBeInstanceOf(esperado === 'api' ? DecisionApiAdapter : DecisionInsertAdapter);
  });

  it('las etiquetas cubren todos los estados de firma y sello, incluidos los del camino insert', () => {
    expect(Object.keys(ETIQUETA_FIRMA).sort()).toEqual(['firmada', 'pendiente', 'sin_firma']);
    expect(Object.keys(ETIQUETA_SELLO).sort()).toEqual(['no_solicitado', 'pendiente', 'sin_sello']);
    expect(ETIQUETA_FIRMA.sin_firma).toBe('Sin firma');
  });
});
